// AI 盤前助理的檢索索引（CLAUDE.md §3.3）：近 10 個預測日的報告、盤後分析、晨報，加上戰績與判斷規則。
// 網站建置時產生，瀏覽器與 Cloudflare Worker 都讀這個檔案。只放網站上已公開的內容。
import { getReports, recaps, briefs, factorDefs, stats, md, isScored, url } from '../lib/site.mjs';

const DAYS = 10;
const pctS = (n: number | null | undefined) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n}%`);

export async function GET() {
  const all = await getReports();
  const dates = [...new Set(all.map((r) => r.data.target))].sort().reverse().slice(0, DAYS);
  const chunks: any[] = [];
  const stocks = new Map<string, string>();

  for (const r of all.filter((x) => dates.includes(x.data.target))) {
    const d = r.data;
    stocks.set(d.code, d.name);
    const scored = d.factors.filter((f: any) => isScored(f.key, d.target, f.signal));
    const ref = d.factors.filter((f: any) => !isScored(f.key, d.target, f.signal) && ['foreign', 'trust', 'dealer', 'margin', 'ma', 'revenue'].includes(f.key));
    const line = (f: any) => `${factorDefs[f.key]?.label ?? f.key}：${f.signal}${f.strength ? `（${f.strength}）` : ''}，${f.data}`;
    const res = r.void ? '結果：預測日臨時休市，作廢。'
      : r.result ? `結果：開盤 ${pctS(r.result.openPct)}（實際${r.result.openActual}，開盤預測${r.result.openHit ? '命中' : '未中'}）；收盤 ${pctS(r.result.changePct)}（實際${r.result.actual}，收盤預測${r.result.hit ? '命中' : '未中'}）。`
      : '結果：尚未收盤驗證。';
    chunks.push({
      id: `r-${r.id}`, type: 'report', code: d.code, date: d.target,
      title: `${md(d.target)} ${d.name}（${d.code}）預測`,
      url: url(`reports/${r.id}`),
      text: [
        `${d.target} ${d.name}（${d.code}）${d.mode === 'ai' ? 'AI 完整版' : '程式版'}預測。開盤預測：${r.open.label}（歷史命中率約 ${r.open.cal}%）；收盤預測：${d.verdict}（歷史命中率約 ${r.cal}%）。`,
        d.summary,
        `計分因子：${scored.map(line).join('；')}。`,
        ref.length ? `參考（不計分）：${ref.map(line).join('；')}。` : '',
        res,
      ].filter(Boolean).join('\n'),
    });
  }

  for (const x of recaps.filter((x: any) => x.date >= dates.at(-1)!)) {
    chunks.push({
      id: `recap-${x.date}`, type: 'recap', date: x.date, title: `${md(x.date)} 盤後分析`, url: url(),
      text: `${x.date} 台股收盤後的 AI 盤後分析：${x.headline}\n${x.points.join('\n')}\n下個交易日注意：${x.watch.join('；')}`,
    });
  }
  for (const x of briefs.filter((x: any) => x.date >= dates.at(-1)!)) {
    chunks.push({
      id: `brief-${x.date}`, type: 'brief', date: x.date, title: `${md(x.date)} 今早新聞重點`, url: url('predict'),
      text: `${x.date} 開盤前的新聞重點：\n${x.items.map((n: any) => `${n.title}（${n.impact}，${n.source}）：${n.point}`).join('\n')}`,
    });
  }

  const done = all.filter((r) => r.complete);
  const st = (list: any[], by: any) => { const s = stats(list, by); return `${s.rate ?? '—'}%（${s.hits}/${s.verified}）`; };
  chunks.push({
    id: 'record', type: 'record', title: '預測戰績', url: url('record'),
    text: `網站累計戰績（只算資料完整的預測）：開盤預測命中率 ${st(done, 'open')}，收盤預測（程式版）命中率 ${st(done, 'program')}，AI 完整版收盤命中率 ${st(done.filter((r) => r.data.mode === 'ai'), 'report')}。亂猜約 33%。`,
  });
  for (const f of Object.values(factorDefs) as any[]) {
    chunks.push({
      id: `f-${f.key}`, type: 'factor', title: `判斷規則：${f.label}`, url: url('factors'),
      text: `${f.label}（${f.category}）為什麼重要：${f.why}\n判定規則：${f.rule}\n資料來源：${f.source}`,
    });
  }

  const body = { built: new Date().toISOString(), latest: dates[0], stocks: [...stocks].map(([code, name]) => ({ code, name })), chunks };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
}
