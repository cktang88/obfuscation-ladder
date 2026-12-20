# warden-protocol

A defensive answer to the obfuscation-ladder: instead of obfuscating a shipped secret (which every ladder
level showed is recoverable), **don't ship it**. A verifiable OPRF plus a rate-limited gate server make
secret extraction require an online, throttled, oblivious round per guess — so the eval-oracle attack that
beat AfterPack gains nothing, and there is no offline oracle to brute-force.

See **PROTOCOL.md** for the threat model, the protocol, and an honest statement of what it does and does
not guarantee (notably: it needs a server; a static host cannot protect a low-entropy secret).

```bash
npm install && node seal.mjs && node demo.mjs
```
