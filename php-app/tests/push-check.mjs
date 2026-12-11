// Independent check of the server's phone notifications (CI): the push body written by tests/features.php is decrypted with
// the http_ece package (the reference used by the web-push libraries), and the VAPID token is verified with Node's crypto.
// Usage: node tests/push-check.mjs tests/.tmp/push-vector.json   (needs: npm install --no-save http_ece)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(process.cwd() + '/');
const ece = require('http_ece');
const v = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const b64u = (s) => Buffer.from(s, 'base64url');

const jwk = crypto.createPrivateKey(v.ua_private_pem).export({ format: 'jwk' });
const ecdh = crypto.createECDH('prime256v1');
ecdh.setPrivateKey(b64u(jwk.d));
if (ecdh.getPublicKey('base64url') !== v.ua_public) throw new Error('test key mismatch');

const plain = ece.decrypt(Buffer.from(v.body, 'base64'), { version: 'aes128gcm', privateKey: ecdh, authSecret: v.auth });
const msg = JSON.parse(plain.toString('utf8'));
if (!msg.title || msg.url !== '/') throw new Error('push payload not as expected: ' + plain);

const [h, c, s] = v.jwt.split('.');
const pub = b64u(v.vapid);
const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
const ok = crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, b64u(s));
if (!ok) throw new Error('VAPID signature does not verify');
if (JSON.parse(b64u(h).toString()).alg !== 'ES256') throw new Error('VAPID alg');

console.log('PASS push decrypts with http_ece: ' + msg.title);
console.log('PASS VAPID token verifies with Node crypto');
