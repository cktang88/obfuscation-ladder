// WARDEN GATE SERVER (required component — the protocol's guarantees do not hold without it).
// It is the sole holder of the OPRF key k. For each /oprf request it:
//   1. demands a fresh proof-of-work (raises the cost of bulk automated guessing),
//   2. enforces a per-session guess cap and a sliding-window rate limit,
//   3. returns k*B with a DLEQ proof — and nothing else.
// It never sees the user's input (blinded) nor the derived key nor the secret. It cannot even tell a
// correct guess from a wrong one: every request looks identical. So it can rate-limit, but it cannot
// offline-grind, and a breach of its DB (the ciphertexts) still needs k to test one guess.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluate, scalarFromHex } from './oprf.mjs';

const STATE = JSON.parse(fs.readFileSync(new URL('./server-state.json', import.meta.url)));
const k = scalarFromHex(STATE.k);
const POLICY = STATE.policy;
const PUBLIC = new URL('./public/', import.meta.url);

const sessions = new Map(); // sid -> { guesses, window:[ts], challenges:Set }
const now = () => Date.now();
function session(sid) {
  if (!sessions.has(sid)) sessions.set(sid, { guesses: 0, window: [], challenges: new Map() });
  return sessions.get(sid);
}
function json(res, code, obj) { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }); res.end(b); }
const leadingZeroBits = (buf) => { let n = 0; for (const byte of buf) { if (byte === 0) { n += 8; continue; } let b = byte, c = 0; while ((b & 0x80) === 0) { c++; b <<= 1; } return n + c; } return n; };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  // --- PoW challenge issuance ---
  if (url.pathname === '/pow' && req.method === 'GET') {
    const sid = url.searchParams.get('sid') || 'anon';
    const s = session(sid);
    const chal = crypto.randomBytes(16).toString('hex');
    s.challenges.set(chal, now());
    return json(res, 200, { challenge: chal, bits: POLICY.powBits });
  }

  // --- OPRF evaluation (the gate) ---
  if (url.pathname === '/oprf' && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    let msg; try { msg = JSON.parse(body); } catch { return json(res, 400, { error: 'bad json' }); }
    const { sid = 'anon', blinded, challenge, nonce } = msg;
    const s = session(sid);

    // 1. proof-of-work: sha256(challenge||nonce) must have >= powBits leading zero bits, challenge fresh & one-time
    if (!s.challenges.has(challenge)) return json(res, 403, { error: 'unknown or spent PoW challenge — GET /pow first' });
    const digest = crypto.createHash('sha256').update(challenge + ':' + nonce).digest();
    if (leadingZeroBits(digest) < POLICY.powBits) return json(res, 403, { error: 'insufficient proof-of-work' });
    s.challenges.delete(challenge); // one-time

    // 2. rate limits
    s.window = s.window.filter((t) => now() - t < POLICY.windowMs);
    if (s.window.length >= POLICY.maxPerWindow) return json(res, 429, { error: 'rate limit: too many evaluations this window' });
    if (s.guesses >= POLICY.perSessionGuessCap) return json(res, 429, { error: 'per-session guess cap reached' });
    s.window.push(now()); s.guesses++;

    // 3. evaluate — identical work for every input; server learns nothing
    try { return json(res, 200, { ...evaluate(k, blinded), guessesUsed: s.guesses, cap: POLICY.perSessionGuessCap }); }
    catch { return json(res, 400, { error: 'bad point' }); }
  }

  // --- static files (index.html, client.js, vault.json) ---
  let p = decodeURIComponent(url.pathname); if (p === '/' ) p = '/index.html';
  const file = new URL('.' + p, PUBLIC);
  if (!file.pathname.startsWith(new URL(PUBLIC).pathname)) return json(res, 403, { error: 'no' });
  fs.readFile(file, (e, data) => {
    if (e) return json(res, 404, { error: 'not found' });
    const ext = path.extname(file.pathname);
    const ct = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': ct }); res.end(data);
  });
});

export function start(port = 0) { return new Promise((r) => server.listen(port, () => r(server))); }
if (import.meta.url === `file://${process.argv[1]}`) start(Number(process.env.PORT) || 8099).then((s) => console.log('warden gate on', s.address().port));
