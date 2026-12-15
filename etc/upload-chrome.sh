#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

exec ./node_modules/grunt/bin/grunt webstore_upload
