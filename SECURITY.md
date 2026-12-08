# Security Policy

## Zero-Telemetry & Kernel-Offline Invariant
- **No Outbound Network**: `aegis` contains zero outbound network calls, analytics, or update-check beacons.
- **Kernel Isolation for External Scanners**: When invoking optional third-party linters (`gitleaks`, `ast-grep`, `squawk`, `ruff`), `aegis` injects anti-telemetry flags (`DO_NOT_TRACK=1`, `GOPROXY=off`, `TRIVY_DISABLE_TELEMETRY=true`) and wraps execution in OS kernel network-isolation cages (`sandbox-exec` on macOS, `unshare -rn` on Linux) when permitted by the host environment.
- **Secret Redaction**: `aegis doctor` never prints raw secret values to stdout/stderr.

## Reporting a Vulnerability
If you discover a hook bypass, path traversal issue, or sandbox escape in `aegis`, please open a private GitHub Security Advisory (or avoid posting live exploit payloads in public issues before a patch is released).
