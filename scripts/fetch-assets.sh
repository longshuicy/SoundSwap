#!/usr/bin/env bash
# Downloads the third-party files the extension needs (not committed to git):
#   extension/model/model.json + *.bin   YAMNet, TensorFlow.js format (Apache 2.0, Google)
#   extension/model/yamnet_class_map.csv YAMNet class names (Apache 2.0)
#   extension/lib/tf.min.js              TensorFlow.js (Apache 2.0)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL_DIR="$ROOT/extension/model"
LIB_DIR="$ROOT/extension/lib"

TFJS_VERSION="4.22.0"
YAMNET_TARBALL="https://www.kaggle.com/api/v1/models/google/yamnet/tfJs/tfjs/1/download"
CLASS_MAP="https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv"
TFJS="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS_VERSION}/dist/tf.min.js"

mkdir -p "$MODEL_DIR" "$LIB_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "→ YAMNet TF.js model (Kaggle)"
curl -fsSL --show-error --retry 3 -o "$TMP/yamnet.tar.gz" "$YAMNET_TARBALL"
mkdir -p "$TMP/yamnet"
tar -xzf "$TMP/yamnet.tar.gz" -C "$TMP/yamnet"
MODEL_JSON="$(find "$TMP/yamnet" -name model.json | head -n1)"
if [[ -z "$MODEL_JSON" ]]; then
  echo "model.json not found in the downloaded archive" >&2
  exit 1
fi
find "$MODEL_DIR" -maxdepth 1 \( -name 'model.json' -o -name '*.bin' \) -delete
cp "$(dirname "$MODEL_JSON")"/model.json "$(dirname "$MODEL_JSON")"/*.bin "$MODEL_DIR/"
chmod 644 "$MODEL_DIR"/model.json "$MODEL_DIR"/*.bin

echo "→ YAMNet class map"
curl -fsSL --show-error --retry 3 -o "$MODEL_DIR/yamnet_class_map.csv" "$CLASS_MAP"

echo "→ TensorFlow.js $TFJS_VERSION"
curl -fsSL --show-error --retry 3 -o "$LIB_DIR/tf.min.js" "$TFJS"
node "$ROOT/scripts/patch-tfjs.js" "$LIB_DIR/tf.min.js"

ROWS=$(($(wc -l < "$MODEL_DIR/yamnet_class_map.csv") - 1))
echo
echo "Done. Model files:"
ls -lh "$MODEL_DIR" | sed 1d
echo "Class map rows: $ROWS (expected 521)"
du -sh "$ROOT/extension" | awk '{print "Extension size: "$1}'
