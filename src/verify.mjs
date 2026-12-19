// Serves each built level and checks, in Chromium, that every hidden feature works with that level's
// secrets and makes the expected mock API calls. Then checks which secrets appear as plain text in the files.
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const secrets = JSON.parse(fs.readFileSync(path.join(ROOT, 'secrets.json'), 'utf8'));
const LEVELS = process.argv.length > 2 ? process.argv.slice(2).map(Number) : Object.keys(secrets).map(Number);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.bin': 'application/octet-stream' };

function serve(dir) {
  const server = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, () => r(server)));
}

const browser = await chromium.launch();
let failures = 0;
for (const n of LEVELS) {
  const s = secrets[n];
  const server = await serve(path.join(ROOT, 'out', `level-${n}`));
  const base = `http://localhost:${server.address().port}/`;
  const page = await browser.newPage();
  const errors = [];
  const api = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) api.push(u.pathname.slice(5) + u.search); });
  const t0 = Date.now();
  await page.goto(base);
  await page.waitForSelector('#unlock', { timeout: 30000 });
  const loadMs = Date.now() - t0;
  const textIs = (sel, v) => page.waitForFunction(([sel, v]) => document.querySelector(sel)?.textContent === v, [sel, v], { timeout: 10000 }).then(() => true, () => false);
  const checks = [];

  // Wait for config to arrive before using the calculator.
  await page.waitForFunction(() => true);
  await page.waitForTimeout(300);
  checks.push(['loads health + config', api.includes('health.json') && api.includes('config.json')]);

  await page.fill('#pass', 'nope'); await page.click('#unlock');
  checks.push(['wrong passphrase', await textIs('#pass-msg', 'Wrong passphrase.')]);
  checks.push(['no unlock call on wrong pass', !api.some((a) => a.startsWith('unlock.json'))]);
  await page.fill('#pass', s.PASSPHRASE); await page.click('#unlock');
  checks.push(['passphrase -> A', await textIs('#pass-msg', 'Unlocked: ' + s.SECRET_A)]);
  checks.push(['unlock call', api.some((a) => a.startsWith('unlock.json'))]);

  const f = (x) => (((x * s.K1) ^ s.K2) % s.K3) + (x % 7) * s.K4;
  let ok = true;
  for (const x of [0, 1, 7, 12345, 999999, 424242]) {
    await page.fill('#num', String(x)); await page.click('#compute');
    if (!(await textIs('#num-msg', 'Result: ' + f(x)))) ok = false;
  }
  checks.push(['compute formula', ok]);

  await page.click('h1');
  await page.keyboard.type('zz' + s.KEY_SEQUENCE);
  checks.push(['key sequence -> B', await textIs('#extra', s.SECRET_B)]);
  checks.push(['b call', api.includes('b.json')]);

  await page.goto(base + '#/' + s.ROUTE);
  checks.push(['hash route -> C', await textIs('#route', s.SECRET_C)]);
  checks.push(['route call', api.includes('route.json')]);
  checks.push(['no page errors', errors.length === 0]);

  const bad = checks.filter(([, v]) => !v).map(([k]) => k);
  failures += bad.length;
  console.log(`level-${n}: load ${loadMs} ms, ${checks.length - bad.length}/${checks.length} checks pass${bad.length ? ' FAILED: ' + bad.join(', ') : ''}${errors.length ? ' errors: ' + errors.join(' | ') : ''}`);
  await page.close();
  server.close();
}
await browser.close();

console.log('\nPlain-text appearances of each secret in the built files:');
for (const n of LEVELS) {
  const d = path.join(ROOT, 'out', `level-${n}`);
  const files = fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, f)).filter((f) => fs.statSync(f).isFile());
  const all = files.map((f) => fs.readFileSync(f, 'latin1')).join('\n');
  const keys = ['PASSPHRASE', 'KEY_SEQUENCE', 'NET_KEY', 'SECRET_A', 'SECRET_B', 'SECRET_C', 'ROUTE', 'COMMIT', 'PASS_HASH', 'SEQ_HASH', 'ROUTE_HASH'].filter((k) => k in secrets[n]);
  console.log(`  level-${n}: ${keys.filter((k) => all.includes(String(secrets[n][k]))).join(', ') || 'none'}`);
}
process.exit(failures ? 1 : 0);
