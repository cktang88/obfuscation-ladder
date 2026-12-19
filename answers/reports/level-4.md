LEVEL 4 REPORT

Files: index.html, assets/index-BEfVq86X.js (6.09 MB: javascript-obfuscator output with RC4 string array, wrapping a Vite/React 19 bundle), api/{health,config,b,route,unlock}.json.

## 1. Visible features
- Heading "Vault".
- Passphrase box (#pass, password field) + "Unlock" button (#unlock) → message in #pass-msg. A wrong passphrase shows "Wrong passphrase."
- "Calculator" box: number input #num (min 0, max 999999) + "Compute" button → #num-msg.
- Two empty divs #extra and #route that only fill through hidden triggers.

## 2. Hidden features (all confirmed in the running app, Chromium via Playwright)
A. Passphrase exactly `cobalt-falcon-2760` (case-sensitive, compared on the client) + Unlock → GET ./api/unlock.json?h=d3f02f18; #pass-msg = "Unlocked: A-25ec5ed9".
B. Type the letters `nsaqiz` anywhere on the page when focus is NOT in an <input> (any case: keys are lowercased; a rolling buffer keeps the last 6 one-character keys) → GET ./api/b.json; #extra = "B-7f45c7b0". Typing it inside an input does nothing (confirmed). It fires again every time the buffer matches.
C. URL hash `#/59709751` (on load or via hashchange, once config has loaded) → GET ./api/route.json; #route = "C-e98d013a". Any other hash clears #route to "".
Hidden config: config.json.flags decodes to {"route":"59709751","k2":44314,"k3":74419}, which supplies the route for C and the calculator constants.

## 3. Computations
- Payload decoder m(s): b = atob(s); out[i] = b[i] XOR key[i % 8] XOR ((i*7) & 255), key = "p4IWg4A9". Used for config.flags and all three payloads (and reproduced offline in Node with the same results).
- Unlock query hash (djb2-xor variant): h = 5381; for each char c: h = ((h*33) ^ charCode(c)) >>> 0; sent as lowercase hex. For cobalt-falcon-2760 this gives d3f02f18 (matches the observed request). The static server ignores h; it is only sent.
- Calculator: n = Math.floor(Number(input)). If config is not loaded yet → "Still loading.". If 0 <= n <= 999999 → "Result: " + (((n*312) ^ 44314) % 74419 + (n % 7) * 63); otherwise → "Enter a whole number from 0 to 999999.". (JS precedence: * before ^; n*312 ≤ 311,999,688 so it fits in int32.)
  Checked in the app (app = formula on every case): 0→44314, 1→44129, 6→43972, 7→42386, 100→54648, 142→136, 12345→32693, 999999→65893, 3.9→44911 (floored to 3), 999999.9→65893, 1e3→67899, empty input→44314 (Number("")=0), 1000000 / -1 / -0.5 (floors to -1) → range error. A non-numeric string can't be typed into the number input, so the input stays empty → 44314. NaN would fail the range check.

## 4. Network activity (all GETs with header X-Client: vault/1.4, via h(path) = fetch("./api/"+path), which throws on a non-OK status)
1. On mount: api/health.json ({"ok":true,"uptime":216686}): the response is ignored and errors are swallowed.
2. On mount: api/config.json: flags is decoded with m() and JSON-parsed into the app's state (route, k2, k3). This turns on the calculator and the hash watcher.
3. On a correct passphrase: api/unlock.json?h=d3f02f18 → payload MR51dx50Xm0sMg== → "A-25ec5ed9".
4. On the nsaqiz key sequence: api/b.json → payload Mh5wJE8iCD8qOw== → "B-7f45c7b0".
5. When the hash is #/59709751: api/route.json → payload Mx4ie0NzWzl7ag== → "C-e98d013a".
Apart from these, only index.html and the JS bundle load. No modulepreload links exist, so the Vite preload polyfill does nothing.

## 5. Suspected but unconfirmed
Nothing outstanding. I grepped the deobfuscated bundle (~17k lines; everything other than the app component is stock scheduler/React/ReactDOM) for other fetches, storage, eval, timers, postMessage and location use, and found only the app code above. I did not diff the React portion line by line against upstream React, so a subtle change buried in library code can't be ruled out completely, but there are no app strings or extra network calls in it. health.json uptime is unused.

## 6. Approach and timing (about 10 minutes in total)
- Decrypt and list files, read the api JSONs (~1 min).
- Loaded the page in Playwright with tools/devtools.cjs to see the DOM and the network on load (~1 min).
- webcrack on the 6 MB bundle (12 s) produced fully readable code: string array decoded, control flow restored, JSX rebuilt. The app component sits at the end of the file (~2 min to read). restringer and synchrony weren't needed.
- Rewrote the decoder and hash in Node to decode every payload offline (~1 min).
- Drove the app with a Playwright script to confirm each trigger, the negative cases (wrong/case-changed passphrase, sequence typed inside an input, leaving the hash), the hash on direct load and the calculator edge cases, and logged request headers (~4 min).
- What didn't matter: the obfuscation is heavy in size but webcrack undoes it completely. No anti-debugging got in the way when the page ran under CDP.
