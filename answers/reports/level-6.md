LEVEL 6 REPORT

# "Vault"

## 1. Visible features
A single-page React app (React 19-era bundle built with Vite, heavily obfuscated, 6.4 MB) with the title "Vault". It shows:
- **Passphrase box**: a password `<input id=pass>`, an **Unlock** button, and a `#pass-msg` line. A wrong passphrase gives `Wrong passphrase.`
- **Calculator**: a number `<input id=num>` (min 0, max 999999), a **Compute** button, and a `#num-msg` line showing `Result: N`. Out-of-range input gives `Enter a whole number from 0 to 999999.` and, if the config hasn't loaded yet, `Still loading.`
- Two empty divs, `#extra` and `#route`. Only the hidden features fill them.

## 2. Hidden features (all confirmed in the unmodified running app)
| # | Trigger | Request | Shows |
|---|---------|---------|-------|
| A | Passphrase exactly `zephyr-orchid-3907` (case-sensitive), then click Unlock | `GET ./api/unlock.json?h=cd60c03f` | `#pass-msg` = **`Unlocked: A-9b16210d`** |
| B | Type **`hqxamm`** anywhere on the page while focus is not in an `<input>` (keydown listener on `document`). Case-insensitive (`HQXAMM` works). It keeps a rolling buffer of the last 6 single-character keys; keys like Shift are ignored, and keys typed inside inputs are ignored. | `GET ./api/b.json` | `#extra` = **`B-a1426112`** |
| C | URL hash **`#/8c043401`**. It is checked on load once config arrives and on every `hashchange`. Any other hash clears the div. | `GET ./api/route.json` | `#route` = **`C-28411559`** |

- The `h` parameter is a djb2-xor hash of the passphrase: `h=5381; for each char: h = ((33*h) ^ code) >>> 0`, output as hex. For `zephyr-orchid-3907` it is `cd60c03f`. The static server ignores it, but a real backend could check it.
- The hash route `8c043401` is not in the bundle. It comes from the decoded `config.json` flags.

### Payload decoding (function `U`)
`U(s) = for each i: out[i] = atob(s)[i] ^ KEY[i % 8] ^ ((7*i) & 255)`, with `KEY = "a5zsPv4J"`.
- `config.flags` decodes to `{"route":"8c043401","k2":63673,"k3":25673}`
- `unlock.json` payload `IB9NBH1jLEppbg==` decodes to `A-9b16210d`
- `b.json` payload `Ix8VV3hnKEpoOA==` decodes to `B-a1426112`
- `route.json` payload `Ih9GXnhkL05sMw==` decodes to `C-28411559`

## 3. Computations
- **Calculator**: `p = Math.floor(Number(input))`. If `0 ≤ p ≤ 999999`: `Result = ((413*p ^ k2) % k3) + (p % 7) * 77`, with `k2 = 63673` and `k3 = 25673`, both from config. Otherwise it shows the range error. If config is null it shows `Still loading.`
  - Checked in the app: 0→12327, 1→12511, 2→13195, 6→10835, 7→11104, 42→22322, 100→23175, 12345→2131, 500000→4188, 999998→2512, 999999→2141.
  - A further 200 random values in 0..999999 gave 0 mismatches.
  - Edge cases: empty input → 0 → 12327 (`Number("")=0`); `3.9` → 13507 (floored); `1e3` → 3814; `-0.5`, `-1` and `1000000` → range error.
  - The `^` is a 32-bit XOR, but `413*999999` is still below 2^31, so it never overflows.
- **djb2-xor** passphrase hash, as above.
- **XOR/atob payload decoder `U`**, as above.

## 4. Network activity
Every API request is `fetch("./api/"+name, {headers:{"X-Client":"vault/1.4"}})`. A non-OK response throws `Error("HTTP "+status)`, and the result is parsed as JSON.
1. On mount, `GET api/health.json`. The response (`{"ok":true,"uptime":773312}`) is ignored, and errors are swallowed.
2. On mount, `GET api/config.json`. `U(flags)` is decoded and `JSON.parse`d into config state (`route`, `k2`, `k3`). This enables the calculator and the hash-route check.
3. `GET api/unlock.json?h=<djb2x hex>`, only for the correct passphrase. Fills `#pass-msg`.
4. `GET api/b.json` on the `hqxamm` key sequence. Fills `#extra`.
5. `GET api/route.json` when the hash equals `#/`+config.route. Fills `#route`.

The only other fetch in the bundle is Vite's modulepreload polyfill, which fetches `<link rel=modulepreload>` hrefs; this page has none. There are no other requests, and no storage, cookies or console output.

## 5. Suspected but unconfirmed
- Nothing outstanding. I decoded all ~816 module-level obfuscated strings and the rest are React/DOM internals.
- The bundle has a small stack VM (`Xk`). It is used once, inside library code: it computes an index from loop variable `e` and `v2`. I didn't fully trace it, but it is not in the app component.
- No anti-debugging or integrity checks are triggered; appending code to the bundle didn't change its behaviour.
- `uptime` in health.json and the `h=` query parameter are unused client-side. They might matter to a real server.

## 6. Approach and timing (~25 min total)
1. **Decrypt and look at the files (~2 min).** Saw the `api/*.json` files and a 6.4 MB module with opaque predicates, junk IIFE wrappers (`(a=(WC(),b))` chains), constants XORed with a runtime `v2`, encoded string tables (`MV/T7/Si/Ol/P_/DW`), and a bytecode VM.
2. **Black-box probing with Playwright (~4 min).** Hooked atob, storage and crypto.subtle. Got the calculator outputs, saw the config.json `atob` call, and found that wrong passphrases make no request.
3. **Runtime oracle (~3 min).** Served a copy of the bundle with `;window.__ev=s=>eval(s)` appended. A direct eval in module scope can read any module binding. That gave `v2=1148294509` and the decoded strings.
4. **Babel simplifier (~6 min).** I wrote a custom pass that collapses the junk IIFEs to their first assignment, folds `0x…^v2`, and drops `(WC(),x)`. The app section (functions `U`, `f`, `E`) went from 3,149 lines to about 146 readable ones.
5. **Resolving strings (~4 min).** A second pass replaced every encoded string call and property key with values evaluated live in the browser. That produced near-original JSX source with every trigger in plain view.
6. **Verification (~5 min).** Confirmed everything on the unmodified app (port 8000) with network capture: each trigger, the negative cases (case sensitivity, keys typed in inputs, modifier keys, other hashes, hash on initial load, config blocked → "Still loading.") and the calculator sweep.
7. **Completeness check (~3 min).** Ran the simplifier over the whole bundle (1.1 MB after simplification), looked at every fetch and addEventListener site, and dumped all decoded constants.

Tools that helped: Playwright, the Babel packages bundled with tools/, and prettier. I didn't need webcrack, restringer or synchrony; the custom Babel pass plus the runtime eval oracle was faster for this bespoke obfuscation. I didn't use devtools.cjs breakpoints much; its network log worked, but plain Playwright request hooks were enough.
