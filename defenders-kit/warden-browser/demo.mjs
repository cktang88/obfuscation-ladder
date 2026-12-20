// Demonstration harness. Drives the hardened Vault three ways in headless Chromium and prints what each
// attacker path recovers. The irony is explicit: this file is itself an automation harness — Path C shows
// that a harness WILLING to faithfully simulate human-timed interaction defeats the gate. That is the point:
// the layer raises cost and forces genuine-looking interaction; it does not make client code unbreakable.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { start } from './server.mjs';

const STEALTH = `Object.defineProperty(navigator, 'webdriver', { get: () => false });`;  // trivially done by any attacker
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Injected into the page: dispatch real pointer/key events with heavy-tailed, sub-ms-jittered human timing.
const SIMULATE_HUMAN = `
  (async () => {
    const rnd = (a, b) => a + Math.random() * (b - a);
    for (let i = 0; i < 48; i++) {
      const pause = Math.random() < 0.15 ? rnd(160, 650) : rnd(8, 22);   // occasional pauses, mostly quick moves
      await new Promise(r => setTimeout(r, pause));
      if (Math.random() < 0.8)
        document.dispatchEvent(new PointerEvent('pointermove', { clientX: rnd(0,800)|0, clientY: rnd(0,600)|0 }));
      else
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    }
    window.__humanDone = true;
  })();
`;

async function run() {
  const server = await start();
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const line = (p, r) => console.log(`\n### ${p}\n${r}`);

  // ---- Path A: naive eval oracle, no interaction ----
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(`window.__ev = (s) => eval(s);`);     // the exact oracle that beat levels 1-7
    await page.goto(base);
    // Try to scrape the key/secret the way the level-6/7 tester did: read module-scope bindings.
    const scrape = await page.evaluate(() => {
      const probes = ['K', 'Kbytes', 'eff', 'secret', 'SECRET', 'unlock', 'reveal'];
      const found = {};
      for (const name of probes) { try { found[name] = typeof window.__ev(name); } catch { found[name] = 'ReferenceError'; } }
      // also scan window for anything holding 32 bytes / the plaintext
      const globals = Object.keys(window).filter((k) => /vault|secret|key/i.test(k));
      return { found, suspiciousGlobals: globals };
    });
    await page.click('#unlock');
    await page.waitForTimeout(400);
    const msg = await page.textContent('#pass-msg');
    line('Path A — eval oracle, no interaction',
      `oracle probes: ${JSON.stringify(scrape.found)}\nsuspicious globals: ${JSON.stringify(scrape.suspiciousGlobals)}\nUI: "${msg}"`);
    await ctx.close();
  }

  // ---- Path B: forge/hammer the gate directly (bypassing the UI) ----
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base);
    const r = await page.evaluate(async () => {
      const build = await (await fetch('./secret.json')).json();
      const out = [];
      // degenerate attestation (what an agent produces without actually interacting), hammered with one session
      for (let i = 0; i < 7; i++) {
        const res = await fetch('./gate', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: 'attacker-1', buildId: build.buildId, n: 30, duration: 0,
            gaps: Array(29).fill(0), kinds: [], env: { webdriver: false } }) });
        out.push(res.status + ' ' + (await res.json()).reason);
      }
      return out;
    });
    line('Path B — forge + hammer /gate (single session)', r.map((x, i) => `attempt ${i + 1}: ${x}`).join('\n'));
    await ctx.close();
  }

  // ---- Path C: stealth (clear webdriver) + faithfully simulate human-timed interaction ----
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(STEALTH);
    await page.goto(base);
    await page.evaluate(SIMULATE_HUMAN);
    await page.waitForFunction('window.__humanDone === true', { timeout: 20000 });
    await page.click('#unlock');
    await page.waitForFunction(() => /Unlocked|Locked/.test(document.getElementById('pass-msg').textContent), { timeout: 10000 });
    const msg = await page.textContent('#pass-msg');
    line('Path C — stealth + simulated human interaction (the ceiling)', `UI: "${msg}"`);
    await ctx.close();
  }

  await browser.close();
  server.close();
}
run().catch((e) => { console.error(e); process.exit(1); });
