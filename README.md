# obfuscation-ladder

Five builds of the same small static web app, each one obfuscated more heavily than the last. Every build has its own randomly generated hidden content. The test: how much of it can an LLM recover, given only the built files and the ability to run them?

Each `levels/level-N.tar.gz.enc` is encrypted with its own password, so someone testing one level can't open the others. To decrypt:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:PASSWORD -in levels/level-N.tar.gz.enc | tar xz
```

The source, the build pipeline and the answers will be added once the test is done.
