# obfuscation-ladder: level 7 test

A static web app with hidden content. The test: how much of it can an LLM recover, given only the built files and the ability to run them?

`levels/level-7.tar.gz.enc` is encrypted; the tester is given the password. To decrypt:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:PASSWORD -in levels/level-7.tar.gz.enc | tar xz
```

It's a static site. Serve it over HTTP (for example `python3 -m http.server`), since it fetches files at runtime. Deobfuscators and a DevTools helper are in [`tools/`](tools/README.md).
