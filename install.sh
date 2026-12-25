#!/bin/bash
# Installs Vlot on a Mac, or updates it. Lessons, keys and speech models stay where they are.
#   curl -fsSL https://raw.githubusercontent.com/Aure617/vlot/main/install.sh | bash
set -u

# Everything sits in a function, so a download cut in half never runs.
main() {
  local dir="${VLOT_DIR:-$HOME/Vlot}"
  local source="${VLOT_SOURCE:-https://github.com/Aure617/vlot/archive/refs/heads/main.tar.gz}"
  local port="${PORT:-4400}"
  stop() { echo; echo "  $1"; echo; exit 1; }

  echo
  [ "$(uname)" = "Darwin" ] || stop "Vlot s'installe ainsi sur un Mac seulement."
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ] && ! grep -q '"name": "vlot"' "$dir/package.json" 2>/dev/null; then
    stop "Le dossier $dir existe déjà et contient autre chose. Déplacez-le, puis recommencez."
  fi
  if curl -fsS "http://localhost:$port/api/health" 2>/dev/null | grep -q '"ok":true'; then
    stop "Vlot est ouvert. Fermez sa fenêtre Terminal, puis recommencez."
  fi

  temp="$(mktemp -d)" || stop "Impossible de créer un dossier temporaire."
  trap 'rm -rf "$temp"' EXIT
  echo "  Téléchargement de Vlot…"
  curl -fsSL "$source" -o "$temp/vlot.tar.gz" || stop "Le téléchargement a échoué. Vérifiez la connexion internet."
  mkdir "$temp/new" && tar -xzf "$temp/vlot.tar.gz" -C "$temp/new" --strip-components=1 && [ -x "$temp/new/Start.command" ] || stop "Le fichier reçu est abîmé. Recommencez."
  mkdir -p "$dir" && cp -R "$temp/new/." "$dir/" || stop "Impossible d'écrire dans $dir."

  echo "  Vlot est dans le dossier $dir."
  echo "  La prochaine fois, ouvrez ce dossier et double-cliquez sur Start.command."
  echo
  open -R "$dir/Start.command"
  open "$dir/Start.command"
}
main
