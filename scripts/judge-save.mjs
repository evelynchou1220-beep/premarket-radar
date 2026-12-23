#!/usr/bin/env node
// 驗證 AI Judge 的輸出並存檔：npm run judge-save -- <評審輸出.json> [...更多檔案]
// 依日期合併到 data/judge/<日期>.json（同一個 id 以新的結果覆蓋）。格式不對就整批不存。
// 評審規則見 .claude/skills/judge/SKILL.md。
import { readFile, writeFile, mkdir } from 'node:fs/promises';

export const VERSION = 'v2';
export const CHECKS = { report: ['J1', 'J2', 'J3', 'J4', 'J5'], recap: ['R1', 'R2', 'R3'], brief: ['B1', 'B2'] };
const OPTIONAL = { brief: ['B3'] }; // B3 只有晨報有盤前快報（flash）時才有

const files = process.argv.slice(2);
if (!files.length) { console.error('用法：npm run judge-save -- <評審輸出.json>'); process.exit(1); }

const errors = [];
const byDate = {};
for (const f of files) {
  let list;
  try { list = JSON.parse((await readFile(f, 'utf8')).replace(/^```(json)?\s*|\s*```\s*$/g, '')); } catch (e) { errors.push(`${f}：不是合法 JSON（${e.message}）`); continue; }
  if (!Array.isArray(list)) { errors.push(`${f}：最外層必須是陣列`); continue; }
  for (const it of list) {
    const base = CHECKS[it?.kind];
    const need = base && [...base, ...(OPTIONAL[it.kind] ?? []).filter((k) => it.checks?.[k] != null)];
    if (!need) { errors.push(`${it?.id}：kind 必須是 report、recap 或 brief`); continue; }
    const date = String(it.id).match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if (!date) { errors.push(`${it.id}：id 裡找不到日期`); continue; }
    for (const k of need) {
      const c = it.checks?.[k];
      if (typeof c?.pass !== 'boolean') { errors.push(`${it.id} ${k}：缺少 pass（true／false）`); continue; }
      if (!c.pass && !String(c.quote ?? '').trim()) errors.push(`${it.id} ${k}：不通過必須引用原文（quote）`);
    }
    const checks = Object.fromEntries(need.map((k) => [k, { pass: it.checks[k]?.pass, quote: String(it.checks[k]?.quote ?? ''), reason: String(it.checks[k]?.reason ?? '') }]));
    (byDate[date] ??= {})[it.id] = { kind: it.kind, checks };
  }
}
if (errors.length) { console.error('✘ 評審輸出有問題，未存檔：\n' + errors.map((e) => '  - ' + e).join('\n')); process.exit(1); }

await mkdir('data/judge', { recursive: true });
let n = 0, fail = 0;
for (const [date, items] of Object.entries(byDate)) {
  const path = `data/judge/${date}.json`;
  const old = await readFile(path, 'utf8').then(JSON.parse, () => ({ items: {} }));
  const merged = { date, version: VERSION, judgedAt: new Date().toISOString(), items: { ...old.items, ...items } };
  merged.items = Object.fromEntries(Object.entries(merged.items).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(path, JSON.stringify(merged, null, 2) + '\n');
  for (const it of Object.values(items)) { n++; if (Object.values(it.checks).some((c) => !c.pass)) fail++; }
}
console.log(`✔ 存了 ${n} 筆（${Object.keys(byDate).length} 天），其中 ${fail} 筆有不通過的題目 → data/judge/`);
