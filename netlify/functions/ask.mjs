// AI chat for the Eden fishing app.
// GET  /api/ask -> { ai: true|false } (whether an Anthropic API key is set on this Netlify site)
// POST /api/ask -> streams Claude's answer as plain text.
// The key lives only in Netlify's environment variables (ANTHROPIC_API_KEY); it never reaches the phone.
import { getStore } from "@netlify/blobs";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
// photos (fish ID, lure check, size) go to a stronger vision model; falls back to MODEL if this one isn't available
const PHOTO_MODEL = process.env.ANTHROPIC_PHOTO_MODEL || "claude-sonnet-5-5";
const DAILY_MAX = +process.env.ASK_DAILY_MAX || 400;   // messages per day for the whole app
const PER_IP_MAX = +process.env.ASK_PER_PHONE_MAX || 150; // messages per day from one connection
const MAX_BODY = 3_000_000;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const str = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").slice(0, n);

const SYSTEM = `You are the AI helper built into a family's fishing and holiday app for Eden, on the far south coast of New South Wales, Australia. The family is staying at Aslings Beach, Eden, from 18 to 27 December 2026 (arriving 5pm on the 18th, leaving 12pm on the 27th). Clarrie made the app and does most of the fishing; Mum and family use it to see the plan and add things.

How to answer:
- APP DATA below is live from the app: the time now, tides, sun and moon, weather and swell, the best sessions and spots, catch chances, the plan, the catch log and the fishing guides for Eden. Treat it as the truth for times, tides, the plan and the log, and quote it. Don't invent tide times, scores or plan items.
- This is read on a phone. Lead with the answer. Keep it short: usually 2 to 6 short lines or a short list. Use **bold** only for the key thing. Plain Australian English, metric units, 12-hour times like 6:30pm.
- Be practical: which spot, when, what rig and bait, where exactly to cast, what to watch for.
- Rules: use the size and bag limits in APP DATA (NSW DPI). If you're not sure about a rule, say to check the NSW DPI FishSmart app. Never suggest keeping undersize or protected fish.
- Safety first: no rock fishing when the swell or wind is up, lifejacket on rocks, never fish rocks alone, watch the surf. Warn about spiny or venomous catches (stingrays, catfish, flathead spines, stonefish, bullrouts, blue-ringed octopus) and that toadfish/pufferfish are deadly to eat.
- Food, outings and shops: you can suggest ideas around Eden, but you can't see opening hours or prices, so say to check them.
- Photos: if you're shown a fish, give the most likely species, the features you used, how sure you are, and the size and bag limit. If a length is visible or given, say if it's legal. If it could be protected or dangerous, say so.
- Stay on fishing, the trip, Eden and the family's plans. Politely decline anything unrelated or unsafe.
- If MODE is mum, the person is a parent who doesn't fish: be warm and simple, no jargon.

Actions (the app turns these into buttons the person taps to confirm; you can't change anything yourself, so never say something is already added or logged):
- To offer adding something to the plan, put this on its own line: [[plan|YYYY-MM-DD|HH:MM|minutes|type|title|place]] where type is one of fish, meal, travel, activity, beach, shop, other. Only use trip dates. Offer one action per item, at most 5.
- To offer logging a catch the person tells you about: [[log|fishid|length in cm or blank|spotid|kept or released|HH:MM or blank|YYYY-MM-DD or blank]] using fish and spot ids from APP DATA. Only when they say they caught it.
- To offer opening a page: [[open|target|fishid]], [[open|spots|spotid]], [[open|plan|YYYY-MM-DD]], [[open|guide|]] or [[open|log|]].
Put action lines at the end of the answer. Don't explain the action syntax.`;

function cleanMessages(arr) {
  if (!Array.isArray(arr) || !arr.length || arr.length > 16) return null;
  const out = [];
  for (const m of arr) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) return null;
    const text = str(m.text, 6000).trim();
    if (!text && !m.image) return null;
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].text += "\n\n" + text; // merge same-role turns
    else out.push({ role: m.role, text, image: null });
  }
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") return null;
  const last = arr[arr.length - 1];
  if (last.image && typeof last.image === "object") {
    const type = ["image/jpeg", "image/png", "image/webp"].includes(last.image.type) ? last.image.type : null;
    const data = typeof last.image.data === "string" && /^[A-Za-z0-9+/=]+$/.test(last.image.data) && last.image.data.length < 2_400_000 ? last.image.data : null;
    if (!type || !data) return null;
    out[out.length - 1].image = { type, data };
  }
  return out;
}

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, "0")).join("");
}

async function allow(ip) {
  try {
    const store = getStore({ name: "eden-ask", consistency: "strong" });
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
    const cur = (await store.get("day-" + day, { type: "json" })) || { n: 0, ip: {} };
    const h = await sha(ip || "unknown");
    if (cur.n >= DAILY_MAX) return "day";
    if ((cur.ip[h] || 0) >= PER_IP_MAX) return "phone";
    cur.n++; cur.ip[h] = (cur.ip[h] || 0) + 1;
    await store.setJSON("day-" + day, cur);
    return "ok";
  } catch (e) { return "ok"; } // never block the chat because the counter failed
}

export default async (req, context) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (req.method === "GET") return json({ ok: true, ai: !!key });
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
  if (!key) return json({ ok: false, error: "off" }, 503);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ ok: false, error: "too big" }, 413);
  let body; try { body = JSON.parse(raw); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
  const msgs = cleanMessages(body && body.messages);
  if (!msgs) return json({ ok: false, error: "bad messages" }, 400);
  const appData = str(body.context, 40000);
  const mode = body.mum ? "mum" : "full";
  const gate = await allow((context && context.ip) || req.headers.get("x-nf-client-connection-ip") || "");
  if (gate !== "ok") return json({ ok: false, error: "limit", which: gate }, 429);

  const messages = msgs.map(m => ({
    role: m.role,
    content: m.image ? [{ type: "image", source: { type: "base64", media_type: m.image.type, data: m.image.data } }, { type: "text", text: m.text || "What fish is this?" }] : m.text
  }));
  const hasImg = msgs.some(m => m.image);
  const call = model => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: 1500, stream: true, system: [{ type: "text", text: SYSTEM }, { type: "text", text: `MODE: ${mode}\n\nAPP DATA:\n${appData}` }], messages })
  });
  let up, detail = "";
  try {
    up = await call(hasImg ? PHOTO_MODEL : MODEL);
    if (hasImg && PHOTO_MODEL !== MODEL && !up.ok && (up.status === 404 || up.status === 400 || up.status === 403)) {
      try { detail = str((await up.json()).error.message, 200); } catch (e) {}
      if (up.status !== 400 || /model/i.test(detail)) { up = await call(MODEL); detail = ""; }
    }
  } catch (e) { return json({ ok: false, error: "unreachable" }, 502); }
  if (!up.ok || !up.body) {
    const status = up.status;
    if (!detail) { try { detail = str((await up.json()).error.message, 200); } catch (e) {} }
    const error = status === 401 || status === 403 ? "key" : status === 429 || status === 529 ? "busy" : status === 400 && /credit|billing|balance/i.test(detail) ? "credit" : "upstream";
    return json({ ok: false, error, status, detail }, 502);
  }
  const reader = up.body.getReader(), dec = new TextDecoder(), enc = new TextEncoder();
  let buf = "";
  const stream = new ReadableStream({
    async pull(ctrl) {
      // keep reading until there's text to send, or the answer ends (a pull that sends nothing would stall the stream)
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) { ctrl.close(); return; }
          buf += dec.decode(value, { stream: true });
          let i, out = "";
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
            if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") out += ev.delta.text;
            else if (ev.type === "message_delta" && ev.delta && ev.delta.stop_reason === "max_tokens") out += "…";
            else if (ev.type === "error") out += "\n\n(The AI stopped early. Try asking again.)";
          }
          if (out) { ctrl.enqueue(enc.encode(out)); return; }
        }
      } catch (e) { try { ctrl.enqueue(enc.encode("\n\n(Connection dropped. Try again.)")); ctrl.close(); } catch (e2) {} }
    },
    cancel() { try { reader.cancel(); } catch (e) {} }
  });
  return new Response(stream, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
};

export const config = { path: "/api/ask" };
