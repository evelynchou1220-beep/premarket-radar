#!/usr/bin/env node
// AI Judge 檢查包：npm run judge-input -- <日期>  或  -- --since <日期>
// 每份 AI 文字（AI 完整版報告、盤後分析、今早新聞重點）產生一個檢查包到 .cache/judge/packets/<id>.md，
// 內容＝要檢查的文字＋當時的原始資料摘要。刻意不放 data/results.json（實際漲跌），避免評審事後諸葛。
// 評審規則見 .claude/skills/judge/SKILL.md。
import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import factorConfig from '../src/data/factors.json' with { type: 'json' };
import { closeScore, isScored } from '../src/lib/scoring.mjs';

const args = process.argv.slice(2);
const since = args[0] === '--since' ? args[1] : null;
const only = since ? null : args[0];
if (!since && !only) { console.error('用法：npm run judge-input -- <YYYY-MM-DD>  或  -- --since <YYYY-MM-DD>'); process.exit(1); }
const want = (d) => (only ? d === only : d >= since);

const OUT = '.cache/judge/packets';
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const label = Object.fromEntries(factorConfig.factors.map((f) => [f.key, f.label]));
const readJson = (p) => readFile(p, 'utf8').then(JSON.parse, () => null);
const lines = (xs) => xs.filter(Boolean).join('\n');
const titles = (list, n = 12) => (list ?? []).slice(0, n).map((x) => `- ${x.title}（${x.source}）`).join('\n') || '（無）';

function snapshotDigest(s) {
  if (!s) return '（找不到快照）';
  const i = s.indicators ?? {};
  const g = s.global ?? {};
  const gl = Object.entries(g).filter(([, v]) => v).map(([k, v]) => `${k} ${v.close ?? ''}（${v.changePct ?? '—'}%，${v.date ?? ''}）`).join('；');
  return lines([
    `basedOn ${s.meta?.basedOn}；新聞範圍自 ${s.meta?.newsSince ?? s.news?.since}`,
    `收盤 ${i.close}（${i.changePct}%）；MA5 ${i.ma5}、MA10 ${i.ma10}、MA20 ${i.ma20}、MA60 ${i.ma60}；RSI ${i.rsi14}；K ${i.k}、D ${i.d}；量比 ${i.volumeRatio}；60 日高 ${i.high60}、低 ${i.low60}`,
    `法人近 5 日：${JSON.stringify((s.institutional ?? []).slice(-5))}`,
    `融資融券：${JSON.stringify(s.margin)}；借券：${JSON.stringify(s.lending)}；營收：${JSON.stringify(s.revenue)}`,
    `國際：${gl}`,
    s.adr ? `ADR：${JSON.stringify(s.adr)}` : '',
    `台指期：${JSON.stringify(s.market?.txf)}；外資期貨淨部位：${JSON.stringify(s.market?.foreignFuturesOI)}`,
    '程式判定因子（hints）：',
    ...Object.entries(s.hints ?? {}).map(([k, h]) => `- ${label[k] ?? k}（${k}）：${h.signal}${h.strength ? `・${h.strength}` : ''}｜${h.data}｜${h.source}`),
    '快照新聞標題（個股）：', titles(s.news?.stock),
    '快照新聞標題（大盤）：', titles(s.news?.market),
  ]);
}

let count = 0;
async function emit(id, kind, body) {
  await writeFile(`${OUT}/${id}.md`, `# 檢查包 ${id}\nkind: ${kind}\n\n${body}\n`);
  count++;
}

// 1. AI 完整版報告
for (const file of (await readdir('src/content/reports')).sort()) {
  const id = file.replace(/\.md$/, '');
  const raw = await readFile(`src/content/reports/${file}`, 'utf8');
  const [, fmText, body] = raw.split(/^---$/m);
  const fm = parse(fmText);
  if (fm.mode !== 'ai' || !want(String(fm.target))) continue;
  const target = String(fm.target);
  const sc = closeScore(fm.factors, target);
  const fac = (fm.factors ?? []).map((f) => `- ${label[f.key] ?? f.key}（${f.key}）【${isScored(f.key, target, f.signal) ? '計分' : '參考'}】${f.signal}${f.strength ? `・${f.strength}` : ''}${f.openStrength ? `（開盤 ${f.openStrength}）` : ''}\n  data：${f.data}\n  reason：${f.reason}`);
  const news = (fm.news ?? []).map((n) => `- ${n.title}（${n.source}，${n.date ?? ''}${n.factor ? `，因子 ${n.factor}` : ''}）`);
  await emit(id, 'report', lines([
    '## 要檢查的文字',
    `${fm.code} ${fm.name}｜預測日 ${target}｜結論 ${fm.verdict}（因子一致度 ${fm.confidence}）`,
    `計分因子合計：多 ${sc.bull}・空 ${sc.bear}・中性 ${sc.neutral}・缺漏 ${sc.missing}（比例 ${sc.ratio}）`,
    `summary：${fm.summary}`,
    '### 因子', ...fac,
    '### 報告列出的新聞', ...(news.length ? news : ['（無）']),
    '### 內文', body.trim(),
    '', '## 原始資料（快照摘要）',
    snapshotDigest(await readJson(`data/snapshots/${target}/${fm.code}.json`)),
  ]));
}

// 2. 盤後分析
for (const file of (await readdir('data/recaps')).sort()) {
  const day = file.replace(/\.json$/, '');
  if (!want(day)) continue;
  const r = await readJson(`data/recaps/${file}`);
  let data;
  try { data = execFileSync('node', ['scripts/recap-data.mjs', day], { encoding: 'utf8' }); } catch (e) { data = e.stdout || '（無法產生盤後數據）'; }
  await emit(`recap-${day}`, 'recap', lines([
    '## 要檢查的文字', JSON.stringify({ headline: r.headline, points: r.points, watch: r.watch }, null, 2),
    '### 附的新聞', titles(r.news),
    '', '## 原始資料（npm run recap-data 盤後數據）', data.trim(),
  ]));
}

// 3. 今早新聞重點
for (const file of (await readdir('data/briefs')).sort()) {
  const day = file.replace(/\.json$/, '');
  if (!want(day)) continue;
  const b = await readJson(`data/briefs/${file}`);
  await emit(`brief-${day}`, 'brief', lines([
    '## 要檢查的文字（每則分別檢查）',
    ...(b.items ?? []).map((x, i) => `${i + 1}. title：${x.title}\n   point：${x.point}\n   impact：${x.impact}（${x.source}）`),
    ...(b.flash ? ['', '## 盤前快報（flash，檢查 B3）', `headline：${b.flash.headline}（tone：${b.flash.tone}）`, ...b.flash.points.map((p, i) => `${i + 1}. ${p.text}（${p.impact}）`)] : []),
  ]));
}

console.log(`✔ 產生 ${count} 個檢查包 → ${OUT}/`);
