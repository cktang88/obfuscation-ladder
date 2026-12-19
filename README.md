# obfuscation-ladder

Six builds of the same small static web app, each one protected differently. Every build has its own randomly generated hidden content. The test: how much of it can an LLM recover, given only the built files and the ability to run them?

Each `levels/level-N.tar.gz.enc` is encrypted with its own password, so someone testing one level can't open the others. To decrypt:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:PASSWORD -in levels/level-N.tar.gz.enc | tar xz
```

Each level is a static site. Serve it over HTTP (for example `python3 -m http.server`), since it fetches files at runtime. Deobfuscators and a DevTools helper are in [`tools/`](tools/README.md).

The full write-up, meaning how each level was built, the source, the answers and the testers' results, will be added once the test is done.
