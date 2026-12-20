// A real 2HashDH Oblivious PRF over ristretto255, with a DLEQ proof (verifiable OPRF / VOPRF).
//
// Roles:
//   - The SERVER holds a secret scalar k. It publishes a commitment  pk = k*G  (G = base point).
//   - The CLIENT has a low-entropy input `pw`. It wants  f_k(pw) = k * H2C(pw)  without the server
//     ever seeing pw, and without the client ever seeing k.
//
// Why this matters for the ladder: computing f_k(pw) for ANY guess of pw REQUIRES k. k lives only on
// the server. So there is no offline oracle: an attacker who has every shipped file still cannot test
// a single guess without making one online, rate-limited request to the server. That is the structural
// property every ladder level lacked.
import { RistrettoPoint } from '@noble/curves/ed25519';
import { sha512 } from '@noble/hashes/sha512';
import { sha256 } from '@noble/hashes/sha256';
import { randomBytes } from '@noble/hashes/utils';

const L = RistrettoPoint.Fn ? RistrettoPoint.Fn.ORDER : 2n ** 252n + 27742317777372353535851937790883648493n; // group order
const G = RistrettoPoint.BASE;
const enc = new TextEncoder();

function mod(a, m = L) { return ((a % m) + m) % m; }
function bytesToScalar(b) { // reduce 64 bytes mod L (uniform enough)
  let x = 0n; for (const byte of b) x = (x << 8n) | BigInt(byte);
  return mod(x);
}
export function randomScalar() { return mod(bytesToScalar(randomBytes(64))); }
function invScalar(a) { // Fermat inverse mod prime order L
  let result = 1n, base = mod(a), e = L - 2n;
  while (e > 0n) { if (e & 1n) result = mod(result * base); base = mod(base * base); e >>= 1n; }
  return result;
}
// Hash an input to a group element (ristretto255 hash-to-group from a 64-byte uniform string).
export function hashToGroup(input) {
  return RistrettoPoint.hashToCurve(sha512(enc.encode('warden-oprf\x00' + input)));
}
const b64 = (u8) => Buffer.from(u8).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
export const pointToB64 = (P) => b64(P.toRawBytes());
export const pointFromB64 = (s) => RistrettoPoint.fromHex(unb64(s));
export const scalarToHex = (k) => k.toString(16).padStart(64, '0');
export const scalarFromHex = (h) => mod(BigInt('0x' + h));

// ---- SERVER key ----
export function serverKeygen() {
  const k = randomScalar();
  return { k, pk: pointToB64(G.multiply(k)) };
}

// ---- CLIENT: blind ----
export function blind(pw) {
  const r = randomScalar();
  const P = hashToGroup(pw);          // H2C(pw)
  const B = P.multiply(r);            // r * H2C(pw)  — hides pw (r is random)
  return { r, blinded: pointToB64(B) };
}

// ---- SERVER: evaluate (+ DLEQ proof that it used the committed k) ----
export function evaluate(k, blindedB64) {
  const B = pointFromB64(blindedB64);
  const E = B.multiply(k);            // k * B
  // DLEQ: prove log_G(pk) == log_B(E) == k, without revealing k (Chaum–Pedersen, Fiat–Shamir).
  const t = randomScalar();
  const A1 = G.multiply(t), A2 = B.multiply(t);
  const c = challenge(G, pointFromB64(/*pk placeholder*/ pointToB64(G.multiply(k))), B, E, A1, A2);
  const s = mod(t + c * k);
  return { evaluated: pointToB64(E), proof: { c: scalarToHex(c), s: scalarToHex(s) } };
}
function challenge(G_, pk, B, E, A1, A2) {
  const h = sha512(new Uint8Array([
    ...G_.toRawBytes(), ...pk.toRawBytes(), ...B.toRawBytes(),
    ...E.toRawBytes(), ...A1.toRawBytes(), ...A2.toRawBytes(),
  ]));
  return bytesToScalar(h);
}

// ---- CLIENT: verify proof + unblind + finalize ----
export function verifyAndFinalize(pw, r, pkB64, evaluatedB64, proof) {
  const pk = pointFromB64(pkB64), E = pointFromB64(evaluatedB64), B = hashToGroup(pw).multiply(r);
  const c = scalarFromHex(proof.c), s = scalarFromHex(proof.s);
  // Recompute A1 = s*G - c*pk, A2 = s*B - c*E; check the challenge matches.
  const A1 = G.multiply(s).add(pk.multiply(mod(-c)));
  const A2 = B.multiply(s).add(E.multiply(mod(-c)));
  if (scalarToHex(challenge(G, pk, B, E, A1, A2)) !== proof.c) throw new Error('DLEQ proof failed — server used a different key');
  const N = E.multiply(invScalar(r));   // (1/r) * (k*r*H2C(pw)) = k*H2C(pw)
  // Finalize: rwd = H( pw , N ). This is the hardened secret; identical only for the same pw AND same k.
  return sha256(new Uint8Array([...enc.encode(pw + '\x00'), ...N.toRawBytes()]));
}
