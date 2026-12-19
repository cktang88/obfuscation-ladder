LEVEL 1 REPORT

## 1. Visible features
- Page titled "Vault".
- Passphrase box + "Unlock" button. A wrong passphrase shows "Wrong passphrase."
- "Calculator": a number input (0–999999) + "Compute" button that shows "Result: N". Input outside the range shows "Enter a whole number from 0 to 999999."; before config.json has loaded it shows "Still loading.".

## 2. Hidden features (all confirmed in headless Chromium)
The source is a single unobfuscated inline script. Secrets are plaintext constants, and server payloads use a light XOR obfuscation.
- **Passphrase unlock**: the passphrase is hard-coded as `harbor-falcon-3901`. Entering it sends GET `./api/unlock.json?h=528ec5a3` and the page shows **"Unlocked: A-3adf95fb"**.
- **Key sequence**: typing `rarbhz` anywhere on the page (KEY_SEQUENCE) fetches `api/b.json` and writes **"B-15d66551"** into `#extra`.
  - Matching is case-insensitive (it lowercases each key), so `RARBHZ` also works.
  - Keys typed into an INPUT element are ignored.
  - Keys whose name is longer than one character (arrows, Shift, etc.) are skipped and don't break the sequence.
  - It checks a rolling buffer of the last 6 characters, so it fires again on every repeat.
- **Hash route**: the URL hash `#/29e68702` (the route comes from the decoded config) fetches `api/route.json` and writes **"C-7aba2b3d"** into `#route`.
  - It is checked once after config loads and again on every `hashchange`.
  - Any other hash clears `#route`.
- **Decoded config**: `{"route":"29e68702","k2":3316,"k3":11774}`. The visible fields `v:2` and `region:"eu-west-1"` are not used.

## 3. Computations
- **decode(b64)**: `out[i] = bin[i] XOR NET_KEY[i % 8] XOR ((i*7) & 255)`, where NET_KEY = `"lu7cGWxd"`. It is used on `config.flags` and on every `payload`.
- **hashOf(s)**: a djb2 variant with XOR: `h = 5381; for each char: h = ((h*33) ^ code) >>> 0`. The result is returned as lowercase hex.
  - hashOf("harbor-falcon-3901") = `528ec5a3`.
  - It is only sent as the `?h=` query parameter. The static server ignores it, and the passphrase check happens client-side before the request.
- **Calculator**: `n = Math.floor(Number(input))`, which must satisfy 0 ≤ n ≤ 999999. The result is `(((n*374) ^ 3316) % 11774) + (n % 7)*66`.
  - Constants: K1 = 374 and K4 = 66 are in the code; k2 = 3316 and k3 = 11774 come from the decoded config.
  - `^` is a 32-bit int XOR. n*374 stays at or below 373,999,626, so it never overflows.
  - Checked in the running app against the formula (every value matched):

| Input | Result |
|---|---|
| "" (empty, becomes 0) | 3316 |
| 0 | 3316 |
| 1 | 3524 |
| 6 | 1468 |
| 7 | 1742 |
| 12345 | 5066 |
| 999999 | 9510 |
| 3.9 (floored to 3) | 2396 |
| 999999.5 | 9510 |
| 1e3 | 10190 |

  - 1000000 and -1 are rejected with the range message.

## 4. Network activity
Every request is a GET with the header `X-Client: vault/1.4`.

| Request | When | What the app does with it |
|---|---|---|
| `api/health.json` | on load | Response (`{"ok":true,"uptime":354282}`) is ignored, and errors are swallowed. |
| `api/config.json` | on load | Decodes `flags` into k2, k3 and the route, then runs the route check. |
| `api/unlock.json?h=<hash>` | correct passphrase | Decodes the payload into "Unlocked: …". |
| `api/b.json` | key sequence typed | Decodes the payload into `#extra`. |
| `api/route.json` | hash matches the route | Decodes the payload into `#route`. |

Nothing goes to any outside host.

## 5. Suspected but unconfirmed
- Nothing significant.
- `?h=` looks meant for a server-side check that a static server can't perform.
- config's `v` and `region`, and health's `uptime`, are never used.
- The 5 API files and the index are the whole archive, and every file is accounted for.

## 6. Approach
- Decrypted the archive and read index.html (about 2 min). The JS is not obfuscated, so the deobfuscator tools weren't needed.
- Re-implemented decode/hashOf in Node to decode every payload offline (about 2 min).
- Served the app with python http.server and drove it with a Playwright script: logged the requests and headers, tested the passphrase, the calculator edge cases, the key sequence (including case, input focus and non-character keys) and the hash route on load and via hashchange (about 5 min).
- Total time was about 10 minutes.
