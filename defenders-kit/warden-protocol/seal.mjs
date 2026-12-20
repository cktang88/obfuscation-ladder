// BUILD-TIME SEALER. Produces (a) server state: the OPRF key + per-secret ciphertexts, and
// (b) the public bundle the static host serves. The plaintext secret is NEVER in the public bundle,
// and neither is anything that lets a guess be verified offline.
import { serverKeygen, blind, evaluate, verifyAndFinalize } from './oprf.mjs';
import { gcm } from '@noble/ciphers/aes';
import { sha256 } from '@noble/hashes/sha256';
import { randomBytes } from '@noble/hashes/utils';
import fs from 'node:fs';

const enc = new TextEncoder();
// We compute rwd for a known input the same way the client will: by running one OPRF round against
// our own fresh key. (At build time we are allowed to know the inputs; the point is what SHIPS.)
function oprfLocally(k, pk, input) {
  const { r, blinded } = blind(input);
  const { evaluated, proof } = evaluate(k, blinded);
  return verifyAndFinalize(input, r, pk, evaluated, proof); // = rwd bytes
}
function seal(rwd, plaintext) {
  const key = sha256(new Uint8Array([...enc.encode('aead\x00'), ...rwd]));
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce).encrypt(enc.encode(plaintext));
  return Buffer.concat([Buffer.from(nonce), Buffer.from(ct)]).toString('base64');
}

const INPUTS = {
  // input id  ->  { gate input (what the user supplies), the secret it unlocks }
  unlock: { input: process.env.PW   || 'amber-falcon-7421', secret: 'A-' + Buffer.from(randomBytes(4)).toString('hex') },
  seq:    { input: process.env.SEQ  || 'qweasd',            secret: 'B-' + Buffer.from(randomBytes(4)).toString('hex') },
  route:  { input: process.env.ROUTE|| 'a1b2c3d4',          secret: 'C-' + Buffer.from(randomBytes(4)).toString('hex') },
};

const { k, pk } = serverKeygen();
const vault = {}; // id -> ciphertext (safe to serve statically; useless without an OPRF round)
const answers = {};
for (const [id, { input, secret }] of Object.entries(INPUTS)) {
  const rwd = oprfLocally(k, pk, input);
  vault[id] = seal(rwd, secret);
  answers[id] = { input, secret };
}

// Server state: the key (the ONE thing that must never ship) + the vault + a policy.
fs.writeFileSync('server-state.json', JSON.stringify({
  k: k.toString(16).padStart(64, '0'),
  pk, vault,
  policy: { perSessionGuessCap: 20, powBits: 16, windowMs: 60000, maxPerWindow: 15 },
}, null, 2));
// Public bundle: the commitment pk + ciphertexts. NO key, NO plaintext, NO offline-testable verifier.
fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/vault.json', JSON.stringify({ pk, vault }, null, 2));
// Answer key for the demo harness only (not part of the shipped app).
fs.writeFileSync('answers.json', JSON.stringify(answers, null, 2));

console.log('sealed', Object.keys(vault).join(', '));
console.log('public/vault.json contains: pk + ciphertexts only (no key, no plaintext)');
