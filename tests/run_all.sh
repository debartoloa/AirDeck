#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/tests/output"
mkdir -p "${OUT_DIR}"
LOG_FILE="${OUT_DIR}/last_run.log"

exec > >(tee "${LOG_FILE}") 2>&1

echo "=========================================="
echo "  AirDeck CLI Test Suite (v0.10.0)"
echo "  $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "=========================================="

FAILURES=0

pass() { echo "[PASS] $1"; }
fail() { echo "[FAIL] $1"; FAILURES=$((FAILURES + 1)); }

# 1. Required files check
REQUIRED_FILES=(
  "index.html"
  "manifest.json"
  "sw.js"
  ".nojekyll"
  ".well-known/assetlinks.json"
  "css/style.css"
  "js/config.js"
  "js/storage.js"
  "js/fsm.js"
  "js/wakeLock.js"
  "js/offlinePeer.js"
  "js/connection.js"
  "js/transfer.js"
  "js/screen.js"
  "js/ui.js"
  "js/app.js"
  "assets/icons/icon.svg"
  "assets/icons/icon-192.png"
  "assets/icons/icon-512.png"
  "assets/icons/apple-touch-icon.png"
  "assets/img/screenshot-narrow.png"
  "assets/img/screenshot-wide.png"
  "README.md"
  "CHANGELOG.md"
  "THIRD_PARTY_LICENSES.md"
  "docs/ARCHITECTURE.md"
  "start.bat"
  "start.sh"
)

for f in "${REQUIRED_FILES[@]}"; do
  if [[ -f "${ROOT_DIR}/${f}" ]]; then
    pass "File exists: ${f}"
  else
    fail "Missing required file: ${f}"
  fi
done

# 2. Manifest & JSON validation (no SVG in manifest, separate any/maskable, relative paths)
NODE_ROOT="${ROOT_DIR}"
if command -v cygpath >/dev/null 2>&1; then
  NODE_ROOT="$(cygpath -m "${ROOT_DIR}")"
fi
if node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync('${NODE_ROOT}/manifest.json', 'utf8'));
  const a = JSON.parse(fs.readFileSync('${NODE_ROOT}/.well-known/assetlinks.json', 'utf8'));
  if (!Array.isArray(a)) throw new Error('assetlinks.json must be an array');
  if (m.id !== '/AirDeck/' || m.start_url !== '/AirDeck/' || m.scope !== '/AirDeck/') throw new Error('manifest id/start_url/scope must be isolated to /AirDeck/ for GitHub Pages');
  if (!Array.isArray(m.icons) || m.icons.length < 4) throw new Error('Expected separate any/maskable PNG icons');
  for (const icon of m.icons) {
    if (icon.type !== 'image/png' || icon.src.endsWith('.svg')) throw new Error('SVG forbidden in manifest.json');
    if (icon.purpose === 'any maskable') throw new Error('Use separate any and maskable icon entries');
  }
  if (!Array.isArray(m.screenshots) || m.screenshots.length < 2) throw new Error('Expected narrow and wide screenshots');
"; then
  pass "manifest.json and assetlinks.json valid"
else
  fail "manifest.json or assetlinks.json validation failed"
fi

# 3. Inline Base64 apple-touch-icon + version alignment check
if grep -q 'rel="apple-touch-icon" sizes="180x180" href="data:image/png;base64,' "${ROOT_DIR}/index.html"; then
  pass "Inline Base64 apple-touch-icon present in index.html"
else
  fail "Missing inline Base64 apple-touch-icon in index.html"
fi

if grep -q 'name="mobile-web-app-capable" content="yes"' "${ROOT_DIR}/index.html" \
  && grep -q 'name="apple-mobile-web-app-capable" content="yes"' "${ROOT_DIR}/index.html"; then
  pass "mobile-web-app-capable and apple-mobile-web-app-capable present in index.html"
else
  fail "Missing web-app-capable meta tags in index.html"
fi

if grep -q "console.warn('SW registration failed:'" "${ROOT_DIR}/js/app.js"; then
  pass "Service Worker registration logs failures explicitly"
else
  fail "Missing console.warn('SW registration failed:') in js/app.js"
fi

if grep -q "APP_VERSION = '0.10.0'" "${ROOT_DIR}/js/config.js" \
  && grep -q "CACHE_NAME = 'airdeck-v0.10.0'" "${ROOT_DIR}/sw.js" \
  && grep -q "v0.10.0" "${ROOT_DIR}/index.html" \
  && grep -q "0.10.0" "${ROOT_DIR}/CHANGELOG.md" \
  && grep -q "0.10.0" "${ROOT_DIR}/README.md"; then
  pass "Version 0.10.0 aligned across project files"
else
  fail "Version alignment mismatch across project files"
fi

# 4. JavaScript syntax check (node --check)
for js in "${ROOT_DIR}"/js/*.js "${ROOT_DIR}/sw.js"; do
  if node --check "${js}"; then
    pass "Syntax OK: $(basename "${js}")"
  else
    fail "Syntax error: $(basename "${js}")"
  fi
done

# 5. Pure unit tests
if node "${ROOT_DIR}/tests/unit_tests.mjs"; then
  pass "Unit tests passed"
else
  fail "Unit tests failed"
fi

# 6. CDN reachability check
for url in \
  "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js" \
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"; do
  CODE="$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "${url}" || echo "000")"
  if [[ "${CODE}" == "200" ]]; then
    pass "CDN reachable (HTTP 200): ${url}"
  else
    fail "CDN check failed (HTTP ${CODE}): ${url}"
  fi
done

# 7. Local HTTP server smoke test
PY_BIN=""
if command -v python >/dev/null 2>&1 && python -c "import sys" >/dev/null 2>&1; then
  PY_BIN="python"
elif command -v python3 >/dev/null 2>&1 && python3 -c "import sys" >/dev/null 2>&1; then
  PY_BIN="python3"
fi

if [[ -z "${PY_BIN}" ]]; then
  fail "Python 3 not available for local HTTP smoke test"
else
  SERVE_DIR="${ROOT_DIR}"
  if command -v cygpath >/dev/null 2>&1; then
    SERVE_DIR="$(cygpath -w "${ROOT_DIR}")"
  fi
  PORT=18089
  "${PY_BIN}" -m http.server "${PORT}" --bind 127.0.0.1 --directory "${SERVE_DIR}" >/dev/null 2>&1 &
  SERVER_PID=$!
  trap 'kill "${SERVER_PID}" >/dev/null 2>&1 || true' EXIT

  # Wait briefly for server socket to bind
  for _ in 1 2 3 4 5; do
    if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:${PORT}/index.html"; then
      break
    fi
    sleep 0.5
  done

  for route in "index.html" "manifest.json" "sw.js" ".well-known/assetlinks.json" "assets/icons/icon-192.png" "css/style.css"; do
    CODE="$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:${PORT}/${route}" || echo "000")"
    if [[ "${CODE}" == "200" ]]; then
      pass "Local HTTP 200: /${route}"
    else
      fail "Local HTTP failed (${CODE}): /${route}"
    fi
  done
fi

echo "=========================================="
if [[ "${FAILURES}" -eq 0 ]]; then
  echo "RESULT: ALL CHECKS PASSED"
  exit 0
else
  echo "RESULT: ${FAILURES} CHECK(S) FAILED"
  exit 1
fi
