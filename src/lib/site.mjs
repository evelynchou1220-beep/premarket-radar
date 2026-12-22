// 網站共用工具：路徑、格式化、資料讀取。頁面一律透過這裡取資料，不要在頁面內直接 glob。
import { getCollection } from 'astro:content';
import factorConfig from '../data/factors.json' with { type: 'json' };
import results from '../../data/results.json' with { type: 'json' };
import { closeScore, programScore, flatBand, openScore, calibrated } from './scoring.mjs';
export { isScored } from './scoring.mjs';
import { validateGovBank, validateRecap, validateBrief } from './validate.mjs';

export const SITE_NAME = '盤前雷達';
export const SITE_TAGLINE = '台股開盤前的 AI 個股多空分析';
/** GitHub repo（資料登錄頁用來開啟新增檔案頁） */
export const REPO = import.meta.env.PUBLIC_REPO || 'evelynchou1220-beep/premarket-radar';

/** 產生站內連結（自動加上 GitHub Pages 的 base 路徑） */
export function url(path = '') {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const p = path.replace(/^\//, '');
  return `${base}/${p}${p && !p.endsWith('/') && !p.includes('#') ? '/' : ''}`;
}

const snapshotModules = import.meta.glob('/data/snapshots/*/*.json', { eager: true, import: 'default' });
/** @returns {Record<string, any>} key = `${target}-${code}` */
export const snapshots = Object.fromEntries(
  Object.values(snapshotModules).map((s) => [`${s.meta.target}-${s.meta.code}`, s]),
);

export { results };

const govModules = import.meta.glob('/data/govbanks/*.json', { eager: true, import: 'default' });
/** 八大官股資料（使用者提供），新到舊。格式錯誤時 build 直接失敗 */
export const govBanks = Object.entries(govModules)
  .map(([path, g]) => {
    const errors = validateGovBank(g, path.split('/').pop());
    if (errors.length) throw new Error(`官股資料格式錯誤：${errors.join('；')}`);
    return g;
  })
  .sort((a, b) => b.date.localeCompare(a.date));
/** 金額換算成億元（只用於顯示） */
export const toYi = (v, unit) => (unit === '元' ? v / 1e8 : unit === '萬' ? v / 10000 : v);
/** 某檔股票在某日官股名單中的買賣超；不在名單回傳 null */
export function govBankOf(date, code) {
  const g = govBanks.find((x) => x.date === date);
  if (!g || (!g.buy && !g.sell)) return undefined; // 當天沒有個股排行資料
  g.buy ??= []; g.sell ??= [];
  const b = g.buy.find((x) => x.code === code);
  if (b) return { side: 'buy', value: b.value, unit: g.unit, lots: b.lots, rank: g.buy.indexOf(b) + 1 };
  const s = g.sell.find((x) => x.code === code);
  if (s) return { side: 'sell', value: s.value, unit: g.unit, lots: s.lots, rank: g.sell.indexOf(s) + 1 };
  return null; // 有資料但未上榜
}
// AI 盤後分析（data/recaps/，收盤後雲端 AI 撰寫）與今早新聞重點（data/briefs/，07:20 雲端晨報），新到舊（CLAUDE.md §7.5、§7.6）
const loadDaily = (mods, check, label) => Object.entries(mods)
  .map(([path, x]) => {
    const errors = check(x, path.split('/').pop());
    if (errors.length) throw new Error(`${label}格式錯誤：${errors.join('；')}`);
    return x;
  })
  .sort((a, b) => b.date.localeCompare(a.date));
export const recaps = loadDaily(import.meta.glob('/data/recaps/*.json', { eager: true, import: 'default' }), validateRecap, '盤後分析');
export const briefs = loadDaily(import.meta.glob('/data/briefs/*.json', { eager: true, import: 'default' }), validateBrief, '新聞重點');

// AI Judge 檢查結果（data/judge/<日期>.json，由 npm run judge-save 產生；規則見 .claude/skills/judge/SKILL.md）
export const JUDGE_LABEL = {
  J1: '數字對得上', J2: '沒有說得太滿', J3: '新聞是事實', J4: '因果合理', J5: '反方具體',
  R1: '數字對得上', R2: '沒有偷偷預測', R3: '標題不誇大', B1: '標題是事實', B2: '方向有根據', B3: '快報不誇大',
};
export const judgeItems = Object.fromEntries(
  Object.values(import.meta.glob('/data/judge/*.json', { eager: true, import: 'default' }))
    .flatMap((f) => Object.entries(f.items ?? {}).map(([id, it]) => [id, { ...it, date: f.date, version: f.version }]))
);
/** 某份文字有沒有不通過的題目；沒檢查過回傳 null */
export const judgeFailed = (id) => (judgeItems[id] ? Object.values(judgeItems[id].checks).some((c) => !c.pass) : null);

export const factorDefs = Object.fromEntries(factorConfig.factors.map((f) => [f.key, f]));
export const categories = factorConfig.categories;
export const scoringConfig = factorConfig.scoring;

export { default as watchlist } from '../data/watchlist.json' with { type: 'json' };

/** 報告版本：auto＝程式版（排程自動產生），ai＝AI 完整版（含新聞因子） */
export const MODE_LABEL = { auto: '程式版', ai: 'AI 完整版' };

export async function getReports() {
  const list = await getCollection('reports');
  return list
    .map((r) => {
      const snapshot = snapshots[r.id];
      const result = results[r.id] ?? null;
      const band = result?.band ?? flatBand(snapshot?.daily);
      const program = programScore(snapshot?.hints, r.data.target);
      const open = openScore(r.data.factors);
      return {
        ...r,
        snapshot,
        result,
        score: closeScore(r.data.factors, r.data.target),
        program: { ...program, cal: calibrated(program.verdict, program.confidence) }, // 只用程式因子重算的判定，AI 完整版用來對照
        band, // 盤整範圍（%）
        open: { ...open, cal: calibrated(open.verdict, open.confidence, 'open') }, // 開盤預測（開高／開低／平盤）
        // 顯示用信心度：三年回測中同一組預測的實際命中率（data.confidence 是因子一致度，見 scoring.mjs calibrated）
        cal: calibrated(r.data.verdict, r.data.confidence),
        openBand: result?.openBand ?? flatBand(snapshot?.daily, 'open'),
        void: Boolean(result?.void), // 預測日臨時休市，作廢
        // 資料完整：產生預測時已有前一晚的美股、ADR、夜盤（快照時序檢查通過）。在預測當下就決定，與結果無關（CLAUDE.md §7.2）
        complete: snapshot?.meta?.timingOk === true,
      };
    })
    .sort((a, b) => b.data.target.localeCompare(a.data.target) || a.data.code.localeCompare(b.data.code));
}

/**
 * 命中率統計（排除作廢）。
 * @param {any[]} reports
 * @param {'report'|'program'|'open'} [by] report＝報告本身的結論；program＝程式版判定（所有報告都有）；open＝開盤預測
 */
export function stats(reports, by = 'report') {
  const valid = reports.filter((r) => !r.void);
  const verified = valid.filter((r) => r.result);
  const key = by === 'program' ? 'programHit' : by === 'open' ? 'openHit' : 'hit';
  const hits = verified.filter((r) => r.result[key]).length;
  return {
    total: valid.length,
    verified: verified.length,
    pending: valid.length - verified.length,
    hits,
    rate: verified.length ? Math.round((hits / verified.length) * 1000) / 10 : null,
  };
}

export const rateText = (st) => (st.rate == null ? '—' : `${st.rate}%`);

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export const weekday = (d) => WEEK[new Date(d + 'T00:00:00Z').getUTCDay()];
export const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const pct = (n, digits = 2) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`);
export const tone = (n) => (n == null || n === 0 ? 'flat' : n > 0 ? 'up' : 'down');
export const verdictTone = (v) => (v === '偏多' ? 'up' : v === '偏空' ? 'down' : 'flat');
export const signalTone = (s) => (s === '偏多' ? 'up' : s === '偏空' ? 'down' : 'flat');
export const signalIcon = (s) => ({ 偏多: '▲', 偏空: '▼', 中性: '■', 缺漏: '?' })[s];
export const fmtNum = (n, d = 0) => (n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const lots = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${fmtNum(n)}`);
