// Self-check: builds a push message with our VAPID keys for a fake phone, then decrypts it (RFC 8291)
// and verifies the VAPID signature (RFC 8292). Run: node scripts/check-push.mjs (reads .dev.vars).
import { readFileSync } from 'node:fs';
import { createECDH, createDecipheriv, hkdfSync, createPublicKey, verify } from 'node:crypto';
import { buildPushPayload } from '@block65/webcrypto-web-push';
const vars = Object.fromEntries(readFileSync('.dev.vars', 'utf8').trim().split('\n').map((l) => l.split('=')));
const ua = createECDH('prime256v1'); ua.generateKeys();
const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
const sub = { endpoint: 'https://push.example.com/abc', expirationTime: null, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
const msg = { title: 'Étoffe lunaire : CD prêt', body: 'Brunhilde peut relancer son CD.' };
const p = await buildPushPayload({ data: JSON.stringify(msg), options: { ttl: 60 } }, sub, { subject: 'https://example.com', publicKey: vars.VAPID_PUBLIC_KEY, privateKey: vars.VAPID_PRIVATE_KEY });
const body = Buffer.from(p.body);
const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
const secret = ua.computeSecret(asPub);
const ikm = Buffer.from(hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
const d = createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
let plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
plain = plain.subarray(0, plain.lastIndexOf(2));
console.log('decrypted:', plain.toString());
const authz = p.headers.authorization || p.headers.Authorization;
const jwt = authz.match(/t=([^,]+)/)[1]; const [h, pl, sig] = jwt.split('.');
const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(vars.VAPID_PUBLIC_KEY, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(vars.VAPID_PUBLIC_KEY, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
console.log('vapid signature valid:', verify('sha256', Buffer.from(`${h}.${pl}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
console.log('jwt claims:', Buffer.from(pl, 'base64url').toString(), '| encoding:', p.headers['content-encoding']);
