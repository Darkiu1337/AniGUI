#!/usr/bin/env node
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');

const args = process.argv.slice(2);
const noOpen = args.includes('--no-open') || process.env.ANIGUI_NO_OPEN === '1';
const appMode = args.includes('--app') || process.env.ANIGUI_APP_MODE === '1';
const portFlag = args.find(a => a.startsWith('--port='));
const parsedPort = parseInt((portFlag ? portFlag.split('=')[1] : process.env.PORT) || '3000', 10);
const PORT = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 3000;

const state = require('./src/state');
const { loadConfig } = require('./src/config');
const { register: registerRoutes } = require('./src/routes');
const { cleanIncompleteDownloads } = require('./src/downloader');
const { killMpv, stopStreamProxy } = require('./src/streaming');
const { openBrowser } = require('./src/utils');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const originalEmit = io.emit.bind(io);
io.emit = function(event, ...args) {
    if (event === 'transfer_status') {
        const data = args[0];
        if (data && data.id) {
            if (data.parentId && (data.state === 'completed' || data.state === 'failed' || data.status === 'Já existe ✓' || data.status === 'Cancelled')) {
                delete state.allTransfers[data.id];
            } else {
                state.allTransfers[data.id] = {
                    ...(state.allTransfers[data.id] || {}),
                    ...data
                };
            }
        }
    }
    return originalEmit(event, ...args);
};

state.io = io;
state.app = app;
state.PORT = PORT;

loadConfig();
registerRoutes(app);

io.on('connection', (socket) => {
    socket.emit('initial_transfers', Object.values(state.allTransfers));
    if (state.currentAuthMode === 'anitsu') {
        socket.emit('catalog_ready', { total: 0 });
    }
});

function checkExistingInstance(port) {
    return new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 1200 }, (res) => {
            let body = '';
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    resolve(data && data.app === 'AniGUI');
                } catch {
                    resolve(false);
                }
            });
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
    });
}

server.on('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
        const isAniGui = await checkExistingInstance(PORT);
        const url = `http://localhost:${PORT}`;
        if (isAniGui) {
            console.log(`[AniGUI] Instância já ativa em ${url}. Abrindo interface...`);
            if (!noOpen) openBrowser(url, { appMode });
            setTimeout(() => process.exit(0), 250);
            return;
        }
        console.error(`[AniGUI] Porta ${PORT} em uso. Use --port=XXXX ou PORT=XXXX.`);
        process.exit(1);
    }
    console.error('[AniGUI] Erro no servidor:', err);
    process.exit(1);
});

server.listen(PORT, '127.0.0.1', async () => {
    const url = `http://localhost:${PORT}`;
    const platformLabel = process.platform === 'win32' ? 'Windows' : 'Linux';
    console.log(`AniGUI Web ${platformLabel} (${state.APP_VERSION}) rodando em ${url}`);
    console.log(`[Endpoints] Nuvem: ${state.NUVEM_URL} | Auth: ${state.SUPABASE_URL}`);

    if (!noOpen) {
        openBrowser(url, { appMode });
        console.log(`[Navegador] Interface aberta (${appMode ? 'modo app' : 'navegador padrão'}).`);
    }

    console.log('[Limpeza] Procurando arquivos incompletos...');
    await cleanIncompleteDownloads(state.userDownloadDir);
    console.log('[Limpeza] Varredura concluída.');
});

let shuttingDown = false;
function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[AniGUI] Recebido ${signal}. Encerrando...`);
    try { killMpv(); } catch {}
    try { stopStreamProxy(); } catch {}
    if (state.cookieRenewTimer) {
        clearInterval(state.cookieRenewTimer);
        state.cookieRenewTimer = null;
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
