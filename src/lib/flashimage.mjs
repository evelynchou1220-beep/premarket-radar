// 盤前快報圖片（CLAUDE.md §3.3）：把晨報的 flash 畫成 PNG，版型與彈窗相同。
// 網站建置時產生（src/pages/flash/[date].png.ts），不用 AI 生圖：文字與數字全部取自資料。
// 字型在建置時向 Google Fonts 只下載用到的字；下載失敗回傳 null，彈窗改用網頁版。
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const C = {
  bg: '#11161f', panel2: '#171d29', line: '#2f3a4c', text: '#e7ebf2', muted: '#8d97aa', dim: '#5d6779',
  up: '#f0454b', down: '#1fbf75', flat: '#a2abbb', accent: '#f5a524', ink: '#0a0d13',
};
const TONE = { 偏多: C.up, 偏空: C.down, 中性: C.text };
const CALL = { 開高: C.up, 開低: C.down, 平盤: C.flat };
const CALL_BG = { 開高: 'rgba(240,69,75,0.12)', 開低: 'rgba(31,191,117,0.12)', 平盤: 'rgba(162,171,187,0.12)' };
const CALL_LINE = { 開高: 'rgba(240,69,75,0.35)', 開低: 'rgba(31,191,117,0.35)', 平盤: 'rgba(162,171,187,0.3)' };
const WEEK = '日一二三四五六';
const NUM = /([+−-]?\d[\d,.]*\s*(?:%|億|兆|萬|點|張|元)?)/;

const h = (type, style, ...children) => ({ type, props: { style: { display: 'flex', ...style }, children: children.flat().filter((c) => c != null && c !== false) } });

// 一段文字 → 數字放大上色的 span 陣列（可換行）
// satori 會吃掉 span 之間的空白，所以數字左右用 margin 留間距；數字用等寬字、單位用中文字
const rich = (text, color, numSize) => text.split(NUM).filter(Boolean).map((part, i, all) => {
  if (!NUM.test(part)) return h('span', {}, part.trim());
  const [, num, unit] = part.trim().match(/^(.*?\d)\s*(\D*)$/) ?? [, part.trim(), ''];
  const gap = (s) => (s && /\s$|^\s/.test(s) ? 6 : 2);
  return h('span', { color, fontSize: numSize, fontWeight: 700, alignItems: 'baseline', marginLeft: i ? gap(all[i - 1].slice(-1) + part[0]) : 0, marginRight: i < all.length - 1 ? gap(part.slice(-1) + all[i + 1][0]) : 0 },
    h('span', { fontFamily: 'Mono' }, num), unit && h('span', { marginLeft: 2 }, unit));
});
// ✔：中文字型沒有這個符號，用兩條邊框畫一個勾
const check = () => h('div', { width: 30, paddingTop: 2 }, h('div', { width: 7, height: 13, borderRight: `3px solid ${C.accent}`, borderBottom: `3px solid ${C.accent}`, transform: 'rotate(45deg)' }));

async function font(family, weight, text) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@${weight}&text=${encodeURIComponent(text)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534.30 (KHTML, like Gecko) Safari/534.30' }, // 舊瀏覽器 → 回傳 woff（satori 不支援 woff2）
  }).then((r) => r.text());
  const src = css.match(/src: url\((.+?)\) format\('(woff|truetype|opentype)'\)/)?.[1];
  if (!src) throw new Error(`字型 ${family} ${weight} 取得失敗`);
  return fetch(src).then((r) => r.arrayBuffer());
}

/** @param {{date:string, flash:any, call:{label:string,n:number}[]}} x */
export async function renderFlash({ date, flash, call }) {
  const md = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const wd = WEEK[new Date(date + 'T00:00:00Z').getUTCDay()];
  const lines = flash.headline.split(/[，,]\s*/).filter(Boolean);
  const callText = call.map((c) => `${c.n} 檔${c.label}`).join('・');
  const lead = call.reduce((a, c) => (c.n > a.n ? c : a), { label: '平盤', n: -1 }).label;
  const footer = '盤前雷達｜方向預測，非投資建議';
  const allText = [md, wd, '盤前快報開盤預測（）', ...lines, ...flash.points.map((p) => p.text), callText, footer].join('');

  const W = 440;
  const tree = h('div', { width: W, flexDirection: 'column', background: C.bg, fontFamily: 'TC', color: C.text },
    // 標題區（方向色光暈）
    h('div', {
      flexDirection: 'column', padding: '20px 20px 18px',
      backgroundImage: `radial-gradient(circle at 100% 0%, ${flash.tone === '偏空' ? 'rgba(31,191,117,0.28)' : flash.tone === '偏多' ? 'rgba(240,69,75,0.28)' : 'rgba(162,171,187,0.18)'}, rgba(17,22,31,0) 65%), linear-gradient(160deg, #1d1505, ${C.bg} 70%)`,
    },
      h('div', { alignItems: 'center' },
        h('span', { background: C.accent, color: C.ink, fontSize: 14, fontWeight: 700, padding: '3px 10px', borderRadius: 999 }, '盤前快報'),
        h('span', { color: C.muted, fontSize: 14, marginLeft: 8, fontFamily: 'Mono, TC' }, `${md}（${wd}）`)),
      h('div', { flexDirection: 'column', marginTop: 14 },
        lines.map((l) => h('div', { fontSize: 34, fontWeight: 700, lineHeight: 1.2, flexWrap: 'wrap' }, rich(l, TONE[flash.tone] ?? C.text, 34))))),
    // 重點
    h('div', { flexDirection: 'column', padding: '14px 18px 4px' },
      flash.points.map((p) => h('div', { alignItems: 'center', marginBottom: 10, fontSize: 17, fontWeight: 500 },
        check(),
        h('div', { flexWrap: 'wrap', alignItems: 'baseline', flex: 1 }, rich(p.text, TONE[p.impact] ?? C.text, 19))))),
    // 開盤預測
    callText && h('div', { margin: '6px 18px 0', padding: '12px 14px', borderRadius: 12, alignItems: 'baseline', background: CALL_BG[lead], border: `1px solid ${CALL_LINE[lead]}` },
      h('span', { color: C.muted, fontSize: 14, marginRight: 10 }, '開盤預測'),
      h('span', { color: CALL[lead], fontSize: 21, fontWeight: 700 }, callText)),
    h('div', { justifyContent: 'center', padding: '14px 18px 16px', color: C.dim, fontSize: 13 }, footer),
  );

  const [tc5, tc7, mono] = await Promise.all([
    font('Noto Sans TC', 500, allText), font('Noto Sans TC', 700, allText), font('JetBrains Mono', 700, allText),
  ]);
  const svg = await satori(tree, {
    width: W,
    fonts: [
      { name: 'TC', data: tc5, weight: 500 }, { name: 'TC', data: tc7, weight: 700 },
      { name: 'Mono', data: mono, weight: 700 },
    ],
  });
  return new Resvg(svg, { fitTo: { mode: 'width', value: W * 2 }, background: 'rgba(0,0,0,0)' }).render().asPng();
}

// 建置時每個日期只畫一次（彈窗元件與圖片端點共用）；失敗回傳 null
const cache = new Map();
export function flashPng(x) {
  if (!cache.has(x.date)) cache.set(x.date, renderFlash(x).catch((e) => { console.warn(`⚠ 盤前快報圖片產生失敗，改用網頁版：${e.message}`); return null; }));
  return cache.get(x.date);
}
