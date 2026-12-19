# Pilot round (builds without network calls)

The first builds had all secrets in the code and made no API calls. Levels 1-3 were tested; levels 4-5 never started (their testers were sent placeholder passwords) and the round was stopped once the network-call version was ready.

Every answer below was checked afterwards by decrypting the pilot archives from git history (commit 75fcbf6) and running the claimed triggers and formula in Chromium.

| Level | Score | Time (self-reported) | How |
| --- | --- | --- | --- |
| 1 | 7/7 | ~3 min | Read the plain inline script, confirmed in Playwright |
| 2 | 7/7 | ~10 min (deobfuscation ~2 min) | `webcrack` recovered every string, constant and branch of the javascript-obfuscator output in one pass; confirmed in Playwright |
| 3 | 7/7 | ~8 min | App code readable at the tail of the minified Vite bundle; confirmed in Playwright |
