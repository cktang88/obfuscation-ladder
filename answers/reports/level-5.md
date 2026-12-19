LEVEL 5 REPORT

## How it is packed
- `index.html` has one inline script, obfuscated with javascript-obfuscator (string array with RC4 keys, self-defending). Deobfuscated with webcrack, it is a loader:
  - key = SHA-256("3af214016a5c207c75dce78ebe563fd2507534ef"), used as an AES-256-GCM key
  - fetches `./payload.bin`; IV = the first 12 bytes; ciphertext+tag = the rest
  - decrypts it to JS, wraps it in a Blob URL and injects it as `<script type="module">`
- I decrypted payload.bin offline in Python and got a 6.0 MB obfuscated bundle: React 19 + ReactDOM plus one app component. webcrack cut it to 605 KB of readable code; the app logic is the last ~120 lines.

## 1. Visible features
- Title "Vault", an `<h1>Vault</h1>` and two sections:
  - **Passphrase box** (`#pass`, button `#unlock`, output `#pass-msg`). A wrong passphrase shows "Wrong passphrase."
  - **Calculator** (`#num` type=number min 0 max 999999, button `#compute`, output `#num-msg`).
- Two empty output divs: `#extra` and `#route`, used only by hidden features.

## 2. Hidden features (all confirmed in headless Chromium)
| Trigger | Request | Shown |
|---|---|---|
| Passphrase exactly `zephyr-zephyr-9582` (plain string compare, case-sensitive), then click Unlock | `GET api/unlock.json?h=f95d7103` | `#pass-msg` = **"Unlocked: A-33c3f426"** |
| Type `ultcpl` anywhere on the page, case-insensitive, while focus is NOT in an `<input>`. A rolling buffer holds the last 6 single-character keys, lowercased; it triggers whenever the buffer equals "ultcpl". | `GET api/b.json` | `#extra` = **"B-abccab01"** |
| URL hash `#/61e4f917`. It is checked on load (once config has arrived) and on every hashchange. Any other hash clears `#route`. | `GET api/route.json` | `#route` = **"C-def46a64"** |

- `h` query param = DJB2-xor hash of the passphrase: h=5381; for each char: h = ((h*33) ^ charCode) >>> 0; output as lowercase hex. For "zephyr-zephyr-9582" that is f95d7103. The static server ignores it.
- The route string "61e4f917" and the calculator constants come from `config.json` `flags`, decoded at runtime.
- Typing "ultcpl" inside the number input does nothing (I checked this).

## 3. Computations
- **Payload decoder `m(b64)`**: bytes = atob(b64); out[i] = byte[i] ^ "h8re4cIc"[i%8] ^ ((i*7)&255). Decoded values:
  - config.flags → `{"route":"61e4f917","k2":49693,"k3":61939}`
  - unlock → `A-33c3f426`, b → `B-abccab01`, route → `C-def46a64`
- **Calculator**: n = Math.floor(Number(input)).
  - If config has not loaded yet: "Still loading."
  - Else if 0 ≤ n ≤ 999999: "Result: " + (((n*893) ^ 49693) % 61939 + (n % 7)*45). JS `^` is 32-bit, and n*893 < 2^31, so there is no overflow.
  - Else: "Enter a whole number from 0 to 999999."
  - Checked in the app (app output = my formula):

    | Input | Result |
    |---|---|
    | 0 | 49693 |
    | 1 | 49549 |
    | 6 | 55297 |
    | 7 | 55926 |
    | 100 | 44336 |
    | 12345 | 47750 |
    | 999999 | 12296 |
    | 3.7 (floored to 3) | 51441 |
    | "" (Number("")=0) | 49693 |
    | 1e3 | 10265 |
    | 1000000, -1, -0.5 (floor → -1) | range error message |
  - Letters cannot be typed into a type=number field. Non-numeric input would give NaN, which fails the range check and shows the error message.
- **Passphrase hash**: DJB2-xor, as above.
- **Loader**: SHA-256 → AES-GCM, as above.

## 4. Network
Every app request to `./api/*` is a GET with header `X-Client: vault/1.4`. Non-OK status throws.
1. Page load: `index.html`, then `payload.bin` (the loader fetches and decrypts it), then the blob: module script.
2. On mount: `api/health.json` (`{"ok":true,"uptime":222609}`); the response is ignored and errors are swallowed.
3. On mount: `api/config.json` (`{"v":2,"region":"eu-west-1","flags":...}`). `flags` is decoded with m() and JSON-parsed into the config state (route, k2, k3). `v` and `region` are unused.
4. Correct passphrase: `api/unlock.json?h=f95d7103` → payload decoded → "Unlocked: A-33c3f426".
5. Key sequence "ultcpl": `api/b.json` → "B-abccab01" in #extra. It re-fetches each time the sequence is typed.
6. Hash `#/61e4f917`: `api/route.json` → "C-def46a64" in #route.
No other network APIs (XHR, WebSocket, beacon, cookies, storage, dynamic import) appear in the bundle beyond React internals.

## 5. Unconfirmed / suspicions
- Nothing outstanding. `config.v`, `config.region` and the `health.json` uptime are fetched but never used. The `h=` param would only matter to a real backend.
- I did not audit all 17k lines of React by hand. I grepped them for fetch, storage, listeners, timers, eval and similar, and found only stock React code. The custom code is the last ~120 lines.

## 6. Approach and time (about 15 min total)
- Decrypted the archive and listed the files (1 min). payload.bin is high-entropy, so it is encrypted.
- Extracted the inline script and ran webcrack on it (1 min). It cleanly revealed the AES-GCM loader and the hardcoded key.
- Decrypted payload.bin with Python's `cryptography` package (1 min). Ran webcrack on the 6 MB stage 2 (10 s). Grepped for fetch/keydown/hashchange/atob to find the app component, which was fully readable.
- Decoded all payloads in Python (2 min).
- Confirmed everything with Playwright plus tools/devtools.cjs: network log with headers and bodies, DOM output, keyboard and hash triggers, calculator edge cases (5 min).
- restringer and synchrony were not needed. webcrack alone was enough at both stages. No dead ends.
