# Tester tools

Install once:

```bash
cd tools && npm ci
```

That gives these command-line tools in `tools/node_modules/.bin/`:

| Tool | What it does |
| --- | --- |
| `webcrack` | Deobfuscates javascript-obfuscator output and unpacks webpack/browserify bundles |
| `restringer` | Deobfuscator for many obfuscator styles (string arrays, proxies, dead code, etc.) |
| `synchrony` | Deobfuscator aimed at javascript-obfuscator output (npm package `deobfuscator`) |
| `prettier`, `js-beautify` | Reformat minified code |

Plus `devtools.cjs`, which gives a script what the browser DevTools panels give a person. It uses Playwright and the Chrome DevTools Protocol:

- **Network**: every request, with method, URL, headers, POST body, status, response body, and the JS call stack that started it.
- **Breakpoints**: on any fetch or XHR whose URL contains some text, on DOM events (`click`, `keydown`, `hashchange`, …), at a URL plus line and column, or wherever some text appears in any loaded script (useful for one-line minified files).
- **On each pause**: the call stack, including async frames, with each frame's local, closure and module variables. You can also evaluate expressions in any paused frame.
- **Scripts**: the source of every script that ran, including `blob:` URLs and `eval`'d code.

```js
const dt = require('./tools/devtools.cjs');
const s = await dt.open('http://localhost:8000/', {
  onPause: async (pause, ctl) => {
    console.log(dt.formatPause(pause));        // call stack + scope variables
    console.log(await ctl.evaluate('someVar'));  // evaluate in the top paused frame
  },
});
await s.breakOnFetch('');            // pause on every fetch/XHR
await s.breakOnEvent('click');       // pause in click listeners
await s.page.click('button');        // drive the page with normal Playwright calls
console.log(s.network, s.console);   // everything recorded so far
const scripts = await s.allScripts();
await s.close();
```

The page stays paused while `onPause` runs, and resumes when it returns. Serve the app over HTTP first (for example `python3 -m http.server 8000`): it fetches files at runtime, so `file://` won't work.
