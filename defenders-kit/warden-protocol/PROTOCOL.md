# Warden Protocol

**Server-gated oblivious key release.** A structural defense against automated/agentic extraction of
secrets from client code. For **defenders** hardening their own apps (the AfterPack / JScrambler / DRM
category), not for hiding anything from security scanners.

## The one lesson from the ladder

Every level 1–7 failed for the same reason, dressed differently: **the secret, or material that verifies
or decrypts it, was shipped to the client.** Obfuscation only changed how long it took to find.

| Level | What shipped | Attacker capability that won |
|------|--------------|------------------------------|
| 1 | plaintext | read the file |
| 2, 4 | javascript-obfuscator output | `webcrack` reverses it mechanically (seconds) |
| 3 | minified React | read the bundle tail |
| 5 | AES key = commit hash, inside the loader | read the key out, decrypt payload offline |
| 6 | AfterPack VM | Babel cleanup + **runtime eval oracle** (`window.__ev=s=>eval(s)`) reads any binding |
| 7 | PBKDF2 **verifier** + ciphertext | high-entropy pass safe; low-entropy seq/route **brute-forced offline** because the verifier shipped |

Level 7 is the hinge. A strong user passphrase was genuinely safe — PBKDF2 of real entropy, no shortcut.
What broke was the 6-letter sequence and 8-hex route: **low entropy plus a shipped verifier = offline
brute force.** The fix is not more obfuscation. It is to remove the offline oracle.

## Threat model

- **Attacker controls the client completely**: the files, the browser, devtools, an eval oracle, Playwright,
  unlimited local compute. This is the ladder's attacker and it is the right assumption.
- **Attacker is remote to the server**: it can call the gate like anyone, but does not hold its key and
  cannot exceed its rate limits without being seen.
- **Goal**: a *specific* secret (a message, a feature key, a licensed asset) should be obtainable by a
  legitimate user who knows/holds the right input, and **not** extractable by the attacker above.

## What this requires, stated honestly

- **A server is mandatory.** On a purely static host (GitHub Pages, no backend) a **low-entropy** secret
  cannot be protected, full stop: whatever you ship to verify or decrypt it is an offline oracle, and local
  compute grinds it. This is not an obfuscation-quality problem; it is information-theoretic. The only thing
  a static host can protect is a secret whose *key comes from outside the files* — e.g. a high-entropy
  passphrase the user types (level-7 passphrase) or a hardware-held key (WebAuthn PRF).
- Warden therefore has a **server component** (`warden-server.mjs`). It is not optional dressing; it is where
  the guarantee lives.

## The protocol

Setup is a **verifiable OPRF** (2HashDH over ristretto255) plus a gate.

1. **Seal (build time, `seal.mjs`).** The server generates an OPRF key `k` and publishes only the commitment
   `pk = k·G`. For each secret `S` unlocked by input `pw`, it computes `rwd = H(pw, k·H2C(pw))` and stores
   `ct = AEAD(KDF(rwd), S)`. **Shipped to the client: `pk` and `ct` only.** Not `k`, not `S`, and nothing
   that tests a guess.
2. **Gate request (runtime).** Client blinds its input: pick random `r`, send `B = r·H2C(pw)`. The server
   never sees `pw`.
3. **Admission control.** Before evaluating, the gate demands a fresh **proof-of-work**, enforces a
   **per-session guess cap** and a **sliding-window rate limit**. Every request is identical work, so the
   server cannot tell a right guess from a wrong one.
4. **Oblivious evaluate.** Gate returns `E = k·B` with a **DLEQ proof** that it used the committed `k`
   (so a malicious/MITM server can't swap keys). The server learns neither `pw`, nor `rwd`, nor `S`.
5. **Unblind + open.** Client computes `N = r⁻¹·E = k·H2C(pw)`, `rwd = H(pw, N)`, derives the AEAD key,
   decrypts `ct`. Wrong `pw` → wrong `rwd` → AEAD auth fails → nothing.

**Why the eval oracle (the thing that beat level 6) gains nothing:** there is no key or secret in any
client binding to read. The only secret-bearing step is `k·B`, computable only by the gate. Running the
client under an eval oracle gives the attacker exactly what a user has — **one throttled guess per gated
round** — and no offline fallback.

## Guarantees vs. limits

**Provably denied (given the server and its rate limits hold):**
- No offline attack. Testing one guess *requires* `k`, which never leaves the server. (Demo B: 100k offline
  guesses → 0 successes.)
- The server cannot grind either: it is oblivious (blinded input) and the hardened database is useless
  without `k` on a separate box — the OPRF password-hardening property [SoK 2022/302].
- Key-swap / MITM gate is caught by the DLEQ proof (verifiable OPRF).

**Only made expensive (not impossible):**
- Online guessing of a low-entropy input. PoW + caps + rate limits set the price; a determined attacker
  within the budget can still try. Choose entropy and limits accordingly. (Demo C: a scripted 26-guess
  batch is throttled and capped, 0 revealed.)

**Impossible for any client-only scheme, Warden included:**
- Hiding a secret that the client is *authorized to see* from a user who *is* that client. If the
  legitimate flow reveals `S` on-screen, the legitimate-but-hostile user can read `S`. Warden protects
  *other* inputs' secrets and stops bulk/offline harvesting; it does not stop one authorized reveal.
- Protecting anything on a static host whose unlock input is low-entropy. Needs the gate.

## Stronger bindings (sketch, where deployed tech exists)
- **WebAuthn PRF** (WebAuthn L3): derive part of `rwd` from a hardware authenticator so a key is bound to a
  device, not just knowledge. Deployed in passkey stacks.
- **Device/app attestation** (Play Integrity, App Attest) gates who may call `/oprf`. Real on mobile; weak
  on the open web today — treat self-attestation as none [NHIMG].
- **Threshold OPRF**: split `k` across *n* servers, need *t*; survives single-server compromise and allows
  proactive refresh [arXiv 2608.01390].

## Files
- `oprf.mjs` — verifiable 2HashDH OPRF (ristretto255) + DLEQ.
- `seal.mjs` — build-time sealer → `server-state.json` (secret) and `public/` (shippable).
- `warden-server.mjs` — the gate: PoW, caps, rate limit, oblivious evaluate.
- `public/` — `index.html`, `bundle.js` (client, esbuild-bundled), `vault.json` (pk + ciphertexts).
- `demo.mjs` — legitimate flow + offline attack + eval-oracle attack, all over HTTP in headless Chromium.

## Run
```
npm install && node seal.mjs && node demo.mjs
```

## Sources
- OPRF / password hardening: SoK: Oblivious PRFs, eprint 2022/302; threshold/verifiable OPRF, arXiv 2608.01390.
- WebAuthn PRF / device-bound keys & attestation caveats: WebAuthn L3; NHIMG hardware-attestation guide.
