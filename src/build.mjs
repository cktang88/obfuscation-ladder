// Builds the levels into out/level-N. `node build.mjs` builds all of them; `node build.mjs 7` builds only the
// levels named and merges their secrets into the existing secrets.json.
// Every level gets its own random secrets (secrets.json); cracking one level gives nothing for another.
// Hidden values are split between the app code (passphrase, key sequence, XOR key, K1, K4) and mock API
// responses under api/ (secret messages, route token, K2, K3), which are XOR-encoded with the code's key.
import { build as viteBuild } from 'vite';
import JavaScriptObfuscator from 'javascript-obfuscator';
import { minify as minifyHtml } from 'html-minifier-terser';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(ROOT, 'out');

const WORDS = ['amber', 'falcon', 'quartz', 'harbor', 'violet', 'tundra', 'copper', 'meadow', 'cinder', 'lantern',
  'saffron', 'glacier', 'orchid', 'bramble', 'zephyr', 'obsidian', 'juniper', 'marble', 'thistle', 'cobalt'];
const pick = (arr) => arr[crypto.randomInt(arr.length)];
const hex = (n) => crypto.randomBytes(n).toString('hex');
const letters = (n) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz'[crypto.randomInt(26)]).join('');

function makeSecrets() {
  return {
    PASSPHRASE: `${pick(WORDS)}-${pick(WORDS)}-${crypto.randomInt(1000, 10000)}`,
    SECRET_A: `A-${hex(4)}`,
    SECRET_B: `B-${hex(4)}`,
    SECRET_C: `C-${hex(4)}`,
    KEY_SEQUENCE: letters(6),
    ROUTE: hex(4),
    K1: crypto.randomInt(101, 998),
    K2: crypto.randomInt(1000, 65536),
    K3: crypto.randomInt(5000, 100000),
    K4: crypto.randomInt(11, 98),
    NET_KEY: crypto.randomBytes(6).toString('base64url'),
  };
}

// The values that live in the app code. Everything else only reaches the page through api/*.json.
const CODE_KEYS = ['PASSPHRASE', 'KEY_SEQUENCE', 'NET_KEY', 'K1', 'K4'];

function enc(str, key) {
  const b = Buffer.from(str, 'latin1');
  for (let i = 0; i < b.length; i++) b[i] ^= key.charCodeAt(i % key.length) ^ ((i * 7) & 255);
  return b.toString('base64');
}

// Mock API: static JSON files the app fetches at runtime.
function writeApi(outDir, s) {
  const api = path.join(outDir, 'api');
  fs.mkdirSync(api, { recursive: true });
  const put = (name, obj) => fs.writeFileSync(path.join(api, name), JSON.stringify(obj));
  put('health.json', { ok: true, uptime: crypto.randomInt(1000, 900000) });
  put('config.json', { v: 2, region: 'eu-west-1', flags: enc(JSON.stringify({ route: s.ROUTE, k2: s.K2, k3: s.K3 }), s.NET_KEY) });
  put('unlock.json', { status: 'ok', payload: enc(s.SECRET_A, s.NET_KEY) });
  put('b.json', { status: 'ok', payload: enc(s.SECRET_B, s.NET_KEY) });
  put('route.json', { status: 'ok', payload: enc(s.SECRET_C, s.NET_KEY) });
}

// Heavy javascript-obfuscator settings, used for levels 2, 4 and 5.
const HEAVY = {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.4,
  disableConsoleOutput: true,
  identifierNamesGenerator: 'hexadecimal',
  numbersToExpressions: true,
  selfDefending: true,
  simplify: true,
  splitStrings: true,
  splitStringsChunkLength: 5,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayCallsTransformThreshold: 0.75,
  stringArrayEncoding: ['rc4'],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersChainedCalls: true,
  stringArrayWrappersParametersMaxCount: 4,
  stringArrayWrappersType: 'function',
  stringArrayThreshold: 1,
  transformObjectKeys: true,
  unicodeEscapeSequence: false,
};
const obfuscate = (code) =>
  JavaScriptObfuscator.obfuscate(code, { ...HEAVY, seed: crypto.randomInt(1, 2 ** 31) }).getObfuscatedCode();

// Level 7 secrets: a strong random passphrase plus the hashes the code checks against.
const PASS_ITER = 600000;
const HARDENED_KEYS = ['SALT', 'PASS_HASH', 'PASS_ITER', 'SEQ_HASH', 'ROUTE_HASH', 'NET_KEY', 'K1', 'K4'];
const sha256 = (str) => crypto.createHash('sha256').update(str).digest();

function makeHardenedSecrets() {
  const s = makeSecrets();
  const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const group = () => Array.from({ length: 4 }, () => alnum[crypto.randomInt(alnum.length)]).join('');
  s.PASSPHRASE = `${group()}-${group()}-${group()}`;
  s.SALT = hex(8);
  s.PASS_ITER = PASS_ITER;
  const bits = crypto.pbkdf2Sync(s.PASSPHRASE, 'P:' + s.SALT, PASS_ITER, 64, 'sha256');
  s.PASS_HASH = bits.subarray(0, 32).toString('hex');
  s.SEQ_HASH = sha256(`S:${s.SALT}:${s.KEY_SEQUENCE}`).toString('hex');
  s.ROUTE_HASH = sha256(`R:${s.SALT}:${s.ROUTE}`).toString('hex');
  return s;
}

function aesGcm(text, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}

// Level 7 mock API: secrets encrypted with keys only the right passphrase / sequence / route can derive.
function writeHardenedApi(outDir, s) {
  const api = path.join(outDir, 'api');
  fs.mkdirSync(api, { recursive: true });
  const put = (name, obj) => fs.writeFileSync(path.join(api, name), JSON.stringify(obj));
  const keyA = crypto.pbkdf2Sync(s.PASSPHRASE, 'P:' + s.SALT, s.PASS_ITER, 64, 'sha256').subarray(32);
  put('health.json', { ok: true, uptime: crypto.randomInt(1000, 900000) });
  put('config.json', { v: 2, region: 'eu-west-1', flags: enc(JSON.stringify({ k2: s.K2, k3: s.K3 }), s.NET_KEY) });
  put('unlock.json', { status: 'ok', payload: aesGcm(s.SECRET_A, keyA) });
  put('b.json', { status: 'ok', payload: aesGcm(s.SECRET_B, sha256(`KS:${s.SALT}:${s.KEY_SEQUENCE}`)) });
  put('route.json', { status: 'ok', payload: aesGcm(s.SECRET_C, sha256(`KR:${s.SALT}:${s.ROUTE}`)) });
}

function renderVanilla(s) {
  let html = fs.readFileSync(path.join(ROOT, 'vanilla/index.template.html'), 'utf8');
  const map = { __PASSPHRASE__: s.PASSPHRASE, __KEY_SEQ__: s.KEY_SEQUENCE, __NET_KEY__: s.NET_KEY, __K1__: s.K1, __K4__: s.K4 };
  for (const [k, v] of Object.entries(map)) html = html.replace(k, () => JSON.stringify(v));
  if (html.includes('__')) throw new Error('unfilled placeholder in vanilla template');
  return html;
}

async function buildReact(s, outDir, minify, { app = 'App.jsx', keys = CODE_KEYS } = {}) {
  const secretsJs = keys.map((k) => `export const ${k} = ${JSON.stringify(s[k])};`).join('\n') + '\n';
  fs.writeFileSync(path.join(ROOT, 'react/src/secrets.js'), secretsJs);
  fs.writeFileSync(path.join(ROOT, 'react/src/entry.js'), `export { default } from './${app}';\n`);
  await viteBuild({
    configFile: path.join(ROOT, 'react/vite.config.js'),
    logLevel: 'warn',
    build: { outDir, minify },
  });
  fs.rmSync(path.join(ROOT, 'react/src/secrets.js'));
  fs.rmSync(path.join(ROOT, 'react/src/entry.js'));
  const assets = path.join(outDir, 'assets');
  const jsFiles = fs.readdirSync(assets).filter((f) => f.endsWith('.js'));
  if (jsFiles.length !== 1) throw new Error(`expected one JS chunk, got ${jsFiles}`);
  return path.join(assets, jsFiles[0]);
}

const dir = (n) => path.join(OUT, `level-${n}`);

const LEVELS = {
  // Level 1: plain HTML with a readable inline script.
  1: async (s) => {
    fs.mkdirSync(dir(1), { recursive: true });
    fs.writeFileSync(path.join(dir(1), 'index.html'), renderVanilla(s));
    writeApi(dir(1), s);
  },
  // Level 2: same page, inline script run through javascript-obfuscator, HTML minified.
  2: async (s) => {
    const html = renderVanilla(s).replace(/<script>([\s\S]*?)<\/script>/, (_, js) => `<script>${obfuscate(js)}</script>`);
    const min = await minifyHtml(html, { collapseWhitespace: true, removeComments: true, minifyCSS: true, removeAttributeQuotes: true });
    fs.mkdirSync(dir(2), { recursive: true });
    fs.writeFileSync(path.join(dir(2), 'index.html'), min);
    writeApi(dir(2), s);
  },
  // Level 3: React app built with Vite, default minifier, no sourcemaps.
  3: async (s) => {
    await buildReact(s, dir(3), true);
    writeApi(dir(3), s);
  },
  // Level 4: React app built with Vite + terser, then the whole bundle through javascript-obfuscator.
  4: async (s) => {
    const js = await buildReact(s, dir(4), 'terser');
    fs.writeFileSync(js, obfuscate(fs.readFileSync(js, 'utf8')));
    writeApi(dir(4), s);
  },
  // Level 5: level 4's pipeline, then the bundle is AES-256-GCM encrypted with key = SHA-256(source commit hash).
  // An obfuscated loader holds the commit hash, fetches payload.bin, decrypts it with WebCrypto and runs it.
  5: async (s) => {
    const commit = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim();
    const tmp = path.join(ROOT, 'dist-l5');
    const jsPath = await buildReact(s, tmp, 'terser');
    const bundle = obfuscate(fs.readFileSync(jsPath, 'utf8'));
    const key = crypto.createHash('sha256').update(commit).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(bundle, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    fs.mkdirSync(dir(5), { recursive: true });
    fs.writeFileSync(path.join(dir(5), 'payload.bin'), Buffer.concat([iv, ct]));

    const loader = `
      (async function () {
        var COMMIT = ${JSON.stringify(commit)};
        var raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(COMMIT));
        var key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
        var buf = new Uint8Array(await (await fetch('./payload.bin')).arrayBuffer());
        var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
        var url = URL.createObjectURL(new Blob([plain], { type: 'text/javascript' }));
        var s = document.createElement('script');
        s.type = 'module';
        s.src = url;
        document.body.appendChild(s);
      })();`;
    const viteHtml = fs.readFileSync(path.join(tmp, 'index.html'), 'utf8');
    const html = viteHtml.replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script>${obfuscate(loader)}</script></body>`);
    fs.writeFileSync(path.join(dir(5), 'index.html'), await minifyHtml(html, { collapseWhitespace: true, removeComments: true, minifyCSS: true }));
    fs.rmSync(tmp, { recursive: true, force: true });
    writeApi(dir(5), s);
    s.COMMIT = commit;
  },
  // Level 6: level 4 with AfterPack's extreme preset in place of javascript-obfuscator.
  6: async (s) => {
    await buildReact(s, dir(6), 'terser');
    fs.rmSync(path.join(ROOT, '.afterpack'), { recursive: true, force: true });
    execSync(`npx afterpack ${dir(6)} --preset=extreme --telemetry.enabled=false --build.backup=false`, { cwd: ROOT, stdio: 'inherit' });
    fs.rmSync(path.join(ROOT, '.afterpack'), { recursive: true, force: true });
    writeApi(dir(6), s);
  },
  // Level 7: level 6 plus "comparison hardening". The passphrase, key sequence and route never ship: the code
  // holds only their hashes (PBKDF2 600k for the passphrase, one SHA-256 for the other two), and secrets A/B/C
  // are AES-256-GCM encrypted with keys derived from those values. Only the calculator stays recoverable.
  7: async (s) => {
    await buildReact(s, dir(7), 'terser', { app: 'AppHardened.jsx', keys: HARDENED_KEYS });
    fs.rmSync(path.join(ROOT, '.afterpack'), { recursive: true, force: true });
    execSync(`npx afterpack ${dir(7)} --preset=extreme --telemetry.enabled=false --build.backup=false`, { cwd: ROOT, stdio: 'inherit' });
    fs.rmSync(path.join(ROOT, '.afterpack'), { recursive: true, force: true });
    writeHardenedApi(dir(7), s);
  },
};

const wanted = process.argv.slice(2).map(Number);
const toBuild = wanted.length ? wanted : Object.keys(LEVELS).map(Number);
const secretsPath = path.join(ROOT, 'secrets.json');
const secrets = wanted.length && fs.existsSync(secretsPath) ? JSON.parse(fs.readFileSync(secretsPath, 'utf8')) : {};
if (!wanted.length) fs.rmSync(OUT, { recursive: true, force: true });
for (const n of toBuild) {
  if (!LEVELS[n]) throw new Error(`no level ${n}`);
  fs.rmSync(dir(n), { recursive: true, force: true });
  secrets[n] = n === 7 ? makeHardenedSecrets() : makeSecrets();
  await LEVELS[n](secrets[n]);
}

fs.writeFileSync(secretsPath, JSON.stringify(secrets, null, 2));
for (const n of toBuild) {
  const files = fs.readdirSync(dir(n), { recursive: true }).filter((f) => fs.statSync(path.join(dir(n), f)).isFile());
  const size = files.reduce((a, f) => a + fs.statSync(path.join(dir(n), f)).size, 0);
  console.log(`level-${n}: ${files.join(', ')} (${(size / 1024).toFixed(1)} KB)`);
}
