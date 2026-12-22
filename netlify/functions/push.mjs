// Phone alerts for the Eden fishing app.
// GET  /api/push -> { key } the public key a phone needs to turn alerts on (made once and kept in Netlify Blobs)
// POST /api/push -> { op: "sync", id, sub, items, test? } save this phone's list of upcoming alerts
//                   { op: "test", id } send one now     { op: "off", id } forget this phone
// push-send.mjs sends each alert when its time comes.
import { getStore } from "@netlify/blobs";
import { cleanSub, getVapid, send } from "../lib/webpush.mjs";

const MAX_PHONES = 25, MAX_ITEMS = 60;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const str = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const okId = x => typeof x === "string" && /^[A-Za-z0-9_-]{12,40}$/.test(x);
const TEST = { title: "Alerts are on", body: "This is what they look like. Tight lines!", tag: "test", url: "#today" };

export default async (req) => {
  const store = getStore({ name: "eden-push", consistency: "strong" });
  if (req.method === "GET") return json({ ok: true, key: (await getVapid(store)).pub });
  if (req.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  const text = await req.text(); if (text.length > 60000) return json({ ok: false, error: "too big" }, 413);
  let b; try { b = JSON.parse(text); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
  if (!b || !okId(b.id)) return json({ ok: false, error: "bad id" }, 400);
  const k = "sub/" + b.id;
  if (b.op === "off") { await store.delete(k); await store.delete("sent/" + b.id); return json({ ok: true }); }
  if (b.op === "test") {
    const cur = await store.get(k, { type: "json" }); if (!cur) return json({ ok: false, error: "not found" }, 404);
    const st = await send(cur.sub, TEST, await getVapid(store)); return json({ ok: st < 300, status: st }, st < 300 ? 200 : 502);
  }
  if (b.op !== "sync") return json({ ok: false, error: "bad op" }, 400);
  const sub = cleanSub(b.sub || {}); if (!sub) return json({ ok: false, error: "bad subscription" }, 400);
  const now = Date.now(), items = (Array.isArray(b.items) ? b.items : []).slice(0, MAX_ITEMS).map(x => ({ t: Math.round(+x.t), tag: str(x.tag, 60), title: str(x.title, 110), body: str(x.body, 280), url: /^#[a-z]+$/.test(x.url) ? x.url : "#today" })).filter(x => x.t > now - 3600e3 && x.t < now + 40 * 864e5 && x.title && x.tag);
  const had = await store.get(k, { type: "json" });
  if (!had) { const { blobs } = await store.list({ prefix: "sub/" }); if (blobs.length >= MAX_PHONES) return json({ ok: false, error: "too many phones" }, 429); }
  await store.setJSON(k, { sub, items, at: now });
  let status = null; if (b.test) status = await send(sub, TEST, await getVapid(store));
  return json({ ok: true, items: items.length, status });
};
export const config = { path: "/api/push" };
