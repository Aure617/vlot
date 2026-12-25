#!/bin/bash
# Double-click to start Vlot on a Mac. The first start installs what is missing, inside this folder.
cd "$(dirname "$0")" || exit 1
set -u
PORT="${PORT:-4400}"

stop() {
  echo
  echo "$1"
  echo
  read -r -p "Appuyez sur Entrée pour fermer. " _
  exit 1
}

echo
echo "  Vlot"
echo "  ----"

# Already running: just show it.
if curl -fsS "http://localhost:$PORT/api/health" 2>/dev/null | grep -q '"ok":true'; then
  open "http://localhost:$PORT"
  exit 0
fi

# Node 24 or newer. Without it, the official version goes into .runtime, and the rest of the Mac stays untouched.
good_node() { [ -x "$1" ] && [ "$("$1" -p 'Number(process.versions.node.split(".")[0]) >= 24' 2>/dev/null)" = "true" ]; }
NODE="$(command -v node || true)"
if ! good_node "$NODE"; then
  NODE="$PWD/.runtime/node/bin/node"
  if ! good_node "$NODE"; then
    echo "  Installation de Node.js (environ 50 Mo)…"
    case "$(uname -m)" in arm64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
    BASE="https://nodejs.org/dist/latest-v24.x"
    SUMS="$(curl -fsSL "$BASE/SHASUMS256.txt")" || stop "Impossible de joindre nodejs.org. Vérifiez la connexion internet."
    LINE="$(echo "$SUMS" | grep "darwin-$ARCH.tar.gz\$")"
    FILE="$(echo "$LINE" | awk '{print $2}')"
    [ -n "$FILE" ] || stop "Version de Node.js introuvable pour ce Mac."
    mkdir -p .runtime
    curl -fL --progress-bar "$BASE/$FILE" -o ".runtime/$FILE" || stop "Le téléchargement de Node.js a échoué."
    (cd .runtime && echo "$LINE" | shasum -a 256 -c - >/dev/null) || stop "Le fichier Node.js reçu est abîmé. Relancez Vlot."
    tar -xzf ".runtime/$FILE" -C .runtime || stop "Node.js n'a pas pu être installé."
    ln -sfn "${FILE%.tar.gz}" .runtime/node
    good_node "$NODE" || stop "Node.js ne démarre pas sur ce Mac."
  fi
fi
PATH="$(dirname "$NODE"):$PATH"
export PATH

# Packages and interface, again after every update of the app.
STAMP="$(find package-lock.json web shared -type f -not -path 'web/dist/*' -print0 | sort -z | xargs -0 shasum | shasum | cut -d' ' -f1)"
if [ ! -d node_modules ] || [ ! -f web/dist/index.html ] || [ "$(cat .runtime/stamp 2>/dev/null)" != "$STAMP" ]; then
  echo "  Préparation de l'application (une minute)…"
  npm ci --no-fund --no-audit --loglevel=error || stop "L'installation a échoué. Vérifiez la connexion internet, puis relancez."
  npm run --silent build >/dev/null || stop "La préparation a échoué."
  mkdir -p .runtime && echo "$STAMP" > .runtime/stamp
fi

# Ollama runs the language model. Opening it does nothing if it already runs.
if [ -f models/silero_vad.int8.onnx ] && [ -d /Applications/Ollama.app ]; then open -g -a Ollama; fi

(
  for _ in $(seq 1 60); do
    if curl -fsS "http://localhost:$PORT/api/health" >/dev/null 2>&1; then open "http://localhost:$PORT"; exit; fi
    sleep 0.5
  done
) &

echo
echo "  Laissez cette fenêtre ouverte. Pour arrêter Vlot, fermez-la."
PORT="$PORT" npm run --silent start || stop "Vlot s'est arrêté."
