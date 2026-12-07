const path = require('path');
const fs = require('fs-extra');
const http = require('http');
const https = require('https');
const os = require('os');

const APP_DIR = process.env.ANIGUI_DATA_DIR
    ? path.resolve(process.env.ANIGUI_DATA_DIR)
    : (process.pkg ? path.dirname(process.execPath) : path.join(__dirname, '..'));

const CONFIG_PATH = path.join(APP_DIR, 'anitsu_config.json');
const CLIENT_CONFIG_PATH = path.join(APP_DIR, 'client.config.json');
const PLAYLISTS_PATH = path.join(APP_DIR, 'playlists.json');
const CBZ_CACHE_DIR = path.join(os.tmpdir(), 'anigui-cbz-cache');

function loadClientUrls() {
    const defaults = {
        siteUrl: 'https://twicestans.moe',
        nuvemUrl: 'https://nuvem.twicestans.moe',
        supabaseUrl: 'https://auth.twicestans.moe',
        aniapiUrl: 'https://aniapi.kingvegeta.workers.dev'
    };
    try {
        if (fs.existsSync(CLIENT_CONFIG_PATH)) {
            const raw = fs.readJsonSync(CLIENT_CONFIG_PATH);
            const clean = (u, fallback) => (typeof u === 'string' && u.trim() ? u.trim().replace(/\/+$/, '') : fallback);
            return {
                siteUrl: clean(raw.siteUrl, defaults.siteUrl),
                nuvemUrl: clean(raw.nuvemUrl, defaults.nuvemUrl),
                supabaseUrl: clean(raw.supabaseUrl, defaults.supabaseUrl),
                aniapiUrl: clean(raw.aniapiUrl, defaults.aniapiUrl)
            };
        }
    } catch (e) {
        console.warn('[Config] Failed reading client.config.json, using defaults:', e.message);
    }
    return defaults;
}

const clientUrls = loadClientUrls();

const state = {
    // Express / Socket.IO references — injected by server.js
    io: null,
    app: null,
    PORT: 3000,

    // Sessão e Autenticação
    currentAuthMode: 'webdav', // 'webdav' or 'anitsu'
    anitsuCookie: '',
    cookieRenewTimer: null,
    cookieRenewalPromise: null,
    pendingOAuth: null,

    // Clientes WebDAV
    webdavClient: null,
    clientConfig: null,

    // Configurações do usuário
    userDownloadDir: path.join(APP_DIR, 'downloads'),
    defaultDownloadThreads: 1,
    downloadConcurrency: 2,
    clearCompletedInterval: 5,
    userPlayer: 'mpv', // 'mpv' | 'vlc'
    userMpvPath: process.platform === 'win32' ? '.\\binaries\\mpv\\mpv.exe' : '/usr/bin/mpv',
    userVlcPath: process.platform === 'win32' ? 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe' : '/usr/bin/vlc',
    userTheme: 'default',
    userViewMode: 'list',
    userFavorites: [],
    userCatalogMode: false,
    showFirstRunPrompt: !fs.existsSync(CONFIG_PATH),
    needsConfigRewrite: false,

    // Fila de Downloads
    allTransfers: {},
    downloadQueue: [],
    activeControllers: {},
    folderTrackers: {},
    isQueuePaused: true,
    activeDownloadsCount: 0,
    pendingGatherings: 0,

    // Constantes e URLs dinâmicas (carregadas de client.config.json)
    APP_VERSION: process.platform === 'win32' ? '4.1.0-win-x64' : '4.1.0-linux-web',
    APP_DIR,
    CONFIG_PATH,
    CLIENT_CONFIG_PATH,
    PLAYLISTS_PATH,
    CBZ_CACHE_DIR,
    DOWNLOAD_DIR: path.join(APP_DIR, 'downloads'),
    SITE_URL: clientUrls.siteUrl,
    NUVEM_URL: clientUrls.nuvemUrl,
    SUPABASE_URL: clientUrls.supabaseUrl,
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzkxNzMwNDI5LCJleHAiOjE5NDk0MTA0Mjl9.vVKdnGvA4q4lZyZlLzQeO7qjc3J8kUlfnEke495fgjU',
    ANIAPI_BASE: clientUrls.aniapiUrl,
    ANITSU_USER_AGENT: process.platform === 'win32'
        ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
        : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',

    // Agentes HTTP persistentes
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 16 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 16 }),
};

module.exports = state;
