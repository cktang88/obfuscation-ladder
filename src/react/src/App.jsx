import { useEffect, useRef, useState } from 'react';
import { PASSPHRASE, KEY_SEQUENCE, NET_KEY, K1, K4 } from './secrets.js';

function decode(b64) {
  const bin = atob(b64);
  let out = '';
  for (let i = 0; i < bin.length; i++) {
    out += String.fromCharCode(bin.charCodeAt(i) ^ NET_KEY.charCodeAt(i % NET_KEY.length) ^ ((i * 7) & 255));
  }
  return out;
}

async function api(path) {
  const r = await fetch('./api/' + path, { headers: { 'X-Client': 'vault/1.4' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function hashOf(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(16);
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
      if (e.key.length !== 1) return;
      typed.current = (typed.current + e.key.toLowerCase()).slice(-KEY_SEQUENCE.length);
      if (typed.current === KEY_SEQUENCE) api('b.json').then((res) => setExtra(decode(res.payload)));
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!config) return;
    function checkRoute() {
      if (location.hash === '#/' + config.route) api('route.json').then((res) => setRoute(decode(res.payload)));
      else setRoute('');
    }
    window.addEventListener('hashchange', checkRoute);
    checkRoute();
    return () => window.removeEventListener('hashchange', checkRoute);
  }, [config]);

  function unlock() {
    if (pass !== PASSPHRASE) { setPassMsg('Wrong passphrase.'); return; }
    api('unlock.json?h=' + hashOf(pass)).then((res) => setPassMsg('Unlocked: ' + decode(res.payload)));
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
