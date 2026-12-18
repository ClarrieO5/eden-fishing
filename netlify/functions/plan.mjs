// Live plan for the Eden fishing app.
// GET  /api/plan  -> anyone with the app link can read the current plan.
// PUT  /api/plan  -> only the phone holding the owner key can change it (the first save claims it).
import { getStore } from "@netlify/blobs";

const MAX = 150000; // bytes of plan data
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export default async (req) => {
  const store = getStore({ name: "eden-plan", consistency: "strong" });
  if (req.method === "GET") {
    const cur = await store.get("plan", { type: "json" });
    return json({ ok: true, claimed: !!cur, plan: cur ? cur.data : null, updated: cur ? cur.updated : null });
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
  return json({ ok: false, error: "method not allowed" }, 405);
};

export const config = { path: "/api/plan" };
