// Live plan for the Eden fishing app.
// GET  /api/plan  -> anyone with the app link can read the plan and the family list.
// PUT  /api/plan  -> only the phone holding the owner key can change the main plan (the first save claims it).
// POST /api/plan  -> family (anyone with the app link) can add, change or remove their own plan items.
import { getStore } from "@netlify/blobs";

const MAX = 150000; // bytes of plan data
const FAM_MAX = 300; // family items
const TYPES = ["fish", "meal", "travel", "activity", "beach", "shop", "other"];
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const str = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const hhmm = x => /^\d\d:\d\d$/.test(x) ? x : null;
function cleanItem(x, base) {
  if (!x || typeof x !== "object") return null;
  const o = Object.assign({}, base || {}, x);
  const id = str(o.id, 40), d = str(o.d, 10), title = str(o.title, 80), start = hhmm(o.start);
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id) || !/^\d{4}-\d\d-\d\d$/.test(d) || !title || !start) return null;
  return { id, d, type: TYPES.includes(o.type) ? o.type : "other", title, start, end: hhmm(o.end) || start, place: str(o.place, 80), by: str(o.by, 30), notes: str(o.notes, 200), at: +o.at || Date.now() };
}

export default async (req) => {
  const store = getStore({ name: "eden-plan", consistency: "strong" });
  if (req.method === "GET") {
    const cur = await store.get("plan", { type: "json" });
    const fam = await store.get("family", { type: "json" });
    return json({ ok: true, claimed: !!cur, plan: cur ? cur.data : null, updated: cur ? cur.updated : null, family: fam ? fam.items : [], famUpdated: fam ? fam.updated : null });
  }
  if (req.method === "PUT") {
    let body;
    try { body = await req.json(); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
    if (!body || typeof body.key !== "string" || body.key.length < 20 || body.key.length > 200) return json({ ok: false, error: "missing key" }, 400);
    const data = body.data === null ? null : body.data;
    if (data !== null && (typeof data !== "object" || Array.isArray(data))) return json({ ok: false, error: "bad data" }, 400);
    if (data && JSON.stringify(data).length > MAX) return json({ ok: false, error: "too big" }, 413);
    const hash = await sha256(body.key);
    const cur = await store.get("plan", { type: "json" });
    if (cur && cur.keyHash !== hash) return json({ ok: false, error: "not owner" }, 403);
    const updated = Date.now();
    await store.setJSON("plan", { keyHash: hash, data, updated });
    return json({ ok: true, updated });
  }
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 4000) return json({ ok: false, error: "too big" }, 413);
    let body;
    try { body = JSON.parse(text); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
    const fam = (await store.get("family", { type: "json" })) || { items: [] };
    let items = Array.isArray(fam.items) ? fam.items : [];
    if (body.op === "add") {
      const it = cleanItem(body.item); if (!it) return json({ ok: false, error: "bad item" }, 400);
      if (items.length >= FAM_MAX) return json({ ok: false, error: "too many" }, 413);
      items = items.filter(x => x.id !== it.id).concat([it]);
    } else if (body.op === "edit") {
      const i = items.findIndex(x => x.id === str(body.item && body.item.id, 40)); if (i < 0) return json({ ok: false, error: "not found" }, 404);
      const it = cleanItem(Object.assign({}, body.item, { id: items[i].id }), items[i]); if (!it) return json({ ok: false, error: "bad item" }, 400);
      items[i] = it;
    } else if (body.op === "del") {
      const id = str(body.id, 40); items = items.filter(x => x.id !== id);
    } else return json({ ok: false, error: "bad op" }, 400);
    const updated = Date.now();
    await store.setJSON("family", { items, updated });
    return json({ ok: true, items, updated });
  }
  return json({ ok: false, error: "method not allowed" }, 405);
};

export const config = { path: "/api/plan" };
