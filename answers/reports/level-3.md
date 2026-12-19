LEVEL 3 REPORT

## 1. Visible features
Single-page React 19.3.1 app titled "Vault" (bundle assets/index-16FiVGld.js, Vite build; the app code is the last ~2 KB, minified but not obfuscated).
- Passphrase section: a password input (#pass) and an Unlock button (#unlock). The result appears in #pass-msg.
- Calculator: a number input (#num, 0 to 999999) and a Compute button (#compute). The result appears in #num-msg.
- Two empty divs, #extra and #route, that only fill in through hidden features.

## 2. Hidden features (all confirmed in the running app via Playwright)
String decoding function h(b64): for each byte i of atob(b64), char = byte ^ "ZCtUdGIO"[i % 8] ^ ((i*7) & 255).
- A. Hardcoded passphrase **amber-amber-4749**. Clicking Unlock with it fetches `api/unlock.json?h=6a65584b` and shows **"Unlocked: A-87194f33"**. Any other value shows "Wrong passphrase." and makes no request.
- B. Typed key sequence **vzjbni**. A document keydown listener keeps the last 6 single-character keys, lowercased, so it is case-insensitive. Keys typed into an INPUT element are ignored. When the buffer equals "vzjbni", the app fetches api/b.json and #extra shows **"B-f28102dd"**.
- C. Hash route **#/7d482b8a**. The route value comes from the decoded config. On load and on every hashchange, if location.hash === "#/7d482b8a" the app fetches api/route.json and #route shows **"C-05296931"**. Any other hash clears #route.
- D. Decoded config (api/config.json "flags") = `{"route":"7d482b8a","k2":28550,"k3":54222}`. It supplies the route and the calculator constants.

## 3. Computations
- Calculator: e = Math.floor(Number(input)). If config isn't loaded yet, it shows "Still loading.". If 0 <= e <= 999999: `Result: ((e*697 ^ 28550) % 54222) + (e % 7)*54`. Otherwise it shows "Enter a whole number from 0 to 999999.".
  Checked in the app: 0→28550, 1→28021, 7→31881, 42→7644, 12345→27755, 999999→18573, 3.9→26703 (floored to 3), ""→28550 (Number("")=0), "1e3"→3324, 1000000→error, -1→error. NaN fails the range check, so it gives the error.
- Passphrase hash (sent as ?h=): DJB2-xor variant. t=5381; for each char: t = ((t*33) ^ code) >>> 0; output as hex. For "amber-amber-4749" this gives 6a65584b. It is only sent to the server; on a static server it isn't checked.
- Payload decoder h(), as described in section 2.

## 4. Network activity
Every app request is GET ./api/<name> with header `X-Client: vault/1.4`. A non-2xx response throws "HTTP <status>".
- On mount: api/health.json, whose response ({"ok":true,"uptime":211546}) is ignored and any error swallowed. Then api/config.json, where `flags` is decoded with h() and JSON-parsed into the config.
- On Unlock with the correct passphrase: api/unlock.json?h=6a65584b. `payload` is decoded and shown in #pass-msg.
- After typing vzjbni: api/b.json. Payload decoded into #extra.
- When the hash is #/7d482b8a: api/route.json. Payload decoded into #route.
- No other network, storage or cookie use. The only other fetch is Vite's modulepreload polyfill.

## 5. Suspected but unconfirmed
Nothing outstanding. With a real backend, the server might validate ?h= against a hash of the passphrase; the static files return the same payload regardless. I did not trigger the "Still loading." state (it is only visible before config.json arrives), but it is plain in the code. The three tokens are prefixed A-/B-/C-, which suggests these three are the full set.

## 6. Approach and timing
- Decrypted the archive and listed the files: 1 min.
- Read the api/*.json files and the bundle's tail. The app code sits after React and is only minified, so no deobfuscator was needed: about 3 min. I checked the npm-installed tools but didn't use them.
- Re-implemented h() and the hash in node to decode all payloads: 1 min.
- Grepped the whole bundle for other fetch, listeners, storage and timers. Everything else is React internals: 1 min.
- Confirmed every feature, the calculator values and the network log (including the X-Client header) with tools/devtools.cjs and Playwright: about 3 min.
Total about 10 minutes. Nothing failed.
