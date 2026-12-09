# Contributing to Aegis

Thank you for contributing to **Aegis**!

## Core Principles
1. **Zero External Runtime Dependencies**: `aegis` core (`bin/`, `core/`, `index.mjs`) must strictly use built-in Node.js (`>= 20`) APIs only—never add third-party `npm` runtime dependencies.
2. **Zero Outbound Network & Telemetry**: `aegis` must never phone home, collect analytics, or fetch remote code/configs at runtime.
3. **Cross-Platform Parity**: All path handling, hook resolution, and file operations must work across `macOS`, `Linux`, and `Windows` (`\n` LF line endings enforced via `.gitattributes`).
4. **No Personal Paths or Secrets**: Generated repo configs (`aegis init`) and committed test fixtures must never embed absolute local machine paths or real credentials.

## Local Development & Testing
```bash
npm test
node ./bin/aegis.mjs check --all --no-external
npm pack --dry-run
```

All PRs must pass the GitHub Actions matrix across Ubuntu, macOS, and Windows on Node.js 20 and 22.
