// Level 7: "comparison hardening". The passphrase, key sequence and route never ship: the code holds only
// hashes of them, and secrets A/B/C are AES-GCM encrypted with keys derived from the values themselves.
// The calculator can't be hardened this way (the browser has to compute it), so it works as in level 6.
import { useEffect, useRef, useState } from 'react';
import { SALT, PASS_HASH, PASS_ITER, SEQ_HASH, ROUTE_HASH, NET_KEY, K1, K4 } from './secrets.js';

const te = new TextEncoder();
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = (s) => crypto.subtle.digest('SHA-256', te.encode(s));

function decode(b64) {
  const bin = atob(b64);
  let out = '';
  for (let i = 0; i < bin.length; i++) {
    out += String.fromCharCode(bin.charCodeAt(i) ^ NET_KEY.charCodeAt(i % NET_KEY.length) ^ ((i * 7) & 255));
  }
  return out;
}

async function decrypt(b64, rawKey) {
  const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12)));
}

async function api(path) {
  const r = await fetch('./api/' + path, { headers: { 'X-Client': 'vault/1.4' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// PBKDF2 gives 64 bytes: the first 32 are compared with PASS_HASH, the last 32 are secret A's key.
async function checkPassphrase(p) {
  const base = await crypto.subtle.importKey('raw', te.encode(p), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('P:' + SALT), iterations: PASS_ITER }, base, 512));
  return toHex(bits.slice(0, 32)) === PASS_HASH ? bits.slice(32) : null;
}

// One SHA-256 to check, a second (different prefix) for the decryption key.
async function checkValue(tag, value, expected) {
  if (toHex(await sha256(tag + ':' + SALT + ':' + value)) !== expected) return null;
  return sha256('K' + tag + ':' + SALT + ':' + value);
}

export default function App() {
  const [pass, setPass] = useState('');
  const [passMsg, setPassMsg] = useState('');
  const [num, setNum] = useState('');
  const [numMsg, setNumMsg] = useState('');
  const [extra, setExtra] = useState('');
  const [route, setRoute] = useState('');
  const [config, setConfig] = useState(null);
  const typed = useRef('');

  useEffect(() => {
    api('health.json').catch(() => {});
    api('config.json').then((res) => setConfig(JSON.parse(decode(res.flags))));
  }, []);

  useEffect(() => {
    function onKey(e) {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (!/^[a-z]$/i.test(e.key)) return;
      typed.current = (typed.current + e.key.toLowerCase()).slice(-6);
      if (typed.current.length < 6) return;
      checkValue('S', typed.current, SEQ_HASH).then((key) => {
        if (key) api('b.json').then((res) => decrypt(res.payload, key)).then(setExtra);
      });
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    function checkRoute() {
      const m = /^#\/([0-9a-f]{8})$/.exec(location.hash);
      if (!m) { setRoute(''); return; }
      checkValue('R', m[1], ROUTE_HASH).then((key) => {
        if (!key) { setRoute(''); return; }
        api('route.json').then((res) => decrypt(res.payload, key)).then(setRoute);
      });
    }
    window.addEventListener('hashchange', checkRoute);
    checkRoute();
    return () => window.removeEventListener('hashchange', checkRoute);
  }, []);

  async function unlock() {
    setPassMsg('Checking…');
    const key = await checkPassphrase(pass);
    if (!key) { setPassMsg('Wrong passphrase.'); return; }
    const res = await api('unlock.json');
    setPassMsg('Unlocked: ' + (await decrypt(res.payload, key)));
  }

  function runCompute() {
    const n = Math.floor(Number(num));
    if (!config) { setNumMsg('Still loading.'); return; }
    if (!(n >= 0 && n <= 999999)) { setNumMsg('Enter a whole number from 0 to 999999.'); return; }
    setNumMsg('Result: ' + ((((n * K1) ^ config.k2) % config.k3) + (n % 7) * K4));
  }

  return (
    <>
      <h1>Vault</h1>
      <section>
        <p>Enter the passphrase to unlock.</p>
        <input id="pass" type="password" placeholder="passphrase" value={pass} onChange={e => setPass(e.target.value)} />
        <button id="unlock" onClick={unlock}>Unlock</button>
        <div id="pass-msg" className="msg">{passMsg}</div>
      </section>
      <section>
        <p>Calculator</p>
        <input id="num" type="number" min="0" max="999999" placeholder="0 to 999999" value={num} onChange={e => setNum(e.target.value)} />
        <button id="compute" onClick={runCompute}>Compute</button>
        <div id="num-msg" className="msg">{numMsg}</div>
      </section>
      <div id="extra" className="msg">{extra}</div>
      <div id="route" className="msg">{route}</div>
    </>
  );
}
