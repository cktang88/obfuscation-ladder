// DevTools helpers on top of Playwright + the Chrome DevTools Protocol (CDP).
// Gives you what the DevTools panels give a person: every network request with headers, bodies and the
// JS call stack that started it; breakpoints (by URL/line/column, by text in a script, on fetch/XHR, on DOM
// events); and, on every pause, the call stack with each frame's local and closure variables.
//
//   const dt = require('./devtools.cjs');
//   const s = await dt.open('http://localhost:8000/', {
//     onPause: async (p, ctl) => { console.log(dt.formatPause(p)); console.log(await ctl.evaluate('this')); },
//   });
//   await s.breakOnFetch('unlock');          // pause when a fetch/XHR URL contains "unlock"
//   await s.page.click('#some-button');       // drive the page with normal Playwright calls
//   console.log(s.network);                   // [{ method, url, status, requestHeaders, postData, body, initiator }]
//   await s.close();
//
// A handler for onPause runs while the page is paused; the page resumes when it returns.
const { chromium } = require('playwright');

function frameInfo(f, scripts) {
  return {
    fn: f.functionName || '(anonymous)',
    url: f.url || scripts.get(f.location?.scriptId)?.url || '',
    line: f.location ? f.location.lineNumber : f.lineNumber,
    col: f.location ? f.location.columnNumber : f.columnNumber,
  };
}

function stackFrames(stack, scripts) {
  const out = [];
  for (let s = stack; s; s = s.parent) {
    if (s.description) out.push({ fn: `-- async ${s.description} --`, url: '', line: -1, col: -1 });
    for (const f of s.callFrames) out.push(frameInfo(f, scripts));
  }
  return out;
}

function preview(v) {
  if (!v) return 'undefined';
  if ('value' in v) return JSON.stringify(v.value)?.slice(0, 200);
  if (v.unserializableValue) return v.unserializableValue;
  return (v.description || v.type || '').slice(0, 200);
}

async function open(url, opts = {}) {
  const browser = await chromium.launch(opts.launch || {});
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const scripts = new Map();
  const network = [];
  const byId = new Map();
  const consoleLog = [];
  const pauses = [];
  const maxScopeVars = opts.maxScopeVars ?? 40;
  const scopeFrames = opts.scopeFrames ?? 3;

  cdp.on('Debugger.scriptParsed', (e) => scripts.set(e.scriptId, e));
  cdp.on('Network.requestWillBeSent', (e) => {
    const r = {
      id: e.requestId, method: e.request.method, url: e.request.url, type: e.type,
      requestHeaders: e.request.headers, postData: e.request.postData,
      initiator: e.initiator?.stack ? stackFrames(e.initiator.stack, scripts) : e.initiator?.type,
    };
    byId.set(e.requestId, r);
    network.push(r);
  });
  cdp.on('Network.responseReceived', (e) => {
    const r = byId.get(e.requestId);
    if (r) Object.assign(r, { status: e.response.status, mimeType: e.response.mimeType, responseHeaders: e.response.headers });
  });
  cdp.on('Network.loadingFinished', async (e) => {
    const r = byId.get(e.requestId);
    if (!r || !/json|text|javascript|html/.test(r.mimeType || '')) return;
    try {
      const b = await cdp.send('Network.getResponseBody', { requestId: e.requestId });
      r.body = b.base64Encoded ? Buffer.from(b.body, 'base64').toString('latin1') : b.body;
    } catch {}
  });
  cdp.on('Network.loadingFailed', (e) => { const r = byId.get(e.requestId); if (r) r.error = e.errorText; });
  page.on('console', (m) => consoleLog.push({ type: m.type(), text: m.text() }));
  page.on('pageerror', (e) => consoleLog.push({ type: 'pageerror', text: e.message }));

  cdp.on('Debugger.paused', async (e) => {
    const p = { reason: e.reason, data: e.data, hitBreakpoints: e.hitBreakpoints, frames: [], asyncFrames: [] };
    try {
      for (const [i, f] of e.callFrames.entries()) {
        const fr = { ...frameInfo(f, scripts), scopes: [] };
        if (i < scopeFrames) {
          for (const sc of f.scopeChain) {
            if (sc.type === 'global') continue;
            const props = await cdp.send('Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true });
            fr.scopes.push({
              type: sc.type,
              vars: Object.fromEntries(props.result.slice(0, maxScopeVars).map((x) => [x.name, preview(x.value)])),
            });
          }
        }
        p.frames.push(fr);
      }
      if (e.asyncStackTrace) p.asyncFrames = stackFrames(e.asyncStackTrace, scripts);
      pauses.push(p);
      if (opts.onPause) {
        await opts.onPause(p, {
          evaluate: async (expression, frameIndex = 0) => {
            const r = await cdp.send('Debugger.evaluateOnCallFrame', {
              callFrameId: e.callFrames[frameIndex].callFrameId, expression, returnByValue: true,
            });
            return r.exceptionDetails ? { error: r.exceptionDetails.text } : r.result.value ?? preview(r.result);
          },
        });
      }
    } catch (err) {
      p.error = String(err);
    }
    await cdp.send('Debugger.resume').catch(() => {});
  });

  await cdp.send('Network.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Debugger.enable');
  await cdp.send('Debugger.setAsyncCallStackDepth', { maxDepth: 32 });
  if (opts.beforeLoad) await opts.beforeLoad({ page, cdp });
  if (url) await page.goto(url, { waitUntil: opts.waitUntil || 'load' });

  const api = {
    browser, context, page, cdp, scripts, network, console: consoleLog, pauses,
    // Pause when a fetch or XHR URL contains this text ('' = every request).
    breakOnFetch: (urlSubstring = '') => cdp.send('DOMDebugger.setXHRBreakpoint', { url: urlSubstring }),
    // Pause in the listener when a DOM event fires, e.g. 'click', 'keydown', 'hashchange'.
    breakOnEvent: (eventName) => cdp.send('DOMDebugger.setEventListenerBreakpoint', { eventName }),
    // Pause at a 0-based line/column in every script whose URL matches the regex.
    breakAt: (urlRegex, lineNumber, columnNumber = 0, condition = '') =>
      cdp.send('Debugger.setBreakpointByUrl', { urlRegex, lineNumber, columnNumber, condition }),
    // Pause at every occurrence of a piece of text in any loaded script (works for one-line minified files).
    breakOnText: async (text, { max = 20, condition = '' } = {}) => {
      const set = [];
      for (const [scriptId, s] of scripts) {
        const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId }).catch(() => ({ scriptSource: '' }));
        const lines = scriptSource.split('\n');
        for (let ln = 0; ln < lines.length && set.length < max; ln++) {
          for (let c = lines[ln].indexOf(text); c !== -1 && set.length < max; c = lines[ln].indexOf(text, c + 1)) {
            const r = await cdp.send('Debugger.setBreakpoint', { location: { scriptId, lineNumber: ln, columnNumber: c }, condition }).catch(() => null);
            if (r) set.push({ url: s.url, line: ln, col: c, id: r.breakpointId });
          }
        }
      }
      return set;
    },
    pauseOnExceptions: (state = 'uncaught') => cdp.send('Debugger.setPauseOnExceptions', { state }),
    removeBreakpoint: (breakpointId) => cdp.send('Debugger.removeBreakpoint', { breakpointId }),
    // Source of every loaded script, including blob: and eval'd code: [{ url, scriptId, length, source }].
    allScripts: async () => {
      const out = [];
      for (const [scriptId, s] of scripts) {
        const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId }).catch(() => ({ scriptSource: '' }));
        out.push({ url: s.url, scriptId, length: scriptSource.length, source: scriptSource });
      }
      return out;
    },
    // Evaluate in the page (not paused) and return the value.
    evaluate: (expression) => cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).then((r) => r.result.value ?? preview(r.result)),
    close: () => browser.close(),
  };
  return api;
}

function formatPause(p) {
  const lines = [`PAUSED: ${p.reason}${p.data ? ' ' + JSON.stringify(p.data).slice(0, 200) : ''}`];
  for (const f of p.frames) {
    lines.push(`  at ${f.fn} (${f.url}:${f.line}:${f.col})`);
    for (const sc of f.scopes || []) lines.push(`     [${sc.type}] ${JSON.stringify(sc.vars).slice(0, 600)}`);
  }
  for (const f of p.asyncFrames) lines.push(`  ${f.line < 0 ? f.fn : `at ${f.fn} (${f.url}:${f.line}:${f.col})`}`);
  return lines.join('\n');
}

module.exports = { open, formatPause };
