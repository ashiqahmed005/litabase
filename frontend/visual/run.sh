#!/bin/sh
set -eu
mkdir -p test-results playwright-report
docker run --rm --init --platform linux/amd64 --network none --shm-size=1g \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -w /work \
  -v "$PWD/node_modules:/work/node_modules:ro" \
  -v "$PWD/package.json:/work/package.json:ro" \
  -v "$PWD/dist:/work/dist:ro" \
  -v "$PWD/visual:/work/visual" \
  -v "$PWD/test-results:/work/test-results" \
  -v "$PWD/playwright-report:/work/playwright-report" \
  mcr.microsoft.com/playwright:v1.58.2-noble \
  node node_modules/@playwright/test/cli.js test --config visual/playwright.config.js "$@"
