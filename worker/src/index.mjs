// AI 盤前助理（Cloudflare Worker）：POST /ask { q } → { answer, sources }
// 1. 從網站的 /assistant-index.json 找最相關的 5 段（src/lib/rag.mjs，與網站共用）
// 2. 交給 Workers AI 的開源模型，只能根據這些資料回答
// 免費方案額度用完或模型失敗時回傳 answer: null，網頁改成只列出相關段落。
import { prepare, search, ADVICE, ADVICE_REPLY } from '../../src/lib/rag.mjs';

let cache = { at: 0, prep: null };
async function getIndex(env) {
  if (cache.prep && Date.now() - cache.at < 10 * 60e3) return cache.prep;
  const r = await fetch(env.INDEX_URL, { cf: { cacheTtl: 300 } });
  if (!r.ok) throw new Error(`索引讀取失敗 ${r.status}`);
  cache = { at: Date.now(), prep: prepare(await r.json()) };
  return cache.prep;
}

const SYSTEM = `你是「盤前雷達」網站的「AI 盤前助理」，用繁體中文（台灣用語）回答使用者對網站內容的問題。
規則：
1. 只能根據下面「資料」回答，數字照抄，不可以自己推算或補充資料以外的數字、新聞。
2. 資料裡沒有答案時，直接說「網站資料裡沒有這項資訊」，不要猜。
3. 不提供買進、賣出建議、目標價或保證漲跌；只說明網站的預測方向與理由。
4. 回答簡短：3～5 句，先講結論，用「12/22」這種日期寫法。不要用 Markdown 標題或表格。
5. 台股慣例：上漲、偏多是利多；不要寫「投資人宜審慎」這類套話。`;

const json = (body, status, cors) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });

function corsFor(req, env) {
  const origin = req.headers.get('Origin') ?? '';
  const ok = env.ALLOW_ORIGINS.split(',').includes(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } : null;
}

async function overLimit(req, env) {
  if (!env.LIMIT) return false; // 沒有設定 KV 就不限制
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const key = `${day}:${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`;
  const n = Number((await env.LIMIT.get(key)) ?? 0);
  if (n >= Number(env.DAILY_LIMIT ?? 20)) return true;
  await env.LIMIT.put(key, String(n + 1), { expirationTtl: 2 * 86400 });
  return false;
}

async function ask(env, model, messages) {
  // 這些開源模型預設會先「思考」，會把字數額度用光：關閉思考模式，並留足夠長度
  const out = await env.AI.run(model, { messages, max_tokens: 1500, temperature: 0.2, chat_template_kwargs: { enable_thinking: false } });
  const text = out?.response ?? out?.choices?.[0]?.message?.content ?? '';
  const clean = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!clean) throw new Error(`空白回應（${out?.choices?.[0]?.finish_reason ?? '?'}）`);
  return clean;
}

export default {
  async fetch(req, env) {
    const cors = corsFor(req, env);
    if (!cors) return new Response('forbidden', { status: 403 });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const { pathname } = new URL(req.url);
    if (req.method !== 'POST' || pathname !== '/ask') return json({ error: 'not found' }, 404, cors);

    let q = '';
    try { q = String((await req.json()).q ?? '').trim().slice(0, 200); } catch {}
    if (!q) return json({ error: '請輸入問題' }, 400, cors);
    if (ADVICE.test(q)) return json({ answer: ADVICE_REPLY, sources: [] }, 200, cors);

    const prep = await getIndex(env);
    const hits = search(prep, q, 5);
    const sources = hits.map((c) => ({ title: c.title, url: c.url, text: c.text }));
    if (!hits.length) return json({ answer: '網站資料裡沒有找到相關內容。可以試著問某一檔股票（例如台積電）今天的預測、戰績或判斷規則。', sources: [] }, 200, cors);
    if (await overLimit(req, env)) return json({ answer: null, limited: true, sources }, 200, cors);

    const context = hits.map((c, i) => `【資料 ${i + 1}】${c.title}\n${c.text}`).join('\n\n');
    const messages = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `網站最新的預測日是 ${prep.latest}（${Number(prep.latest.slice(5, 7))}/${Number(prep.latest.slice(8))}）；使用者說「今天」就是指這一天，「昨天」指前一個交易日。\n\n資料：\n${context}\n\n問題：${q}` },
    ];
    const errors = [];
    for (const model of [env.MODEL, env.FALLBACK_MODEL]) {
      try {
        const answer = await ask(env, model, messages);
        if (answer) return json({ answer, sources, model }, 200, cors);
        errors.push(`${model}：空白回應`);
      } catch (e) { errors.push(`${model}：${String(e.message).slice(0, 200)}`); }
    }
    return json({ answer: null, sources, errors }, 200, cors); // 額度用完或模型失敗：只回相關段落
  },
};
