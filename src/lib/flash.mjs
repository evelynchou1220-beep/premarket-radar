// 盤前快報的資料（彈窗與圖片共用，CLAUDE.md §3.3）：最新一份晨報的 flash ＋ 程式算的開盤預測總結
import { getReports, briefs, watchlist } from './site.mjs';
import { flashPng } from './flashimage.mjs';

const ORDER = ['開高', '開低', '平盤'];
let memo;
export function latestFlash() {
  return (memo ??= (async () => {
    const brief = briefs[0];
    if (!brief?.flash) return null;
    const codes = new Set(watchlist.stocks.map((s) => s.code));
    const count = {};
    for (const r of await getReports()) {
      if (r.data.target !== brief.date || !codes.has(r.data.code) || !r.open?.label) continue;
      count[r.open.label] = (count[r.open.label] ?? 0) + 1;
    }
    const call = ORDER.filter((k) => count[k]).map((k) => ({ label: k, n: count[k] }));
    const x = { date: brief.date, flash: brief.flash, call };
    return { ...x, png: await flashPng(x) };
  })());
}
