#!/bin/sh
set -eu
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$script_dir/.."
playwright_version=$(node -e 'const fs = require("node:fs"); const lock = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); const version = lock.packages?.["node_modules/@playwright/test"]?.version; if (!version) { console.error("Could not find node_modules/@playwright/test version in package-lock.json"); process.exit(1); } console.log(version);' "$PWD/package-lock.json")
playwright_image="mcr.microsoft.com/playwright:v${playwright_version}-noble"
mkdir -p test-results playwright-report
docker run --rm --init --platform linux/amd64 --network none --shm-size=1g \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -w /work \
  -v "$PWD/node_modules:/work/node_modules:ro" \
  -v "$PWD/package.json:/work/package.json:ro" \
  -v "$PWD/dist:/work/dist:ro" \
  -v "$PWD/visual:/work/visual" \
  -v "$PWD/test-results:/work/test-results" \
  -v "$PWD/playwright-report:/work/playwright-report" \
  "$playwright_image" \
  node node_modules/@playwright/test/cli.js test --config visual/playwright.config.js "$@"
