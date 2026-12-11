#!/usr/bin/env bash
# Zips the extension (with third-party notices) into dist/ for sharing or store upload.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[[ -f extension/model/model.json && -f extension/lib/tf.min.js ]] || {
  echo "Assets missing: run scripts/fetch-assets.sh first" >&2
  exit 1
}
VERSION="$(node -p 'require("./extension/manifest.json").version')"
mkdir -p dist
OUT="dist/soundswap-$VERSION.zip"
rm -f "$OUT"
cp LICENSE THIRD_PARTY_NOTICES.md extension/
curl -fsSL -o extension/LICENSE-APACHE-2.0.txt https://www.apache.org/licenses/LICENSE-2.0.txt
(cd extension && zip -qr "../$OUT" . -x '*.DS_Store' -x 'model/.gitkeep')
rm -f extension/LICENSE extension/THIRD_PARTY_NOTICES.md extension/LICENSE-APACHE-2.0.txt
echo "Wrote $OUT"
