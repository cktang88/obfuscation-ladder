// Browser client. Bundled locally (esbuild) so it needs no external network.
// What is NOT in this file or anywhere it can reach: the OPRF key, the plaintext secrets, and any value
// that verifies a guess offline. Turning a guess into a secret REQUIRES one live, rate-limited, PoW-gated
// round against the gate server. Running this code under an eval oracle / devtools yields exactly what a
// normal user gets — one throttled guess per round — because there is no shipped oracle to abuse.
import { RistrettoPoint } from '@noble/curves/ed25519';
import { sha512 } from '@noble/hashes/sha512';
import { sha256 } from '@noble/hashes/sha256';
import { gcm } from '@noble/ciphers/aes';

const te = new TextEncoder();
const G = RistrettoPoint.BASE;
const L = RistrettoPoint.Fn.ORDER;
const mod = (a, m = L) => ((a % m) + m) % m;
const rnd = () => { const b = crypto.getRandomValues(new Uint8Array(64)); let x = 0n; for (const v of b) x = (x << 8n) | BigInt(v); return mod(x); };
const inv = (a) => { let r = 1n, b = mod(a), e = L - 2n; while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; };
const h2g = (s) => RistrettoPoint.hashToCurve(sha512(te.encode('warden-oprf\x00' + s)));
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toScalar = (b) => { let x = 0n; for (const v of b) x = (x << 8n) | BigInt(v); return mod(x); };
const challenge = (pk, B, E, A1, A2) => toScalar(sha512(new Uint8Array([...G.toRawBytes(), ...pk.toRawBytes(), ...B.toRawBytes(), ...E.toRawBytes(), ...A1.toRawBytes(), ...A2.toRawBytes()])));

async function solvePow(ch, bits) {
  for (let n = 0; ; n++) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(ch + ':' + n)));
    let z = 0; for (const byte of d) { if (byte === 0) { z += 8; continue; } let b = byte; while ((b & 0x80) === 0) { z++; b <<= 1; } break; }
    if (z >= bits) return String(n);
  }
}

// One gated attempt. Returns the secret string, or null if the input was wrong.
async function gatedReveal(sid, inputId, input) {
  const { pk: pkB64, vault } = await (await fetch('./vault.json')).json();
  const pk = RistrettoPoint.fromHex(unb64(pkB64));
  const pow = await (await fetch('./pow?sid=' + encodeURIComponent(sid))).json();
  const nonce = await solvePow(pow.challenge, pow.bits);
  const r = rnd();
  const B = h2g(input).multiply(r);
  const resp = await fetch('./oprf', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sid, blinded: b64(B.toRawBytes()), challenge: pow.challenge, nonce }) });
  if (!resp.ok) throw new Error('gate: ' + (await resp.json()).error);
  const { evaluated, proof } = await resp.json();
  const E = RistrettoPoint.fromHex(unb64(evaluated));
  const c = mod(BigInt('0x' + proof.c)), s = mod(BigInt('0x' + proof.s));
  const A1 = G.multiply(s).add(pk.multiply(mod(-c)));
  const A2 = B.multiply(s).add(E.multiply(mod(-c)));
  if (challenge(pk, B, E, A1, A2) !== c) throw new Error('DLEQ proof failed');
  const N = E.multiply(inv(r));
  const rwd = sha256(new Uint8Array([...te.encode(input + '\x00'), ...N.toRawBytes()]));
  const blob = unb64(vault[inputId]);
  const key = sha256(new Uint8Array([...te.encode('aead\x00'), ...rwd]));
  try { return new TextDecoder().decode(gcm(key, blob.slice(0, 12)).decrypt(blob.slice(12))); } catch { return null; }
}

// expose for the UI and for the (honest) demo harness
window.Warden = { gatedReveal };

// --- UI wiring (the "Vault" app) ---
function wire() {
  const sid = 'sess-' + Math.random().toString(36).slice(2);
  const $ = (id) => document.getElementById(id);
  $('unlock').onclick = async () => { $('pass-msg').textContent = 'Checking…'; try { const v = await gatedReveal(sid, 'unlock', $('pass').value); $('pass-msg').textContent = v ? 'Unlocked: ' + v : 'Wrong passphrase.'; } catch (e) { $('pass-msg').textContent = e.message; } };
  let typed = '';
  document.addEventListener('keydown', async (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    if (!/^[a-z]$/i.test(e.key)) return;
    typed = (typed + e.key.toLowerCase()).slice(-6);
    if (typed.length === 6) { try { const v = await gatedReveal(sid, 'seq', typed); if (v) $('extra').textContent = v; } catch {} }
  });
  async function checkRoute() { const m = /^#\/([0-9a-z]{8})$/.exec(location.hash); if (!m) { $('route').textContent = ''; return; } try { const v = await gatedReveal(sid, 'route', m[1]); $('route').textContent = v || ''; } catch {} }
  window.addEventListener('hashchange', checkRoute); checkRoute();
}
if (typeof document !== 'undefined' && document.getElementById('unlock')) wire();
else if (typeof document !== 'undefined') window.addEventListener('DOMContentLoaded', wire);
