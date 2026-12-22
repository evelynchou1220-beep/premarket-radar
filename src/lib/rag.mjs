// AI 盤前助理的檢索（CLAUDE.md §3.3）：網站與 Cloudflare Worker 共用。
// 索引（/assistant-index.json）在網站建置時產生；這裡用中文二字詞＋英數詞的 BM25 找最相關的段落。
// 不依賴任何套件，Worker 與瀏覽器都能直接執行。

/** 斷詞：中文取單字與相鄰二字（bigram），英文與數字取整個詞（小寫） */
export function tokens(text) {
  const out = [];
  const s = String(text ?? '').toLowerCase();
  for (const m of s.matchAll(/[a-z0-9][a-z0-9.]*|[一-鿿]+/g)) {
    const w = m[0];
    if (/^[a-z0-9]/.test(w)) { out.push(w); continue; }
    for (let i = 0; i < w.length; i++) {
      out.push(w[i]);
      if (i + 1 < w.length) out.push(w.slice(i, i + 2));
    }
  }
  return out;
}

const K1 = 1.2, B = 0.75;

/** 建立查詢用的統計（索引載入後呼叫一次） */
export function prepare(index) {
  const docs = index.chunks.map((c) => {
    const tf = new Map();
    for (const t of tokens(`${c.title} ${c.title} ${c.text}`)) tf.set(t, (tf.get(t) ?? 0) + 1);
    let len = 0; for (const n of tf.values()) len += n;
    return { c, tf, len };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(docs.length, 1);
  return { docs, df, avg, n: docs.length, stocks: index.stocks ?? [], latest: index.latest };
}

/**
 * 找最相關的 k 段。問到股票名稱或代號時，只在那檔（與大盤資料）裡找；
 * 問「今天、最新」時偏向最新一天。
 */
export function search(prep, q, k = 5) {
  const qt = [...new Set(tokens(q))];
  const ql = String(q).toLowerCase();
  const codes = prep.stocks.filter((s) => ql.includes(s.code) || ql.includes(s.name.toLowerCase())).map((s) => s.code);
  const recent = /今天|今日|最新|明天|昨天|這次|現在/.test(q);
  // 問到日期（12/21、12月21日）：那天的段落加權
  const dm = String(q).match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
  const day = dm && prep.latest ? `${prep.latest.slice(0, 4)}-${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}` : null;
  const scored = [];
  for (const d of prep.docs) {
    if (codes.length && d.c.code && !codes.includes(d.c.code)) continue;
    let s = 0;
    for (const t of qt) {
      const f = d.tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (prep.n - prep.df.get(t) + 0.5) / (prep.df.get(t) + 0.5));
      s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / prep.avg))) * (t.length > 1 ? 1.5 : 1);
    }
    if (!s) continue;
    if (codes.length && d.c.code) s *= 1.6;
    if (day && d.c.date === day) s *= 3;
    else if (!day && recent && d.c.date === prep.latest) s *= 1.5;
    scored.push({ s, c: d.c });
  }
  return scored.sort((a, b) => b.s - a.s || (b.c.date ?? '').localeCompare(a.c.date ?? '')).slice(0, k).map((x) => x.c);
}

/** 買賣建議、目標價這類問題：本站不回答（CLAUDE.md §9.4） */
export const ADVICE = /(該|要不要|可以|能不能|適合|建議).{0,6}(買|賣|進場|出場|加碼|減碼|停損|停利|抱|持有)|目標價|買點|賣點|會漲到|會跌到|明牌|飆股/;
export const ADVICE_REPLY = '本站不提供買進、賣出建議或目標價，只說明每天的多空方向與理由。你可以問我「今天台積電為什麼預測偏多？」這類問題。';
