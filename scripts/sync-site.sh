#!/bin/sh
# Copy the Python engine and vendored libraries into site/ (run after changing apps/api/pulse).
set -e
cd "$(dirname "$0")/.."
for f in __init__ ingest metrics insights web; do cp apps/api/pulse/$f.py site/py/pulse/; done
cp node_modules/@zip.js/zip.js/dist/zip.min.js node_modules/chart.js/dist/chart.umd.min.js site/vendor/
echo "site synced"
