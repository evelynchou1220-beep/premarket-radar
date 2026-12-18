// 滾動前進驗證（walk-forward）：每一季只用「那一季以前」的回測資料決定公式，再預測那一季。
// 檢驗現行公式 v2（2026-11-12 看過全部三年資料後選定）是否有「事後挑最好的」的成分。
//
// 每一季在訓練資料（之前所有日子）上做三件事，全部不看測試季的答案：
//   1. 選計分因子：方向正確率（偏多時隔日漲、偏空時隔日跌的比例）> 50% 且至少 30 筆的因子才計分
//      ——這就是 v2 當初排除參考因子的理由（45～51%），只是改成每季重新決定
//   2. 選門檻：0.08／0.12／0.16／0.20 中，訓練資料命中率最高的
//   3. 建信心度校準表（分組同 calibrate.mjs）
// 再用這套公式預測測試季，和「固定用 v2」的命中率並排比較。
// 讀 .cache/backtest/rows.json（npm run backtest 產生），寫入 src/data/walkforward.json。
import { readFileSync, writeFileSync } from 'node:fs';
import config from '../../src/data/factors.json' with { type: 'json' };

const S = config.scoring;
const rows = JSON.parse(readFileSync(new URL('../../.cache/backtest/rows.json', import.meta.url)));
const PTS = S.strengthPoints;
const THS = [0.08, 0.12, 0.16, 0.2];
const MIN_N = 30;
const V2 = { close: S.closeFactors, open: S.openFactors, th: S.bullThreshold };
const KIND = {
  close: { pct: (r) => r.closePct, band: (r) => r.band },
  open: { pct: (r) => r.openPct, band: (r) => r.oband },
};
const actual = (r, k) => { const p = KIND[k].pct(r), b = KIND[k].band(r); return p >= b ? 1 : p <= -b ? -1 : 0; };

// 與 scoring.mjs computeScore 相同的公式（結論與一致度），只是因子與門檻可以指定
function score(r, keys, th) {
  let s = 0, valid = 0, missing = 0;
  for (const k of keys) {
    const v = r.sig[k];
    if (v === undefined) continue;
    if (v === null) { missing++; continue; }
    valid++;
    if (v !== 0) s += v * (PTS[r.str[k]] ?? 0);
  }
  const ratio = valid ? s / (valid * 3) : 0;
  const verdict = ratio >= th ? 1 : ratio <= -th ? -1 : 0;
  let conf = verdict ? 50 + 80 * Math.abs(ratio) : 50 + 15 * (1 - Math.abs(ratio) / th);
  conf = Math.max(50, Math.round(Math.min(S.confidenceCap, conf) - missing * S.missingPenalty));
  return { verdict, conf };
}
const group = (v, c) => (v === 0 ? 'flat' : c >= 80 ? 'dir-high' : c >= 75 ? 'dir-mid' : 'dir-low');
const hitRate = (xs, keys, th, k) => xs.filter((r) => score(r, keys, th).verdict === actual(r, k)).length / xs.length;

// 在訓練資料上選公式
function fit(train, k) {
  const keys = Object.keys(train[0].sig).filter((f) => {
    const xs = train.filter((r) => r.sig[f] === 1 || r.sig[f] === -1);
    const ok = xs.filter((r) => Math.sign(KIND[k].pct(r)) === r.sig[f]).length;
    return xs.length >= MIN_N && ok / xs.length > 0.5;
  });
  const use = keys.length ? keys : V2[k];
  const th = THS.reduce((best, t) => (hitRate(train, use, t, k) > hitRate(train, use, best, k) ? t : best), THS[0]);
  const cal = {};
  for (const r of train) {
    const { verdict, conf } = score(r, use, th);
    const g = (cal[group(verdict, conf)] ??= { n: 0, hits: 0 });
    g.n++; if (verdict === actual(r, k)) g.hits++;
  }
  return { keys: use, th, cal };
}

const quarterOf = (t) => `${t.slice(0, 4)}Q${Math.floor((+t.slice(5, 7) - 1) / 3) + 1}`;
const quarters = [...new Set(rows.map((r) => quarterOf(r.t)))].sort().slice(2); // 前兩季（2023Q4、2024Q1）只當訓練
const r1 = (x) => Math.round(x * 1000) / 10;

const out = { method: '每季只用之前的資料選計分因子（方向正確率 > 50%）、門檻與校準表，再預測該季', quarters: [] };
for (const kind of ['close', 'open']) {
  let wfHits = 0, v2Hits = 0, n = 0, overRaw = 0, overCal = 0;
  for (const q of quarters) {
    const test = rows.filter((r) => quarterOf(r.t) === q);
    const train = rows.filter((r) => r.t < test[0].t);
    const m = fit(train, kind);
    let hits = 0, v2 = 0, sumRaw = 0, sumCal = 0;
    for (const r of test) {
      const p = score(r, m.keys, m.th), a = actual(r, kind);
      if (p.verdict === a) hits++;
      if (score(r, V2[kind], V2.th).verdict === a) v2++;
      const g = m.cal[group(p.verdict, p.conf)];
      sumRaw += p.conf; sumCal += g ? (g.hits / g.n) * 100 : p.conf;
    }
    wfHits += hits; v2Hits += v2; n += test.length;
    overRaw += sumRaw - hits * 100; overCal += sumCal - hits * 100;
    let row = out.quarters.find((x) => x.q === q);
    if (!row) out.quarters.push((row = { q, n: test.length }));
    row[kind] = { wf: r1(hits / test.length), v2: r1(v2 / test.length), keys: m.keys, th: m.th };
  }
  out[kind] = { wf: r1(wfHits / n), v2: r1(v2Hits / n), n, overRaw: Math.round((overRaw / n) * 10) / 10, overCal: Math.round((overCal / n) * 10) / 10 };
}
out.period = `${out.quarters[0].q}～${out.quarters.at(-1).q}`;
out.generatedAt = new Date().toISOString().slice(0, 10);
writeFileSync(new URL('../../src/data/walkforward.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');

for (const kind of ['close', 'open']) {
  const o = out[kind];
  console.log(`${kind === 'close' ? '收盤' : '開盤'}（${out.period}，${o.n} 筆）：滾動前進 ${o.wf}%｜固定 v2 ${o.v2}%｜信心度高估：校正前 ${o.overRaw}、校正後 ${o.overCal} 個百分點`);
}
console.log('\n季度 | 筆數 | 收盤 滾動/v2 | 開盤 滾動/v2 | 收盤選到的因子（門檻）');
for (const r of out.quarters) console.log(`${r.q} | ${r.n} | ${r.close.wf}/${r.close.v2} | ${r.open.wf}/${r.open.v2} | ${r.close.keys.join(',')}（${r.close.th}）`);
