// 信心度校準表：把公式算出的「因子一致度」換成「歷史上同一組預測的實際命中率」。
// 依 .cache/backtest/rows.json（npm run backtest 產生）分組統計，寫入 src/data/calibration.json。
// 分組：盤整一組；偏多／偏空依一致度分三組（<75、75–79、80 以上）。只改顯示的數字，不改結論。
// 另外用「2025 年以前建表、2026 年測試」做滾動前進檢查，結果一起寫進檔案，網站與報告可引用。
import { readFileSync, writeFileSync } from 'node:fs';

const rows = JSON.parse(readFileSync(new URL('../../.cache/backtest/rows.json', import.meta.url)));
export const GROUPS = [
  { id: 'flat', label: '盤整', test: (v) => v === '盤整' },
  { id: 'dir-low', label: '偏多／偏空・一致度 < 75', test: (v, c) => v !== '盤整' && c < 75 },
  { id: 'dir-mid', label: '偏多／偏空・一致度 75–79', test: (v, c) => v !== '盤整' && c >= 75 && c < 80 },
  { id: 'dir-high', label: '偏多／偏空・一致度 ≥ 80', test: (v, c) => v !== '盤整' && c >= 80 },
];
const KIND = {
  close: { v: (r) => r.verdict, c: (r) => r.conf, hit: (r) => r.close.hit },
  open: { v: (r) => r.openVerdict, c: (r) => r.openConf, hit: (r) => r.open.hit },
};

function table(xs, k) {
  return GROUPS.map((g) => {
    const m = xs.filter((r) => g.test(k.v(r), k.c(r)));
    const hits = m.filter(k.hit).length;
    return { id: g.id, label: g.label, n: m.length, hits, rate: m.length ? Math.round((hits / m.length) * 1000) / 10 : null };
  });
}
function check(train, test, k) {
  const map = Object.fromEntries(table(train, k).map((g) => [g.id, g.rate]));
  const items = test.map((r) => {
    const g = GROUPS.find((g) => g.test(k.v(r), k.c(r)));
    return { raw: k.c(r) / 100, cal: map[g.id] / 100, hit: k.hit(r) ? 1 : 0 };
  });
  const mean = (f) => items.reduce((a, x) => a + f(x), 0) / items.length;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return {
    n: items.length,
    brierRaw: r3(mean((x) => (x.raw - x.hit) ** 2)), brierCal: r3(mean((x) => (x.cal - x.hit) ** 2)),
    overRaw: Math.round((mean((x) => x.raw) - mean((x) => x.hit)) * 1000) / 10,
    overCal: Math.round((mean((x) => x.cal) - mean((x) => x.hit)) * 1000) / 10,
  };
}

const dates = rows.map((r) => r.t).sort();
const train = rows.filter((r) => r.t < '2026'), test = rows.filter((r) => r.t >= '2026');
const out = {
  source: `三年回測 ${dates[0]}～${dates.at(-1)}，6 檔共 ${rows.length} 筆（npm run backtest）`,
  generatedAt: new Date().toISOString().slice(0, 10),
  close: table(rows, KIND.close),
  open: table(rows, KIND.open),
  walkForward: { train: '2025 年以前', test: '2026 年', close: check(train, test, KIND.close), open: check(train, test, KIND.open) },
};
writeFileSync(new URL('../../src/data/calibration.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
for (const kind of ['close', 'open']) {
  console.log(kind === 'close' ? '收盤' : '開盤');
  for (const g of out[kind]) console.log(`  ${g.label}：${g.rate}%（${g.hits}/${g.n}）`);
  const w = out.walkForward[kind];
  console.log(`  滾動檢查 ${w.n} 筆：高估 ${w.overRaw} → ${w.overCal} 個百分點，Brier ${w.brierRaw} → ${w.brierCal}`);
}
