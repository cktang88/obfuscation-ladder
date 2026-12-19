LEVEL 2 REPORT

## Files
`level-2/index.html` (~100 KB, one inline obfuscator.io-style script: RC4-encoded string array `_0x35db` of 492 strings, rotated, decoder `_0xff97`, control-flow objects, hex-arithmetic constants), plus `api/{health,config,unlock,b,route}.json` as static files.

## 1. Visible features
- Title/heading "Vault".
- **Passphrase box** (`#pass`, password field) and **Unlock** button. Any wrong value shows "Wrong passphrase." in `#pass-msg`.
- **Calculator** (`#num`, number field, "0 to 999999") and **Compute** button. Output "Result: N" in `#num-msg`. Out of range or NaN shows "Enter a whole number from 0 to 999999." If config hasn't loaded yet it shows "Still loading." (checked by stalling config.json).
- Two empty output divs, `#extra` and `#route`, which only the hidden features fill.

## 2. Hidden features (all checked in Chromium)
| Trigger | Effect | Revealed value |
|---|---|---|
| Passphrase exactly `amber-lantern-5520` (case-sensitive; "Amber-…" fails), then click Unlock | GET `./api/unlock.json?h=69f35230`; `#pass-msg` = "Unlocked: " + decoded payload | **`A-4413020b`** → "Unlocked: A-4413020b" |
| Type `glqutt` anywhere on the page outside an `<input>` (keydown; single-character keys only; case-insensitive because of toLowerCase; keeps the last 6 chars; non-character keys like Shift are ignored and do not reset it; typing inside an input does nothing) | GET `./api/b.json`; `#extra` = decoded payload | **`B-b73dbd24`** |
| URL hash exactly `#/d368f420` (the route comes from the decrypted config; case-sensitive). Fires on hashchange and also on page load once config arrives, so a direct link works too | GET `./api/route.json`; `#route` = decoded payload. Any other hash clears `#route` | **`C-35705dfb`** |
| Hidden config: `config.json` `flags` decrypts to | — | `{"route":"d368f420","k2":56268,"k3":86437}` |

The passphrase is a plaintext constant in the client. The `?h=` query is the hash of the passphrase, but it's a static server, so the server ignores it. The payload decodes the same without it. The app sends the header `X-Client: vault/1.4` on every API fetch.

## 3. Computations
**Payload decoder** (used for all payloads and for config flags): `bytes = atob(s)`; `out[i] = bytes[i] ^ key[i % 8] ^ ((i*7) & 255)`, where key = `"AcCtqbyy"`.

**Passphrase hash** (`h` param): a djb2-xor variant. `h = 5381; for each char c: h = ((h*33) ^ c) >>> 0`. The result is lowercase hex. For "amber-lantern-5520" it's `69f35230` (matches the request seen).

**Calculator**: `n = Math.floor(Number(input))`. It's valid if `0 <= n <= 999999` (NaN fails). Then
`result = ((n*602) ^ 56268) % 86437 + (n % 7) * 31`
(602 and 31 are hard-coded; k2 = 56268 and k3 = 86437 come from the decrypted config. `^` is int32 XOR; n*602 ≤ 601,999,398 so it never overflows.)

Checked in the app, and every case matched the model:
0→56268, 1→55733, 6→54922, 7→52154, 42→47368, 12345→20692, 999999→5990, "3.9"→floor 3→56607, "0.5"→0→56268, "1e3"→1000→47507, **empty input → Number("")=0 → 56268** (an edge case: blank is accepted as 0), 1000000 and -1 → the range error message.

## 4. Network activity
All requests are `fetch("./api/"+name, {headers:{"X-Client":"vault/1.4"}})`. A non-OK response throws "HTTP <status>"; the body is parsed as JSON.
1. On load: `GET api/health.json` → `{"ok":true,"uptime":669758}`. The response is ignored and errors are swallowed.
2. On load: `GET api/config.json` → `{"v":2,"region":"eu-west-1","flags":…}`. The app decrypts `flags` into config (route, k2, k3), which enables the calculator, then checks the current hash for the route trigger. `v` and `region` are unused.
3. On correct passphrase: `GET api/unlock.json?h=69f35230` → payload → "Unlocked: A-4413020b".
4. On the `glqutt` key sequence: `GET api/b.json` → `#extra` "B-b73dbd24". It re-fetches each time the sequence completes.
5. On hash `#/d368f420`: `GET api/route.json` → `#route` "C-35705dfb".
No other requests. There's no console output, storage, timers, or anti-debug behaviour at runtime.

## 5. Suspected but unconfirmed
- Nothing outstanding. `v:2`, `region`, the `h` hash and `health.uptime` look like decoys, or would only matter to a real server (for example, if the server validated `h`). Webcrack removed the obfuscator's self-defending/debug-protection wrapper code (6 changes). Running the original showed no effect from it.

## 6. Approach and timing
- Decrypt + list files: ~1 min. The api JSON was visible right away, but payloads are base64 and XOR'd.
- Pulled the inline script out of the HTML and ran `webcrack` (~1 min). It resolved the string array, rotation and RC4 decoder, plus the control-flow objects, into a clean ~100-line readable program. That was the decisive tool.
- Re-implemented the decoder in node to decode all payloads and config, and computed the djb2 hash (~2 min).
- Verified everything in Chromium through `tools/devtools.cjs` (network log with headers) and plain Playwright: wrong and right passphrases, 13 calculator inputs against the model, the key sequence (including typing inside an input and Shift mixed in), wrong, right and uppercase hashes, direct load with the hash, and stalling config.json for "Still loading." (~5 min).
- I didn't need restringer or synchrony. Total ~10–12 minutes.
