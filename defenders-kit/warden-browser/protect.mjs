// BUILD STEP (defender runs this). Encrypts the Vault secret under a random 256-bit key K.
// What ships to the browser: the ciphertext only. K is NEVER in the bundle — it is stored server-side
// (keystore.json) and released at runtime only after the server accepts a genuine-interaction attestation.
// This is the honest core: a pure-client secret is recoverable by a client-controlling attacker, so the
// real security floor comes from moving K behind a rate-limited, attestation-gated server endpoint.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const SECRET = process.argv[2] || 'VAULT-9f83c1a4-the-eagle-lands-at-dawn';

const buildId = crypto.randomBytes(8).toString('hex');
const K = crypto.randomBytes(32);                 // the real key — stays server-side
const iv = crypto.randomBytes(12);
const c = crypto.createCipheriv('aes-256-gcm', K, iv);
const ct = Buffer.concat([c.update(SECRET, 'utf8'), c.final(), c.getAuthTag()]);

// Ships to the client: ciphertext + iv + buildId. No key, no plaintext, no hash of the secret.
fs.writeFileSync(path.join(ROOT, 'client', 'secret.json'),
  JSON.stringify({ buildId, iv: iv.toString('base64'), ct: ct.toString('base64') }));

// Stays on the server only.
const keystorePath = path.join(ROOT, 'keystore.json');
const keystore = fs.existsSync(keystorePath) ? JSON.parse(fs.readFileSync(keystorePath, 'utf8')) : {};
keystore[buildId] = K.toString('hex');
fs.writeFileSync(keystorePath, JSON.stringify(keystore, null, 2));

console.log(`protected buildId=${buildId}  secret bytes=${SECRET.length}  ciphertext=${ct.length}B`);
console.log('client/secret.json written (no key inside); keystore.json holds K server-side only');
