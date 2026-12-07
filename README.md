<p align="center">
  <img src="assets/anigui.png" alt="AniGUI Logo" width="128" />
</p>

<h1 align="center">AniGUI Web v4.1</h1>

<p align="center">
  Interface Web moderna e portátil para a <strong>Nuvem Anitsu</strong> (<code>twicestans.moe</code>), para <strong>Linux</strong> e <strong>Windows</strong>, com streaming nativo no <strong>MPV / VLC</strong>, leitor de mangá <code>.cbz</code>, playlists personalizadas e downloads paralelos.
</p>

---

## Downloads prontos (Releases)

Baixe o pacote pronto na aba **[Releases](https://github.com/Darkiu1337/AniGUI/releases)** — **não precisa instalar Node.js nem npm**:

### Windows (x64)
1. Baixe `AniGUI-v4.1.0-win-x64.zip` e extraia a pasta `AniGUI-Windows`.
2. Execute **`AniGUI.exe`** (já vem com Node.js 22 e ícone embutidos).
3. *(Opcional)* Execute `Criar-Atalho-Desktop.bat` para criar atalhos na Área de Trabalho e Menu Iniciar.
4. Para streaming, basta ter o **MPV** (instalado, no PATH ou em `.\binaries\mpv\mpv.exe`) ou **VLC** — você também pode escolher o executável pelo seletor nativo em **Configurações → Player Externo**.

### Linux (x64 — qualquer distro com GLIBC ≥ 2.28)
Compatível com Arch/Omarchy/CachyOS/Manjaro, Ubuntu 20.04+, Debian 10+, Mint, Pop!_OS, Fedora, openSUSE, Void, Alpine, SteamOS/Bazzite.

1. Baixe `AniGUI-v4.1.0-linux-x64.zip` e extraia a pasta `AniGUI-Linux`.
2. Instale com o instalador universal (sem precisar de `sudo` para o app):
   ```bash
   chmod +x install.sh
   ./install.sh
   ```
   - Instala o binário standalone em `~/Apps/AniGUI`, o comando `anigui` em `~/.local/bin/anigui` e o atalho no menu de aplicativos.
   - Se não detectar **MPV** nem **VLC** (nativos ou Flatpak), detecta o gerenciador da distro (`pacman`, `apt`, `dnf`, `zypper`, `xbps`, `apk` ou `flatpak`) e oferece instalar o `mpv` automaticamente.
3. Ou rode em **modo 100% portátil** sem instalar:
   ```bash
   ./AniGUI
   ```

---

## Recursos principais

- **Domínios atualizados e configuráveis:** `client.config.json` pré-configurado para `nuvem.twicestans.moe` e `auth.twicestans.moe`.
- **Streaming nativo via MPV ou VLC:** suporte a reprodução direta, rastreamento ao vivo do episódio em playlists, **"Assistir a partir daqui"** e detecção automática (incluindo Flatpak no Linux e `.\binaries\mpv\mpv.exe` portátil no Windows).
- **Busca dupla:** Catálogo visual com pôsteres, filtros por gênero/ano/status e busca direta na nuvem (`/api/search`) para animes, mangás, OSTs e pastas.
- **Leitor de Mangá/HQ `.cbz` embutido:** página única, dupla, modo Webtoon vertical, zoom, tela cheia e atalhos de teclado.
- **Playlists personalizadas:** playlists de vídeo e áudio com reprodução ordenada ou aleatória (shuffle).
- **Downloads paralelos:** painel lateral retrátil, fila com pausa/retomada, seletor nativo de pastas e executáveis (PowerShell no Windows; `zenity`/`kdialog`/`yad`/`qarma`/`tkinter` no Linux) sem dependências obrigatórias.
- **Temas & layout responsivo:** Obsidian (padrão), Catppuccin Mocha, Amethyst, Midnight, Forest, Crimson, Aqua, Claro e integração automática com temas **Omarchy** no Linux; responsivo inclusive em janelas estreitas de tiling WMs.

---

## Rodando a partir do código-fonte

Requisitos: **Node.js 18+** e **npm**.

```bash
git clone https://github.com/Darkiu1337/AniGUI.git
cd AniGUI
npm install
npm start
```

### Flags de linha de comando
- `anigui` / `node server.js` — inicia o servidor e abre no navegador padrão (`http://localhost:3000`)
- `--app` — abre em modo janela dedicada (quando suportado)
- `--no-open` — inicia apenas o servidor sem abrir o navegador
- `--port=3005` — inicia em outra porta

### Gerar binários standalone
```bash
npm run build:linux   # gera dist/AniGUI (Linux x64)
npm run build:win     # gera dist/AniGUI.exe (Windows x64)
```

---

## Estrutura do projeto

- `server.js` — servidor Express + Socket.IO, detecção de instância única e encerramento limpo
- `src/` — autenticação (`auth.js`), catálogo (`catalog.js`), WebDAV (`webdav.js`), streaming/proxy MPV & VLC (`streaming.js`), downloads paralelos (`downloader.js`), leitor CBZ (`reader.js`), playlists (`playlists.js`), rotas API (`routes.js`) e utilitários multiplataforma (`utils.js`)
- `public/` — interface web (`index.html`, `app.js`, `modern-ui.css`, `style.css`, `js/`)
- `assets/` — ícones `anigui.png` (512×512) e `anigui.ico` (multi-resolução)
