// Web Push without any dependencies: message encryption (RFC 8291, aes128gcm) and VAPID (RFC 8292).
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const b64u = b => Buffer.from(b).toString("base64url");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
// push services browsers really use, so this can't be pointed at anything else
const HOSTS = ["googleapis.com", "mozilla.com", "windows.com", "apple.com", "samsungosp.com", "samsung.com"];

export function newVapid() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const j = privateKey.export({ format: "jwk" });
  return { d: j.d, x: j.x, y: j.y, pub: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(j.x, "base64url"), Buffer.from(j.y, "base64url")])) };
}
export function cleanSub(s) {
  try {
    const u = new URL(s.endpoint), p = Buffer.from(String(s.keys.p256dh), "base64url"), a = Buffer.from(String(s.keys.auth), "base64url");
    if (u.protocol !== "https:" || u.port || !HOSTS.some(h => u.hostname === h || u.hostname.endsWith("." + h)) || s.endpoint.length > 1000 || p.length !== 65 || p[0] !== 4 || a.length !== 16) return null;
    return { endpoint: u.href, keys: { p256dh: b64u(p), auth: b64u(a) } };
  } catch (e) { return null; }
}
export function encrypt(sub, text) {
  const ua = Buffer.from(sub.keys.p256dh, "base64url"), auth = Buffer.from(sub.keys.auth, "base64url"), ec = createECDH("prime256v1"), as = ec.generateKeys(), salt = randomBytes(16);
  const ikm = hmac(hmac(auth, ec.computeSecret(ua)), Buffer.concat([Buffer.from("WebPush: info\0"), ua, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm), cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const c = createCipheriv("aes-128-gcm", cek, nonce), body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text, "utf8"), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, body]);
}
export function vapidAuth(endpoint, v, now = Date.now()) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" })), claim = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://github.com/ClarrieO5/eden-fishing" }));
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: v.d, x: v.x, y: v.y }, format: "jwk" });
  return `vapid t=${head}.${claim}.${b64u(sign("sha256", Buffer.from(`${head}.${claim}`), { key, dsaEncoding: "ieee-p1363" }))}, k=${v.pub}`;
}
// returns the push service's status: 201 = accepted, 404 or 410 = that phone has unsubscribed
export async function send(sub, msg, vapid, f = fetch) {
  const r = await f(sub.endpoint, { method: "POST", headers: { Authorization: vapidAuth(sub.endpoint, vapid), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "2400", Urgency: "high" }, body: encrypt(sub, JSON.stringify(msg)) });
  return r.status;
}
export async function getVapid(store) {
  let v = await store.get("vapid", { type: "json" });
  if (!v || !v.d) { await store.setJSON("vapid", newVapid()); v = await store.get("vapid", { type: "json" }); }
  return v;
}
