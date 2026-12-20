// Mock defender server: serves the static app and gates release of K behind an interaction attestation.
// The decryption key never ships in the bundle; it is released here only when the attestation looks like a
// genuine human interaction, and only a few times per session (rate limit). This is where the real security
// floor lives: revocable, rate-limited, per-build, auditable — none of which a pure-client secret can offer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const CLIENT = path.join(ROOT, 'client');
const keystore = JSON.parse(fs.readFileSync(path.join(ROOT, 'keystore.json'), 'utf8'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

const attempts = new Map();           // sessionId -> count (toy rate limiter)
const MAX_ATTEMPTS = 5;

function mean(a) { return a.reduce((x, y) => x + y, 0) / a.length; }
function stdev(a) { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); }

// Score an interaction attestation. Returns { ok, reason }. Tuned to reject the cheap automated paths
// (no interaction; constant/instant/forged-uniform timing) and accept genuine human-timed input.
function score(a) {
  if (!a || !Array.isArray(a.gaps)) return { ok: false, reason: 'no interaction' };
  const g = a.gaps.filter((x) => typeof x === 'number' && x >= 0);
  if ((a.n || 0) < 24 || g.length < 23) return { ok: false, reason: 'too few events' };
  if (a.env && a.env.webdriver) return { ok: false, reason: 'webdriver flag' };   // honest: trivially spoofable
  if (a.duration < 250 || a.duration > 120000) return { ok: false, reason: 'implausible duration' };
  if (g.some((x) => x <= 0)) return { ok: false, reason: 'non-monotonic time' };
  const cv = stdev(g) / (mean(g) || 1);
  if (cv < 0.3) return { ok: false, reason: 'timing too uniform' };               // bots fire at fixed cadence
  // sub-millisecond jitter: genuine performance.now() deltas are fractional; instant synthetic dispatch is not
  const fractional = g.filter((x) => Math.abs(x - Math.round(x)) > 1e-6).length / g.length;
  if (fractional < 0.2) return { ok: false, reason: 'no sub-ms jitter' };
  // Shannon entropy over log-spaced gap buckets
  const buckets = new Array(24).fill(0);        // half-octave buckets over the gap distribution
  for (const x of g) buckets[Math.min(23, Math.max(0, Math.floor(Math.log2(x + 1) * 2)))]++;
  const H = -buckets.filter(Boolean).map((c) => c / g.length).reduce((s, p) => s + p * Math.log2(p), 0);
  if (H < 1.4) return { ok: false, reason: 'low timing entropy' };
  return { ok: true, reason: 'ok', H: +H.toFixed(2), cv: +cv.toFixed(2) };
}

function send(res, code, body, type) {
  res.writeHead(code, { 'content-type': type || 'application/json' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/gate') {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let a; try { a = JSON.parse(data); } catch { return send(res, 400, { reason: 'bad json' }); }
      const sid = String(a.sessionId || 'anon');
      const n = (attempts.get(sid) || 0) + 1;
      attempts.set(sid, n);
      if (n > MAX_ATTEMPTS) return send(res, 429, { reason: 'rate limited' });
      const K = keystore[a.buildId];
      if (!K) return send(res, 404, { reason: 'unknown build' });
      const s = score(a);
      if (!s.ok) return send(res, 403, { reason: s.reason });
      // Passed: release K (base64). In production also bind to an auth/session and per-user rate limits.
      send(res, 200, { k: Buffer.from(K, 'hex').toString('base64'), score: s });
    });
    return;
  }
  // static
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = rel === '/' ? path.join(CLIENT, 'index.html') : path.join(CLIENT, rel);
  if (!file.startsWith(CLIENT) || !fs.existsSync(file)) return send(res, 404, 'not found', 'text/plain');
  send(res, 200, fs.readFileSync(file), types[path.extname(file)] || 'application/octet-stream');
});

const port = process.env.PORT ? +process.env.PORT : 0;
export function start() { return new Promise((r) => server.listen(port, () => r(server))); }
if (import.meta.url === `file://${process.argv[1]}`) start().then((s) => console.log('listening on', s.address().port));
export { score };
