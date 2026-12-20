# Warden-Browser: a hardening layer for client-side secrets

**Defensive scope.** This protects a defender's *own* shipped web code and secrets against automated /
agentic reverse-engineering — the same category as commercial protectors (AfterPack, JScrambler). It is not
for evading security scanners, hiding payloads, anti-sandboxing malware, or phishing. None of the mechanisms
here make sense for those uses.

## Threat model

Attacker fully controls the client: can read the bundle, run any deobfuscator (webcrack mechanically reverses
javascript-obfuscator; SMT/symbolic tools such as ReSMT and LLM pipelines like JsDeObsBench increasingly
recover semantics from VM/obfuscated code), run the page under CDP/Playwright, set breakpoints, and — the move
that beat ladder levels 1–7 — inject a **runtime eval oracle** (`window.__ev = s => eval(s)`) to read any
binding and compute anything the app computes in module scope.

What the attacker does *not* automatically have: a genuine, uninstrumented, interactive human session, and
unlimited un-throttled attempts against a server they do not control.

## Why "more obfuscation" was never going to win

Levels 1–7 all fell because the secret, or a key that unlocks it, **was present in the client** and the app
**computed the answer locally**. Obfuscation only raised the minutes:
- static layers (levels 2/4/6) → webcrack / a bespoke Babel pass;
- client-held key (level 5, commit hash) → read straight from the deobfuscated loader;
- comparison-hardening (level 7) → the brute-forceable parts fall; only the properly-encrypted part resisted,
  and only because its key genuinely was not derivable client-side.

The lesson that generalises: **you cannot keep a pure-client secret from a client-controlling attacker.** So
the design goal is not "unbreakable" — it is "raise cost, and require a genuine interactive environment."

## Core mechanisms

1. **Key off the client (the only real floor).** `protect.mjs` encrypts the secret under a random 256-bit K
   (AES-256-GCM). The bundle ships **ciphertext only** — no key, no plaintext, no hash of the secret. K lives
   server-side (`keystore.json`). An eval oracle in module scope finds nothing to read (demo Path A: every
   probe returns `ReferenceError`), because K is never there.

2. **Interaction-gated release.** The client must present an *attestation* of genuine interaction (pointer/key
   events with their wall-clock timing) to a server `/gate` endpoint. The server scores it and releases K only
   if it looks human: ≥24 events, plausible duration, non-uniform cadence (coefficient of variation ≥ 0.3),
   **sub-millisecond `performance.now()` jitter** (instant synthetic dispatch has none), and sufficient timing
   entropy. Constant-cadence bots and no-interaction oracles are rejected (demo Path A/B).

3. **Rate limiting + revocability (server-side).** K is released a bounded number of times per session, is
   per-build, and can be revoked or rotated without touching the bundle. A pure-client secret can offer none
   of this. (Demo Path B: 429 after 5 attempts.)

4. **Branchless environment fold.** The released K is XORed with a 32-byte mask derived from instrumentation
   signals (`navigator.webdriver`, an injected `window.__ev`). Genuine browser → zero mask → correct key;
   instrumented → perturbed key → **AEAD decryption simply fails**, with no `if (locked) return` statement for
   an attacker to patch out. The failure is arithmetic, not a branch.

5. **Closure-scoped key, no synchronous reveal.** All key handling lives inside one IIFE. K and the plaintext
   are never assigned to `window` or any module global, and there is no global `reveal()`/`decrypt()` to call.
   The oracle that beat levels 1–7 by reading bindings or invoking a reveal function has no target.

## What it stops / slows / cannot stop

- **Stops (cheaply):** no-interaction eval oracles; static-only extraction (nothing to extract); constant-cadence
  or instant-dispatch bots; reading K from the bundle (it isn't there).
- **Slows:** scripted attackers must now clear `navigator.webdriver` (trivial), *and* synthesise human-plausible
  timing, *and* defeat rate limits (rotate sessions / solve whatever proof-of-work or auth the server adds). Each
  is cost. Obfuscating the client gate in WASM (see below) raises it further.
- **Cannot stop:** a determined attacker who **faithfully simulates or captures-and-replays genuine human
  interaction** (demo Path C unlocks), or who simply drives a **real, non-headless browser with a human in the
  loop once** and keeps K. Because the server releases the real K to a session that passes, any session that
  can pass — by honest means or by good enough simulation — gets the secret. This is the ceiling, and it is
  fundamental, not an implementation gap.

## The honest irony

`demo.mjs` is itself an automation harness, and Path C uses it to unlock the vault by dispatching real,
jittered pointer/key events over wall-clock time. That is the proof of the ceiling: behavioural gating turns
reverse-engineering into **behavioural forgery**, which raises cost but does not close the door. The defender's
win condition is economic — make forging a genuine session, repeatedly, under rate limits, cost more than the
secret is worth — plus the operational wins of server-side revocation, rotation, and per-session audit.

## Production notes

- Compile mechanism 2/4 (entropy accumulation + mask fold) to **WASM** so key material lives in linear memory,
  not JS bindings — removes the remaining introspection surface.
- Replace the toy session rate-limit with auth-bound + IP-bound limits and a proof-of-work on `/gate`.
- Bind K release to a short-lived session key established during the interaction, so a replayed attestation
  yields a secret usable only in that session.
- Treat every folded signal as a false-positive risk to real users; prefer few robust signals over many brittle
  ones (we fold only two).

## Files
- `protect.mjs` — build step: encrypt secret under K; ship ciphertext; store K server-side.
- `server.mjs` — static host + `/gate` attestation scorer + rate limiter (exports `score` for tests).
- `client/index.html`, `client/vault.js` — the hardened app (closure-scoped, interaction-gated).
- `demo.mjs` — three-path Playwright demonstration (eval oracle / forge+hammer / simulated human).

Run: `node protect.mjs "your secret" && node demo.mjs`
