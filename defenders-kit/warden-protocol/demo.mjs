// End-to-end demo, all over HTTP through the real gate server + headless Chromium.
//   A. LEGITIMATE flow: correct input -> secret revealed in the browser.
//   B. OFFLINE / STATIC-ONLY attack: attacker has every shipped file but no server -> cannot test one guess.
//   C. EVAL-ORACLE attack: attacker runs the client code (window.__ev-style) -> gains nothing beyond a
//      normal user; the gate's PoW + rate limit throttle bulk guessing; no shipped oracle exists.
import { start } from './warden-server.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const answers = JSON.parse(fs.readFileSync(new URL('./answers.json', import.meta.url)));

const server = await start(0);
const port = server.address().port;
const base = `http://localhost:${port}/`;
const browser = await chromium.launch();
const line = (s) => console.log(s);

// ---------- A. Legitimate ----------
line('\n=== A. LEGITIMATE FLOW (correct inputs, real browser) ===');
{
  const page = await browser.newPage();
  await page.goto(base);
  await page.fill('#pass', answers.unlock.input);
  await page.click('#unlock');
  await page.waitForFunction(() => /Unlocked|Wrong|gate/.test(document.getElementById('pass-msg').textContent), null, { timeout: 30000 });
  const msg = await page.textContent('#pass-msg');
  line(`  passphrase "${answers.unlock.input}" -> ${msg}`);
  line(`  expected secret: ${answers.unlock.secret}  | match: ${msg.includes(answers.unlock.secret)}`);
  // key sequence
  await page.evaluate(() => window.focus());
  for (const ch of answers.seq.input) await page.keyboard.press(ch);
  await page.waitForFunction(() => document.getElementById('extra').textContent.length > 0, null, { timeout: 30000 }).catch(() => {});
  line(`  key sequence "${answers.seq.input}" -> #extra = ${await page.textContent('#extra')}  | match: ${(await page.textContent('#extra')) === answers.seq.secret}`);
  // route
  await page.goto(base + '#/' + answers.route.input);
  await page.waitForFunction(() => document.getElementById('route').textContent.length > 0, null, { timeout: 30000 }).catch(() => {});
  line(`  route "#/${answers.route.input}" -> #route = ${await page.textContent('#route')}  | match: ${(await page.textContent('#route')) === answers.route.secret}`);
  await page.close();
}

// ---------- B. Offline / static-only ----------
line('\n=== B. OFFLINE / STATIC-ONLY ATTACK (all shipped files, no gate server) ===');
{
  const vault = JSON.parse(fs.readFileSync(new URL('./public/vault.json', import.meta.url)));
  line(`  attacker has: public/index.html, public/bundle.js, public/vault.json`);
  line(`  vault.json holds pk + ciphertexts. To decrypt ANY ciphertext the attacker needs rwd = k*H2C(input).`);
  line(`  k is not in any shipped file (grep):`);
  const shipped = ['public/index.html', 'public/bundle.js', 'public/vault.json'].map((f) => fs.readFileSync(new URL('./' + f, import.meta.url), 'utf8')).join('\n');
  line(`    server key k present in bundle? ${shipped.includes(JSON.parse(fs.readFileSync(new URL('./server-state.json', import.meta.url))).k)}`);
  // Try the full brute force over the low-entropy route space (8 hex = 2^32) OFFLINE: impossible to even TEST a guess,
  // because there is no verifier. Demonstrate on the SEQ space (6 lowercase = 26^6 ~ 3e8) that a guess cannot be checked.
  line(`  Attempt to verify a guess offline: for a guess g, we can compute H2C(g) but NOT k*H2C(g) without k.`);
  line(`  AEAD decrypt with a random key fails auth, and we have no way to know the right key. Trying 100k guesses:`);
  // simulate: without k, the best the attacker can do is guess rwd at random -> AEAD auth fail every time
  const { gcm } = createRequire(import.meta.url)('@noble/ciphers/aes');
  const { sha256 } = createRequire(import.meta.url)('@noble/hashes/sha256');
  const te = new TextEncoder();
  const blob = Uint8Array.from(Buffer.from(vault.vault.seq, 'base64'));
  let hits = 0;
  for (let i = 0; i < 100000; i++) {
    const fakeRwd = sha256(te.encode('guess' + i)); // attacker cannot do better than this without k
    const key = sha256(new Uint8Array([...te.encode('aead\x00'), ...fakeRwd]));
    try { gcm(key, blob.slice(0, 12)).decrypt(blob.slice(12)); hits++; } catch {}
  }
  line(`    100000 offline guesses, successful decrypts: ${hits}  (0 = offline attack structurally fails)`);
  line(`  VERDICT: with no server, the low-entropy secrets are unrecoverable. Contrast L7, where the shipped`);
  line(`  SHA-256 verifier let the 6-letter seq and 8-hex route be brute-forced offline.`);
}

// ---------- C. Eval oracle ----------
line('\n=== C. EVAL-ORACLE ATTACK (attacker runs the client code in the browser) ===');
{
  const page = await browser.newPage();
  await page.goto(base);
  // The attacker can read every client-side binding via an eval oracle. Show that none of it yields k or a secret.
  const probe = await page.evaluate(async () => {
    // simulate window.__ev=eval: the attacker evaluates arbitrary expressions in page scope
    const out = {};
    out.hasWardenApi = typeof window.Warden?.gatedReveal === 'function';
    out.vault = await (await fetch('./vault.json')).json();
    // can the attacker find k anywhere reachable? no. The best they can do is CALL the gate like a user.
    return { hasWardenApi: out.hasWardenApi, pk: out.vault.pk.slice(0, 12) + '…', ids: Object.keys(out.vault.vault) };
  });
  line(`  eval oracle can read: Warden API present=${probe.hasWardenApi}, pk=${probe.pk}, ciphertext ids=${probe.ids}`);
  line(`  eval oracle CANNOT read k (not in page) — so to test a guess it must call the gate, exactly like a user.`);
  // Attacker scripts a bulk online guessing loop against the gate using the real client. The gate throttles it.
  const t0 = Date.now();
  const result = await page.evaluate(async () => {
    const sid = 'attacker-bulk';
    const tries = ['aaaaaa','bbbbbb','cccccc','dddddd','eeeeee','ffffff','gggggg','hhhhhh','iiiiii','jjjjjj',
                   'kkkkkk','llllll','mmmmmm','nnnnnn','oooooo','pppppp','qqqqqq','rrrrrr','ssssss','tttttt',
                   'uuuuuu','vvvvvv','wwwwww','xxxxxx','yyyyyy','zzzzzz'];
    let ok = 0, blocked = 0, lastErr = '';
    for (const g of tries) {
      try { const v = await window.Warden.gatedReveal(sid, 'seq', g); if (v) ok++; }
      catch (e) { blocked++; lastErr = e.message; }
    }
    return { attempted: tries.length, revealed: ok, blockedByGate: blocked, lastErr };
  });
  line(`  attacker scripted ${result.attempted} online guesses via the real client:`);
  line(`    secrets revealed: ${result.revealed}`);
  line(`    blocked by gate (PoW/rate/cap): ${result.blockedByGate}  last: "${result.lastErr}"`);
  line(`    wall time for the batch: ${((Date.now() - t0) / 1000).toFixed(1)}s (PoW cost per request + cap)`);
  line(`  VERDICT: the eval oracle is no stronger than a normal user. Bulk guessing is throttled by the gate,`);
  line(`  and there is no offline oracle to fall back on. (Raise powBits / lower the cap to taste.)`);
  await page.close();
}

await browser.close();
server.close();
line('\nDone.');
