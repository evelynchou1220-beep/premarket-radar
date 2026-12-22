// 盤前快報圖片：/flash/<預測日>.png（只產生最新一份；字型下載失敗就不產生，彈窗改用網頁版）
import { latestFlash } from '../../lib/flash.mjs';

export async function getStaticPaths() {
  const f = await latestFlash();
  return f?.png ? [{ params: { date: f.date } }] : [];
}

export async function GET() {
  const f = await latestFlash();
  return new Response(f!.png, { headers: { 'Content-Type': 'image/png' } });
}
