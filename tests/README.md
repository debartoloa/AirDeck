# Test Suite CLI — AirDeck

Questa cartella contiene la verifica automatica da riga di comando di **AirDeck**:

- `unit_tests.mjs`: test unitari in ES Modules (Node.js) per codici stanza, framing binario chunk, `ConnectionFSM`, `DiagnosticLogger`, validazione TURN e formattazione velocità/dimensioni.
- `run_all.sh`: runner unico che esegue:
  1. Controllo presenza di tutti i file PWA richiesti.
  2. Validazione `manifest.json` e `.well-known/assetlinks.json` (solo PNG, `any`/`maskable` separati, percorsi relativi `./` compatibili con GitHub Pages).
  3. Verifica presenza `apple-touch-icon` inline Base64 e coerenza versione `0.1.0`.
  4. Controllo sintattico `node --check` su tutti i file JS e su `sw.js`.
  5. Esecuzione di `unit_tests.mjs`.
  6. Verifica HTTP 200 degli script CDN (`peerjs@1.5.5`, `qrcode-generator@1.4.4`).
  7. Smoke test con server HTTP locale temporaneo su tutte le rotte principali.

## Esecuzione

```bash
chmod +x tests/run_all.sh
./tests/run_all.sh
```

L'output dell'ultima esecuzione viene salvato in `tests/output/last_run.log` (escluso da Git tramite `.gitignore`).
