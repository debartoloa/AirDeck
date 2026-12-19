#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-8080}"
URL="http://localhost:${PORT}/"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo ""
echo "=========================================="
echo "  AirDeck v0.4.1 - Server Locale (Unix)"
echo "=========================================="
echo ""
echo "Directory: ${ROOT_DIR}"
echo "URL:       ${URL}"
echo ""

if ! command -v python3 >/dev/null 2>&1 && ! command -v python >/dev/null 2>&1; then
  echo "[ERRORE] Python non trovato nel PATH. Installa Python 3 per avviare il server locale."
  exit 1
fi

PY_BIN="python3"
command -v python3 >/dev/null 2>&1 || PY_BIN="python"

read -r -p "Vuoi aprire AirDeck nel browser predefinito? (S/n) [S]: " OPEN_BROWSER
OPEN_BROWSER="${OPEN_BROWSER:-S}"

if [[ "${OPEN_BROWSER}" =~ ^[SsYy]$ ]]; then
  if command -v open >/dev/null 2>&1; then
    (sleep 1 && open "${URL}") >/dev/null 2>&1 &
  elif command -v xdg-open >/dev/null 2>&1; then
    (sleep 1 && xdg-open "${URL}") >/dev/null 2>&1 &
  else
    echo "Apri manualmente: ${URL}"
  fi
fi

echo "Avvio server HTTP locale su ${URL} (premi Ctrl+C per fermare)..."
cd "${ROOT_DIR}"
exec "${PY_BIN}" -m http.server "${PORT}"
