#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

rm -f "${HOME}/.local/bin/anigui" \
      "${HOME}/.local/share/applications/anigui.desktop" \
      "${HOME}/.local/share/icons/hicolor/scalable/apps/anigui.svg" \
      "${HOME}/.local/share/icons/hicolor/128x128/apps/anigui.png" \
      "${HOME}/.local/share/icons/hicolor/256x256/apps/anigui.png" \
      "${HOME}/.local/share/icons/hicolor/512x512/apps/anigui.png"

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
fi

echo "[AniGUI] Atalhos removidos (~/.local/bin/anigui e anigui.desktop)."
echo "[AniGUI] Os arquivos do app em $APP_DIR não foram removidos automaticamente."
echo "         Para apagar completamente, execute: rm -rf \"$APP_DIR\""
