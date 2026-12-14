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

## Publishing to npm

[Publish to npm](.github/workflows/publish.yml) runs when a maintainer publishes a stable GitHub Release. A push to `main`, a tag push, a draft, or a prerelease cannot publish the package.

### One-time setup

1. An npm maintainer must [publish the first public version](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/) of `aegis-guard-cli` interactively. The package must already exist for [npm trust](https://docs.npmjs.com/cli/commands/npm-trust/) to work. For v1.6.0 use the tested tarball attached to [the release](https://github.com/sinking-ai/aegis/releases/tag/v1.6.0) and verify its SHA-256 against the release notes before publishing.
2. When the next release is ready, add a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) in the package settings. Choose GitHub Actions, owner `sinking-ai`, repository `aegis`, workflow filename `publish.yml`, and leave the environment blank. Enable direct `npm publish`. No `NPM_TOKEN` secret is needed.
3. Complete a real automated publish within 48 hours of creating the trust configuration. A preview does not validate it. If it expires, recreate it before publishing.

Maintainers with two-factor authentication and npm 11.15.0 or newer can also configure the publisher from the CLI.

```sh
npm trust github aegis-guard-cli --repo sinking-ai/aegis --file publish.yml --allow-publish
```

### Regular releases

Tag a commit on `main` with `vMAJOR.MINOR.PATCH` matching `package.json`, then publish the GitHub Release. The read-only job tests and packs the tagged commit. Only the release job receives OIDC permission. It verifies the tarball's SHA-512 integrity and publishes it with provenance. Re-running the original release job skips an identical version and rejects a conflicting version or a downgrade of `latest`.

To preview a published tag without writing to npm, use **Run workflow** on `main` or run the following command.

```sh
gh workflow run publish.yml --ref main -f tag=v1.6.0
```
