// Runs every 5 minutes on Netlify and sends any phone alerts that have come due.
import { getStore } from "@netlify/blobs";
import { getVapid, send } from "../lib/webpush.mjs";

const LATE = 25 * 60e3; // don't send something more than 25 minutes after its time

export default async () => {
  const store = getStore({ name: "eden-push", consistency: "strong" });
  const { blobs } = await store.list({ prefix: "sub/" }); if (!blobs.length) return;
  const vapid = await getVapid(store), now = Date.now();
  for (const { key } of blobs) {
    const id = key.slice(4), rec = await store.get(key, { type: "json" }); if (!rec) continue;
    const drop = async () => { await store.delete(key); await store.delete("sent/" + id); };
    if (!rec.items.some(x => x.t > now - 864e5) && now - rec.at > 3 * 864e5) { await drop(); continue; } // trip's over
    const sent = (await store.get("sent/" + id, { type: "json" })) || {}, due = rec.items.filter(x => x.t <= now && x.t > now - LATE && !sent[x.tag]);
    if (!due.length) continue;
    let gone = false;
    for (const x of due) {
      try { const st = await send(rec.sub, { title: x.title, body: x.body, tag: x.tag, url: x.url }, vapid); if (st === 404 || st === 410) { gone = true; break; } if (st < 300 || (st >= 400 && st < 429)) sent[x.tag] = now; }
      catch (e) { console.log("send failed", String(e).slice(0, 200)); }
    }
    if (gone) { await drop(); continue; }
    for (const t of Object.keys(sent)) if (now - sent[t] > 5 * 864e5) delete sent[t];
    await store.setJSON("sent/" + id, sent);
  }
};
export const config = { schedule: "*/5 * * * *" };
