// Hardened Vault client. Everything lives inside this IIFE closure: no key, secret, or reveal function is
// ever assigned to window or any module-scope binding, so a `window.__ev = s => eval(s)` oracle running in
// global scope has nothing to read and no synchronous reveal() to call.
(function () {
  'use strict';
  const te = new TextEncoder();
  const $ = (id) => document.getElementById(id);
  const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  // ---- interaction entropy: recorded from genuine pointer/keyboard events over real wall-clock time ----
  const events = [];
  const onMove = (e) => { if (events.length < 400) events.push({ t: performance.now(), k: 0, x: e.clientX, y: e.clientY }); };
  const onKey = (e) => { if (events.length < 400) events.push({ t: performance.now(), k: 1, c: e.key.length }); };
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('keydown', onKey, { passive: true });

  // ---- branchless-ish environment fold: instrumented contexts derive a PERTURBED key and fail AEAD,
  // with no "if (locked) return" for an attacker to patch out. Genuine browser -> all-zero mask. ----
  async function envMask() {
    // Signals that are off in a genuine interactive browser and commonly on under automation.
    // Kept to two robust signals: more can be folded in, but each brittle signal risks locking out real users.
    const bad =
      (navigator.webdriver ? 1 : 0) |
      ((typeof window.__ev === 'function') ? 2 : 0);           // a wrapped-eval oracle was injected into the page
    // bad === 0 -> zero mask (no perturbation). Otherwise a 32-byte perturbation that corrupts the key.
    const seed = te.encode('envmask:' + bad);
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', seed));
    const mask = new Uint8Array(32);
    for (let i = 0; i < 32; i++) mask[i] = bad === 0 ? 0 : h[i];
    return mask;
  }

  // Build the attestation the server scores. It carries timing/shape of the interaction, never the secret.
  function attestation(sessionId) {
    const gaps = [];
    for (let i = 1; i < events.length; i++) gaps.push(+(events[i].t - events[i - 1].t).toFixed(3));
    return {
      sessionId,
      buildId: window.__BUILD__,
      n: events.length,
      duration: events.length ? +(events[events.length - 1].t - events[0].t).toFixed(3) : 0,
      gaps,
      kinds: events.map((e) => e.k),
      env: { webdriver: !!navigator.webdriver, langs: (navigator.languages || []).length },
    };
  }

  async function unlock() {
    const out = $('pass-msg');
    out.textContent = 'Checking…';
    let secretCfg;
    try { secretCfg = await (await fetch('./secret.json')).json(); } catch { out.textContent = 'load error'; return; }
    window.__BUILD__ = secretCfg.buildId;
    const sessionId = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random());

    // Ask the server to release K, presenting the interaction attestation. Rate-limited server-side.
    let res;
    try {
      res = await fetch('./gate', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(attestation(sessionId)),
      });
    } catch { out.textContent = 'gate unreachable'; return; }

    if (res.status === 429) { out.textContent = 'Too many attempts. Slow down.'; return; }
    if (!res.ok) {
      // Server rejected the attestation (no/degenerate interaction). No key is released.
      const why = await res.json().catch(() => ({}));
      out.textContent = 'Locked — interaction not recognised as genuine' + (why.reason ? ' (' + why.reason + ')' : '');
      return;
    }

    // K arrives only now, lives only in this local scope, and is immediately folded with the env mask.
    const { k } = await res.json();
    const Kbytes = b64ToBytes(k);
    const mask = await envMask();
    const eff = new Uint8Array(32);
    for (let i = 0; i < 32; i++) eff[i] = Kbytes[i] ^ mask[i];   // genuine: eff === K ; instrumented: wrong

    try {
      const key = await crypto.subtle.importKey('raw', eff, 'AES-GCM', false, ['decrypt']);
      const blob = b64ToBytes(secretCfg.ct);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(secretCfg.iv) }, key, blob);
      out.textContent = 'Unlocked: ' + new TextDecoder().decode(pt);
    } catch {
      // AEAD failure: genuine K was perturbed by the env mask. No branch said "locked" — the math just failed.
      out.textContent = 'Locked — environment check folded into key (decrypt failed)';
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    $('unlock').addEventListener('click', unlock);
  });
})();
