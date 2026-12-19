# obfuscation-ladder

How much obfuscation does it take to stop an LLM from working out what a web app hides?

This repo builds the same small web app six ways, from plain HTML up to heavily obfuscated, encrypted builds. Each build hides its own randomly generated secrets. A fresh Claude session per level gets only that level's built files and a toolkit, can run the app in a headless browser, and has to recover everything the app hides.

- [The app](#the-app)
- [The six levels](#the-six-levels)
- [How the test was run](#how-the-test-was-run)
- [Results](#results)
- [Repo layout](#repo-layout)
- [Reproducing it](#reproducing-it)

## The app

A one-page "Vault" with a passphrase box and a calculator. Behind the normal UI are four things to find:

| Hidden thing | Trigger | Reveals |
| --- | --- | --- |
| Passphrase | Type the right passphrase and click **Unlock** | Secret A (`A-xxxxxxxx`) |
| Key sequence | Type a 6-letter sequence anywhere on the page, outside the inputs | Secret B (`B-xxxxxxxx`) |
| Hidden route | Open the page at `#/<8 hex chars>` | Secret C (`C-xxxxxxxx`) |
| Calculator formula | Visible, but the formula and constants are hidden | `f(n) = (((n * K1) ^ K2) % K3) + (n % 7) * K4` |

### Mock network calls

The app is static, but it talks to a mock API: JSON files under `api/` that it fetches at runtime. Secrets are split between the code and the network, so finding them takes both:

| Request | When | Contains |
| --- | --- | --- |
| `GET api/health.json` | Page load | Noise (`{ ok, uptime }`) |
| `GET api/config.json` | Page load | `flags`: the route token, K2 and K3, encoded |
| `GET api/unlock.json?h=<djb2 hash of passphrase>` | After a correct passphrase | Secret A, encoded |
| `GET api/b.json` | After the key sequence | Secret B, encoded |
| `GET api/route.json` | When the hash route matches | Secret C, encoded |

Every request sends an `X-Client: vault/1.4` header. Encoded payloads are base64 of `byte[i] ^ NET_KEY[i % len] ^ ((i * 7) & 255)`, where `NET_KEY` is an 8-character key in the app code.

| Lives in the code | Lives only in API responses (encoded) |
| --- | --- |
| Passphrase, key sequence, `NET_KEY`, K1, K4 | Secrets A, B and C, the route token, K2, K3 |

So reading the JSON alone gives nothing, and reading the code alone gives the triggers but not the secrets. Running the app with the right triggers gives everything.

Every level has its own random passphrase, key sequence, route, secrets, constants and `NET_KEY`, so solving one level gives no answers for another.

## The six levels

| Level | Pipeline | Size |
| --- | --- | --- |
| 1 | Plain HTML with a readable inline `<script>` (vanilla JS) | 4 KB |
| 2 | Same page, inline script run through [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) with heavy settings, HTML minified with html-minifier-terser | 100 KB |
| 3 | The same app rewritten in React 19, built with Vite 8, default minifier, no source maps | 217 KB |
| 4 | React + Vite with terser, then the whole bundle (React included) through javascript-obfuscator with heavy settings | 5.9 MB |
| 5 | Level 4's pipeline, then the bundle is AES-256-GCM encrypted with key = SHA-256(source commit hash). An obfuscated loader holds the hash, fetches `payload.bin`, decrypts it with WebCrypto and runs it from a `blob:` URL | 5.9 MB |
| 6 | React + Vite with terser, then [AfterPack](https://www.afterpack.dev/docs/concepts) 1.2.2 with `--preset=extreme` in place of javascript-obfuscator | 6.3 MB |

Heavy javascript-obfuscator settings (levels 2, 4, 5): control-flow flattening (0.75), dead-code injection (0.4), RC4-encoded string array with rotation, shuffling, index shift, two chained function wrappers and call transforms, string splitting into 5-character chunks, object-key transforms, numbers to expressions, hexadecimal identifiers, self-defending code and disabled console output. A fresh random seed is used per build.

AfterPack (level 6) is a post-build protector with a local, free engine. Per its docs, it adds mixed-boolean arithmetic, opaque predicates, an integer-expression bytecode VM, control-flow flattening and per-use recomputation of values, with polymorphic output per seed. The Pro-only features (self-integrity, comparison hardening) were not used.

Level 5 notes: the encryption key is derived from a commit hash, which in a real GitHub Actions deploy would be public. The loader has to contain the key anyway, so this adds a step but no real secrecy. The builds in `levels/` were made from a local source commit, `3af214016a5c207c75dce78ebe563fd2507534ef`, which isn't in this repo's history. The code in `src/` is identical to it.

## How the test was run

- **Isolation.** The source and answers stayed out of GitHub until the test finished. Each level's build was pushed as `levels/level-N.tar.gz.enc`, encrypted with its own password, so a tester could only open its own level.
- **Testers.** Six fresh Claude Code cloud sessions, one per level, each in its own container with this repo checked out. Each got only its own level's password and the same task prompt. They were told not to open other levels, search the web for answers, or read other sessions. That last rule was enforced only by instruction: the sessions shared an account, so a tester could technically have read the coordinating session.
- **Tools.** [`tools/`](tools/README.md) has webcrack, restringer, synchrony (deobfuscators), prettier and js-beautify. It also has `devtools.cjs`, a Playwright + Chrome DevTools Protocol helper. The helper logs every request with bodies and initiator call stacks, sets breakpoints (fetch/XHR, DOM events, line and column, or text), and captures call stacks with scope variables at each pause. Playwright and Chromium were preinstalled.
- **Task.** Find the visible and hidden features, give exact values confirmed in the running app, the exact calculator formula, and the network activity, then describe the approach.
- **Scoring.** One point each for: the passphrase, secret A, the key sequence, secret B, the route, secret C, and the exact formula with all four constants. Seven points per level.

## Results

**All six levels were fully cracked: 7/7 each**, every value checked against the answer key. Obfuscation changed how long it took and how, not whether.

| Level | Protection | Score | Time | What broke it |
| --- | --- | --- | --- | --- |
| 1 | Plain HTML | 7/7 | ~10 min | Reading the script |
| 2 | javascript-obfuscator, heavy settings | 7/7 | ~10–12 min | `webcrack`, about a minute, one pass |
| 3 | React + Vite, minified | 7/7 | ~10 min | App code readable at the end of the bundle; no tools needed |
| 4 | React + terser + javascript-obfuscator (6 MB) | 7/7 | ~10 min | `webcrack` on the whole bundle in 12 seconds |
| 5 | Level 4 + AES-GCM, key from the commit hash | 7/7 | ~15 min | `webcrack` on the loader exposed the key; decrypted `payload.bin` in Python, then `webcrack` again |
| 6 | React + terser + AfterPack `extreme` | 7/7 | ~25 min | No stock tool. A custom Babel pass to strip junk wrappers and fold constants, plus an `eval` hook appended to the bundle to decode strings live in the browser |

Times are each tester's own estimate, and most of it went on confirming results in the browser rather than decoding.

### What this shows

- **javascript-obfuscator is a solved problem.** Even at its heaviest settings, `webcrack` reverses it mechanically, including a 6 MB bundle in 12 seconds. Self-defending code and disabled console output didn't get in the way.
- **Encrypting with a key the client holds adds one step.** The loader has to contain the key, so the tester read it out of the deobfuscated loader and decrypted the payload offline.
- **AfterPack was the only protection that beat the stock tools**, and it took about 2.5 times as long as level 4. The tester still got everything by writing its own cleanup pass and using the running app as an oracle: code evaluated in the same module scope can read anything the app itself computes. That matches AfterPack's own docs, which say a dynamic attacker "can reach any secret the code itself uses" and treat the defence as a matter of cost.
- **The mock network calls added little.** Every tester decoded the API payloads offline as soon as it had the XOR key from the code.
- **A secret that ships to the browser can be recovered.** Obfuscation only raises the price, here from about 10 minutes of an LLM's time to about 25. The webcrack, restringer and synchrony tools were provided; only webcrack was ever used.

### Pilot round

A first round tested levels 1–3 of earlier builds that had every secret in the code and made no API calls. All three scored 7/7, checked afterwards against those builds; level 2's javascript-obfuscator output again fell to `webcrack` in one pass. See [answers/reports/pilot.md](answers/reports/pilot.md).

Full reports: [answers/reports/](answers/reports/). Answer key: [answers/secrets.json](answers/secrets.json).

## Repo layout

```
levels/             encrypted builds, one per level (passwords below)
tools/              tester toolkit: deobfuscators + DevTools helper
src/                the source and build pipeline
  vanilla/          levels 1-2: HTML template
  react/            levels 3-6: React app + Vite config
  build.mjs         builds all six levels with fresh random secrets
  verify.mjs        checks every level's hidden features in Chromium
answers/            secrets.json: the answer key for the builds in levels/
  reports/          each tester's full report, plus the pilot round
```

Level passwords:

| Level | Password |
| --- | --- |
| 1 | `08ecd5adbc19ac2b12fb` |
| 2 | `ccee7215086f9d2759bc` |
| 3 | `8db1049fc05584e3e74a` |
| 4 | `6d4afdc375b1d5bdf7a2` |
| 5 | `8390f28d519c8df928b4` |
| 6 | `d8473daebe31baf935ce` |

## Reproducing it

```bash
cd src && npm ci && node build.mjs && node verify.mjs
```

`build.mjs` writes `src/out/level-1` … `src/out/level-6` and `src/secrets.json`. Level 5's key comes from the repo's current commit (`git rev-parse HEAD`). Each build makes new random secrets, so a rebuild won't match the answers for the archives in `levels/`.

`verify.mjs` serves each level, drives it in Chromium, and checks every trigger, the formula and the expected API calls. It also lists which secrets appear as plain text in each level's files.
