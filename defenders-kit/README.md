# defenders-kit

The constructive flip of the ladder. The seven levels show that **a secret shipped to the browser as a usable value can always be recovered** — obfuscation only changes how many minutes it takes. This kit is two working answers to "so what *does* hold?", designed and implemented as a defensive exercise, with honest threat models and no overclaiming.

**Defensive scope.** These protect a defender's *own* shipped code and secrets against automated/agentic reverse-engineering — the same category as commercial protectors (AfterPack, JScrambler) and DRM/anti-tamper. They are not for evading security scanners, hiding payloads, or any attacker use; none of the mechanisms make sense for those.

Both were built from the same failure analysis, from opposite directions, then compared against each other. They converged on one conclusion.

## The one conclusion

**You cannot keep a pure-client secret from a client-controlling attacker.** The only real floor is to never ship the secret as a usable value, and to anchor unforgeability in something the attacker does not hold — a server secret, or a hardware root of trust. Everything you can do purely in the client (obfuscation, VMs, environment binding, interaction checks) raises *cost*; it is never the floor. A software-only "reproducible-by-a-genuine-environment-but-unforgeable-by-an-instrumented-one" binding is impossible, because **determinism is replayability**: any input the honest path reads, a hostile client on the same machine can read or feed.

## The two approaches

### `warden-protocol/` — server-gated oblivious key release (verifiable OPRF)
The strongest primitive when the secret is gated by something the user supplies (a passphrase/PIN). The passphrase is blinded client-side and evaluated against an OPRF key `k` that lives **only** on the server, which returns `k·B` plus a DLEQ proof it used the committed key. The result unblinds to a decryption key. Nothing offline-testable ever ships, so testing even one guess requires an online, rate-limited, proof-of-work-gated round. The eval oracle that beat level 6 gains nothing: there is no key or secret in any client binding to read.
- **Denies** the offline attack outright (demo: 100k offline guesses → 0), server grinding (oblivious; a stolen ciphertext DB is useless without `k`), and key-swap MITM (DLEQ).
- **Prices** online guessing of a low-entropy input via PoW + per-session cap + rate limit.
- **Cannot** hide a secret from the authorized user who sees it, nor protect a low-entropy secret on a static host with no server — stated plainly in `PROTOCOL.md`.

### `warden-browser/` — key-off-client + interaction-gated release
For protecting code/content that must run for real users where there is **no** user-supplied secret. The secret ships as AES-256-GCM ciphertext only; the key lives server-side and is released only after the client presents an attestation of genuine human interaction (pointer/key timing with sub-millisecond `performance.now()` jitter that instant synthetic dispatch lacks), behind a per-session rate limit and build-rotatable keys. The key handling is closure-scoped with no synchronous `reveal()`, and an environment "fold" corrupts the key arithmetically under instrumentation rather than via a patchable `if`.
- **Stops cheaply** no-interaction eval oracles (demo Path A: every probe → `ReferenceError`), static extraction (nothing to extract), and constant-cadence bots (Path B: 403 then 429).
- **Raises automation cost**: an attacker must clear `navigator.webdriver`, forge human-plausible timing, and beat rate limits.
- **Cannot stop** faithful human-timing simulation or one real human-in-the-loop run (demo Path C unlocks) — the honest ceiling. Interaction detection is a CAPTCHA-class arms race and should be a *cost multiplier*, never the floor.

## How they relate (the compare-notes result)

The two tracks are complementary, not competing. The protocol track supplies the real floor (no offline oracle); the browser track supplies an automation-cost multiplier on top of it. In review, each adopted the other's strongest idea: the browser design folds in the **oblivious OPRF gate** to replace its clear-text server key, and the protocol design folds in **interaction attestation as admission-control weight** (weak human-plausibility → higher PoW / more of the guess budget) to tell a legit low-rate human from an automated caller within the budget.

A genuine reproducible-on-device / unforgeable-off-device anchor does exist, but it is **hardware**, not shipped code: WebAuthn PRF or a Secure Enclave, enrolled and attested once server-side.

## Decision guide for a defender

1. **Fix the secret's entropy first.** A high-entropy unlock (real passphrase or hardware key) plus a memory-hard KDF (Argon2) is protectable even on a static host. A low-entropy secret is not — don't ship it.
2. **Secret the user knows + any server available?** Use `warden-protocol` (OPRF gate). Strongest primitive; denies the offline attack even for low entropy.
3. **Protecting code/content for real users with no user secret?** Use `warden-browser` (key-off-client + interaction binding) as an automation-cost multiplier — knowing it has no offline floor without a server.
4. **Best:** oblivious committed gate as the floor, interaction attestation as an admission-control multiplier, a memory-hard KDF on the input, plus per-build key rotation + rate limit + PoW.
5. **No server at all?** You can only raise cost. Accept it, and never put a low-entropy secret on a static page.

## Running the demos

Both demos drive a real headless Chromium and need Node 18+ and Playwright's Chromium.

```bash
# warden-protocol: legitimate flow + offline attack + eval-oracle attack
cd warden-protocol && npm install && npm run build && node seal.mjs && node demo.mjs

# warden-browser: eval-oracle / forge-and-hammer / simulated-human paths
cd warden-browser && npm install && npx playwright install chromium && node protect.mjs "your secret" && node demo.mjs
```

Runtime/build artifacts (`server-state.json`, `keystore.json`, `public/bundle.js`, the sealed `vault.json`/`answers.json`, `node_modules/`) are git-ignored — the demos regenerate them, and some hold demo keys that must never be committed. Read `warden-protocol/PROTOCOL.md` and `warden-browser/DESIGN.md` for the full threat models and honest limits.

> These are research artifacts, not audited production code. Treat them as worked illustrations of the conclusion above, not as drop-in libraries.
