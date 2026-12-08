#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[aegis] Error: Node.js >= 20 is required." >&2
  exit 1
fi

echo "[aegis] Running offline installation from: $SCRIPT_DIR"
node "$SCRIPT_DIR/bin/aegis.mjs" install-global "$@"
echo "[aegis] Done. Make sure \$HOME/.local/bin is in your PATH, then run: aegis doctor"
