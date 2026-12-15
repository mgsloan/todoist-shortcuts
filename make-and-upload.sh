#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

./etc/make-zip.sh
./etc/upload-chrome.sh
./etc/upload-firefox.sh
