#!/usr/bin/env bash
set -euo pipefail

# AniGUI Web Linux v4.0 — Script de Instalação
# Uso:
#   ./install.sh                  (instala em ~/Apps/AniGUI)
#   ./install.sh --dir=/outro/dir (instala em diretório personalizado)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="${HOME}/Apps/AniGUI"

for arg in "$@"; do
    case "$arg" in
        --dir=*)
            INSTALL_DIR="${arg#*=}"
            ;;
        -h|--help)
            echo "Uso: $0 [--dir=CAMINHO]"
            echo "  Instala o AniGUI Web Linux (padrão: \$HOME/Apps/AniGUI),"
            echo "  configura o comando 'anigui' em ~/.local/bin e o atalho no menu de apps."
            exit 0
            ;;
    esac
done

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

info()  { echo -e "${CYAN}[AniGUI]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[AVISO]${NC} $*"; }
err()   { echo -e "${RED}[ERRO]${NC} $*" >&2; }

# 1. Verificar Node.js e npm
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    err "Node.js e npm são necessários para executar o AniGUI."
    echo "Instale usando o gerenciador da sua distro:"
    echo "  Arch / Omarchy: sudo pacman -S nodejs npm"
    echo "  Ubuntu / Debian: sudo apt install nodejs npm"
    echo "  Fedora:          sudo dnf install nodejs npm"
    exit 1
fi

NODE_BIN="$(command -v node)"
info "Node.js detectado: $($NODE_BIN -v) ($NODE_BIN)"

# 2. Copiar arquivos para INSTALL_DIR (se estiver rodando de outro diretório, ex: zip extraído)
mkdir -p "$INSTALL_DIR"
REAL_SRC="$(readlink -f "$SCRIPT_DIR")"
REAL_DST="$(readlink -f "$INSTALL_DIR")"

if [[ "$REAL_SRC" != "$REAL_DST" ]]; then
    info "Copiando arquivos para $INSTALL_DIR..."
    for item in server.js package.json package-lock.json client.config.json README.md install.sh uninstall.sh src public assets; do
        if [[ -e "$SCRIPT_DIR/$item" ]]; then
            rm -rf "$INSTALL_DIR/$item"
            cp -r "$SCRIPT_DIR/$item" "$INSTALL_DIR/$item"
        fi
    done
    ok "Arquivos copiados para $INSTALL_DIR (configurações existentes preservadas)."
else
    info "Instalando a partir de $INSTALL_DIR..."
fi

chmod +x "$INSTALL_DIR/server.js" "$INSTALL_DIR/install.sh"
[[ -f "$INSTALL_DIR/uninstall.sh" ]] && chmod +x "$INSTALL_DIR/uninstall.sh"

# 3. Instalar dependências Node.js
info "Instalando dependências npm em $INSTALL_DIR..."
(cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund)
ok "Dependências instaladas."

# 4. Instalar comando CLI ~/.local/bin/anigui
BIN_DIR="${HOME}/.local/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/anigui" <<EOF
#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$INSTALL_DIR"
NODE_BIN="\$(command -v node || echo "$NODE_BIN")"

exec "\$NODE_BIN" "\$APP_DIR/server.js" "\$@"
EOF
chmod +x "$BIN_DIR/anigui"
ok "Comando 'anigui' instalado em $BIN_DIR/anigui"

# 5. Instalar ícone (PNG Anitsu) e atalho .desktop
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
APP_DESKTOP_DIR="${HOME}/.local/share/applications"
mkdir -p "$ICON_DIR" "$APP_DESKTOP_DIR"

rm -f "${HOME}/.local/share/icons/hicolor/scalable/apps/anigui.svg"
if [[ -f "$INSTALL_DIR/assets/anigui.png" ]]; then
    cp "$INSTALL_DIR/assets/anigui.png" "$ICON_DIR/anigui.png"
fi

cat > "$APP_DESKTOP_DIR/anigui.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=AniGUI
GenericName=Cliente Web Nuvem Anitsu
Comment=Navegue pelo catálogo visual, assista no MPV/VLC, leia mangás (.cbz) e baixe da Nuvem Anitsu
Exec=$BIN_DIR/anigui --app
Icon=$ICON_DIR/anigui.png
Terminal=false
Categories=AudioVideo;Video;Network;
Keywords=anime;manga;anitsu;twicestans;mpv;vlc;cbz;
StartupNotify=true
EOF

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" >/dev/null 2>&1 || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APP_DESKTOP_DIR" >/dev/null 2>&1 || true
fi
ok "Atalho de aplicativo instalado em $APP_DESKTOP_DIR/anigui.desktop"

# 6. Verificar MPV / VLC
if command -v mpv >/dev/null 2>&1; then
    ok "MPV detectado: $(command -v mpv)"
elif command -v vlc >/dev/null 2>&1; then
    ok "VLC detectado: $(command -v vlc)"
else
    warn "MPV não foi encontrado no PATH. Para streaming, instale o MPV:"
    echo "  Arch / Omarchy: sudo pacman -S mpv"
    echo "  Ubuntu / Debian: sudo apt install mpv"
fi

# 7. Verificar se ~/.local/bin está no PATH
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
    warn "$BIN_DIR não está no seu PATH atual. Adicione ao seu ~/.bashrc ou ~/.zshrc:"
    echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
fi

echo ""
ok "Instalação concluída!"
echo "  • Menu de aplicativos: procure por 'AniGUI'"
echo "  • Terminal:            anigui        (navegador padrão)"
echo "                         anigui --app  (janela dedicada)"
echo "  • Desinstalar:         $INSTALL_DIR/uninstall.sh"
