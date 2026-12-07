const http = require('http');
const path = require('path');
const axios = require('axios');
const { execSync, spawn } = require('child_process');
const fs = require('fs-extra');
const state = require('./state');
const { stripLeadingSlash } = require('./utils');
const { anitsuHeaders, renewCookie } = require('./auth');

const VIDEO_EXTENSIONS = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv|ogm|ogv)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|flac|ogg|opus|m4a|wav|aac|alac)$/i;
const MEDIA_EXTENSIONS = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv|ogm|ogv|mp3|flac|ogg|opus|m4a|wav|aac|alac)$/i;

let streamProxyServer = null;
let streamProxyFiles = [];
let streamFileSizeCache = {};
let activePlayerProcess = null;
let activePlayerName = 'mpv';
let activeMpvFileName = '';
let activeMpvStatus = 'stopped'; // 'stopped' | 'loading' | 'playing'
let activePlaylistIndex = -1;

const LINUX_MPV_PATHS = ['/usr/bin/mpv', '/usr/local/bin/mpv', '/snap/bin/mpv', '/opt/homebrew/bin/mpv'];
const LINUX_VLC_PATHS = ['/usr/bin/vlc', '/usr/local/bin/vlc', '/snap/bin/vlc'];
const WIN_MPV_PATHS = [
    path.join(state.APP_DIR, 'binaries', 'mpv', 'mpv.exe'),
    'C:\\Program Files\\mpv\\mpv.exe',
    'C:\\Program Files (x86)\\mpv\\mpv.exe',
    'C:\\mpv\\mpv.exe',
    'E:\\mpv\\mpv.exe'
];
const WIN_VLC_PATHS = [
    'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
    'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe'
];

function isWinPath(p) {
    return typeof p === 'string' && (p.includes('\\') || p.toLowerCase().endsWith('.exe'));
}

function resolveExecutable(p) {
    if (!p) return null;
    if (fs.existsSync(p)) return p;
    if (!path.isAbsolute(p)) {
        const rel = path.resolve(state.APP_DIR, p);
        if (fs.existsSync(rel)) return rel;
    }
    return null;
}

// ─── Native Player Detection (MPV & VLC) ────────────────────────────────────────

function findMpvPath() {
    if (state.userMpvPath && !(process.platform !== 'win32' && isWinPath(state.userMpvPath))) {
        if (state.userMpvPath === 'mpv') return 'mpv';
        const resolved = resolveExecutable(state.userMpvPath);
        if (resolved) return resolved;
    }

    try {
        const cmd = process.platform === 'win32' ? 'where mpv' : 'which mpv';
        const found = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
        if (found) return found.split(/\r?\n/)[0].trim();
    } catch {}

    const candidates = process.platform === 'win32' ? WIN_MPV_PATHS : LINUX_MPV_PATHS;
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }

    if (process.platform === 'linux') {
        try {
            const fp = execSync('flatpak info io.mpv.Mpv', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
            if (fp) return 'flatpak:io.mpv.Mpv';
        } catch {}
    }

    return null;
}

function findVlcPath() {
    if (state.userVlcPath && !(process.platform !== 'win32' && isWinPath(state.userVlcPath))) {
        if (state.userVlcPath === 'vlc') return 'vlc';
        const resolved = resolveExecutable(state.userVlcPath);
        if (resolved) return resolved;
    }

    try {
        const cmd = process.platform === 'win32' ? 'where vlc' : 'which vlc';
        const found = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
        if (found) return found.split(/\r?\n/)[0].trim();
    } catch {}

    const candidates = process.platform === 'win32' ? WIN_VLC_PATHS : LINUX_VLC_PATHS;
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }

    if (process.platform === 'linux') {
        try {
            const fp = execSync('flatpak info org.videolan.VLC', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
            if (fp) return 'flatpak:org.videolan.VLC';
        } catch {}
    }

    return null;
}

function getMpvInfo() {
    const mpvPath = findMpvPath();
    if (!mpvPath) return { found: false, path: null, version: null };
    let version = null;
    try {
        const cmd = mpvPath === 'flatpak:io.mpv.Mpv' ? 'flatpak run io.mpv.Mpv --version' : `"${mpvPath}" --version`;
        const out = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 2500 });
        const firstLine = (out || '').split('\n')[0] || '';
        const match = firstLine.match(/mpv\s+([^\s]+)/i);
        version = match ? match[1] : firstLine.trim().slice(0, 40);
    } catch {}
    return { found: true, path: mpvPath, version };
}

function getVlcInfo() {
    const vlcPath = findVlcPath();
    if (!vlcPath) return { found: false, path: null, version: null };
    let version = null;
    try {
        const cmd = vlcPath === 'flatpak:org.videolan.VLC' ? 'flatpak run org.videolan.VLC --version' : `"${vlcPath}" --version`;
        const out = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 2500 });
        const firstLine = (out || '').split('\n')[0] || '';
        const match = firstLine.match(/(\d+\.\d+[^\s]*)/);
        version = match ? match[1] : firstLine.trim().slice(0, 40);
    } catch {}
    return { found: true, path: vlcPath, version };
}

// ─── MIME & File Size Probe ─────────────────────────────────────────────────────

function getContentType(filePath) {
    const ext = filePath.split('.').pop().toLowerCase();
    const ctMap = {
        mkv: 'video/x-matroska',
        mp4: 'video/mp4',
        avi: 'video/x-msvideo',
        webm: 'video/webm',
        ts: 'video/mp2t',
        mov: 'video/quicktime',
        flv: 'video/x-flv',
        m4v: 'video/x-m4v',
        ogm: 'video/ogg',
        ogv: 'video/ogg',
        mp3: 'audio/mpeg',
        flac: 'audio/flac',
        ogg: 'audio/ogg',
        opus: 'audio/opus',
        m4a: 'audio/mp4',
        wav: 'audio/wav',
        aac: 'audio/aac'
    };
    return ctMap[ext] || 'application/octet-stream';
}

async function getStreamFileSize(filePath) {
    if (streamFileSizeCache[filePath]) return streamFileSizeCache[filePath];

    const anitsuPath = stripLeadingSlash(filePath);
    const downloadUrl = `${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`;
    const headers = { ...anitsuHeaders(), 'Range': 'bytes=0-0' };

    try {
        const res = await axios.get(downloadUrl, {
            headers,
            responseType: 'stream',
            validateStatus: () => true
        });

        let totalSize = 0;
        const contentRange = res.headers['content-range'];
        if (contentRange) {
            const match = contentRange.match(/\/(\d+)$/);
            if (match) totalSize = parseInt(match[1], 10);
        }
        if (totalSize === 0 && res.headers['content-length']) {
            totalSize = parseInt(res.headers['content-length'], 10);
        }
        res.data.destroy();

        if (totalSize > 0) streamFileSizeCache[filePath] = totalSize;
        return totalSize;
    } catch {
        return 0;
    }
}

async function pipeRemoteFileWithRange(filePath, req, res) {
    const anitsuPath = stripLeadingSlash(filePath);
    const downloadUrl = `${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`;
    const totalSize = await getStreamFileSize(filePath);

    const rangeHeader = req.headers.range;
    let start = 0;
    let end = totalSize > 0 ? totalSize - 1 : undefined;

    if (rangeHeader && totalSize > 0) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
            start = parseInt(match[1], 10);
            end = match[2] ? parseInt(match[2], 10) : totalSize - 1;
            if (end >= totalSize) end = totalSize - 1;
        }
    }

    const upstreamHeaders = { ...anitsuHeaders() };
    if (totalSize > 0) upstreamHeaders['Range'] = `bytes=${start}-${end}`;

    let upstream = await axios({
        url: downloadUrl,
        method: 'GET',
        headers: upstreamHeaders,
        responseType: 'stream',
        validateStatus: () => true
    });

    if (upstream.status === 401 || upstream.status === 403) {
        const renewed = await renewCookie();
        if (renewed) {
            const retryHeaders = { ...anitsuHeaders() };
            if (totalSize > 0) retryHeaders['Range'] = `bytes=${start}-${end}`;
            upstream = await axios({
                url: downloadUrl,
                method: 'GET',
                headers: retryHeaders,
                responseType: 'stream',
                validateStatus: () => true
            });
        }
    }

    if (upstream.status >= 400) {
        res.writeHead(502);
        return res.end('Upstream error');
    }

    const isPartial = rangeHeader && totalSize > 0;
    const contentLength = totalSize > 0 ? (end - start + 1) : undefined;
    const resHeaders = { 'Content-Type': getContentType(filePath), 'Accept-Ranges': 'bytes' };
    if (contentLength !== undefined) resHeaders['Content-Length'] = contentLength;

    if (isPartial) {
        resHeaders['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
        res.writeHead(206, resHeaders);
    } else {
        if (totalSize > 0) resHeaders['Content-Length'] = totalSize;
        res.writeHead(200, resHeaders);
    }

    upstream.data.pipe(res);
    res.on('close', () => { if (upstream.data?.destroy) upstream.data.destroy(); });
}

// ─── Proxy Server ───────────────────────────────────────────────────────────────

function startStreamProxy(files) {
    return new Promise((resolve, reject) => {
        stopStreamProxy();
        streamProxyFiles = Array.isArray(files) ? files : [files];
        streamFileSizeCache = {};
        activePlaylistIndex = -1;

        const proxyServer = http.createServer(async (req, res) => {
            try {
                if (req.url === '/playlist.m3u8') {
                    let m3u = '#EXTM3U\n';
                    const port = proxyServer.address().port;
                    streamProxyFiles.forEach((file, i) => {
                        const name = file.split('/').pop();
                        m3u += `#EXTINF:-1,${name}\n`;
                        m3u += `http://127.0.0.1:${port}/stream?idx=${i}\n`;
                    });
                    res.writeHead(200, {
                        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                        'Content-Length': Buffer.byteLength(m3u)
                    });
                    return res.end(m3u);
                }

                if (req.url.startsWith('/stream')) {
                    const url = new URL(req.url, 'http://localhost');
                    const idx = parseInt(url.searchParams.get('idx') || '0', 10);

                    if (idx < 0 || idx >= streamProxyFiles.length) {
                        res.writeHead(404);
                        return res.end('File index out of range');
                    }

                    const filePath = streamProxyFiles[idx];
                    const epName = filePath.split('/').pop();
                    const trackLabel = streamProxyFiles.length > 1
                        ? `[${idx + 1}/${streamProxyFiles.length}] ${epName}`
                        : epName;

                    if (activeMpvStatus === 'loading' || activePlaylistIndex !== idx) {
                        activePlaylistIndex = idx;
                        activeMpvFileName = trackLabel;
                        activeMpvStatus = 'playing';
                        state.io.emit('mpv_status', {
                            active: true,
                            player: activePlayerName,
                            fileName: activeMpvFileName,
                            status: 'playing',
                            playlistIndex: idx,
                            playlistTotal: streamProxyFiles.length
                        });
                    }

                    await pipeRemoteFileWithRange(filePath, req, res);
                    return;
                }

                res.writeHead(404);
                res.end('Not found');
            } catch (e) {
                console.error('[Stream Proxy] Error:', e.message);
                if (!res.headersSent) { res.writeHead(502); res.end('Proxy error'); }
            }
        });

        proxyServer.listen(0, '127.0.0.1', () => {
            const port = proxyServer.address().port;
            streamProxyServer = proxyServer;
            console.log(`[Stream Proxy] Listening on port ${port}`);
            resolve(port);
        });

        proxyServer.on('error', reject);
    });
}

function stopStreamProxy() {
    if (streamProxyServer) {
        if (typeof streamProxyServer.closeAllConnections === 'function') {
            streamProxyServer.closeAllConnections();
        }
        streamProxyServer.close();
        streamProxyServer = null;
    }
    streamProxyFiles = [];
    streamFileSizeCache = {};
    activePlaylistIndex = -1;
}

// ─── External Player Control (MPV / VLC) ────────────────────────────────────────

function killMpv() {
    if (activePlayerProcess) {
        try { activePlayerProcess.kill('SIGTERM'); } catch {}
        activePlayerProcess = null;
        activeMpvFileName = '';
        activeMpvStatus = 'stopped';
        stopStreamProxy();
        state.io.emit('mpv_status', { active: false, player: activePlayerName, fileName: '', status: 'stopped' });
    }
}

function launchMpv(proxyUrl, displayName, { playlistStart = 0, forcePlayer = null } = {}) {
    const selectedPlayer = forcePlayer || state.userPlayer || 'mpv';

    if (activePlayerProcess) {
        try { activePlayerProcess.kill('SIGTERM'); } catch {}
        activePlayerProcess = null;
        activeMpvFileName = '';
        activeMpvStatus = 'stopped';
    }

    let spawnCmd;
    let spawnArgs;

    if (selectedPlayer === 'vlc') {
        const vlcPath = findVlcPath();
        if (!vlcPath) {
            throw new Error('VLC não encontrado no sistema. Instale com: sudo pacman -S vlc (ou mude para MPV nas Configurações).');
        }
        activePlayerName = 'vlc';
        const vlcArgs = [proxyUrl, `--meta-title=${displayName}`, '--network-caching=3000'];
        spawnCmd = vlcPath === 'flatpak:org.videolan.VLC' ? 'flatpak' : vlcPath;
        spawnArgs = vlcPath === 'flatpak:org.videolan.VLC' ? ['run', 'org.videolan.VLC', ...vlcArgs] : vlcArgs;
    } else {
        const mpvPath = findMpvPath();
        if (!mpvPath) {
            throw new Error(process.platform === 'linux'
                ? 'MPV não encontrado no sistema. Instale com: sudo pacman -S mpv (Arch/Omarchy) ou sudo apt install mpv.'
                : 'MPV não encontrado. Configure o caminho do MPV nas Configurações.');
        }
        activePlayerName = 'mpv';
        const mpvArgs = [
            proxyUrl,
            `--force-media-title=${displayName}`,
            `--title=AniGUI — ${displayName}`,
            '--cache=yes',
            '--cache-secs=120',
            '--demuxer-max-bytes=500MiB',
            '--demuxer-max-back-bytes=200MiB',
            '--alang=ja,jpn,japanese',
            '--slang=pt-BR,pt,por,portuguese',
            '--sid=auto'
        ];
        if (playlistStart > 0) {
            mpvArgs.push(`--playlist-start=${playlistStart}`);
        }
        if (process.platform === 'linux') {
            mpvArgs.push('--wayland-app-id=anigui-mpv');
        }
        spawnCmd = mpvPath === 'flatpak:io.mpv.Mpv' ? 'flatpak' : mpvPath;
        spawnArgs = mpvPath === 'flatpak:io.mpv.Mpv' ? ['run', 'io.mpv.Mpv', ...mpvArgs] : mpvArgs;
    }

    // Clean environment: never leak AppImage LD_LIBRARY_PATH into native system MPV/VLC
    const cleanEnv = { ...process.env };
    if (cleanEnv.APPIMAGE || cleanEnv.APPDIR) {
        delete cleanEnv.LD_LIBRARY_PATH;
    }

    activePlayerProcess = spawn(spawnCmd, spawnArgs, {
        stdio: 'ignore',
        windowsHide: false,
        detached: false,
        env: cleanEnv
    });
    activeMpvFileName = displayName;
    activeMpvStatus = 'loading';

    state.io.emit('mpv_status', { active: true, player: activePlayerName, fileName: displayName, status: 'loading' });

    activePlayerProcess.on('error', (e) => {
        console.error(`[${activePlayerName.toUpperCase()}] Spawn error:`, e.message);
        activePlayerProcess = null;
        activeMpvFileName = '';
        activeMpvStatus = 'stopped';
        stopStreamProxy();
        state.io.emit('mpv_status', { active: false, player: activePlayerName, fileName: '', status: 'stopped', error: e.message });
    });

    activePlayerProcess.on('close', (code) => {
        console.log(`[${activePlayerName.toUpperCase()}] Exited with code ${code}`);
        activePlayerProcess = null;
        activeMpvFileName = '';
        activeMpvStatus = 'stopped';
        stopStreamProxy();
        state.io.emit('mpv_status', { active: false, player: activePlayerName, fileName: '', status: 'stopped' });
    });
}

function getStatus() {
    return {
        active: !!activePlayerProcess,
        player: activePlayerName,
        fileName: activeMpvFileName,
        status: activeMpvStatus,
        mpvPath: findMpvPath() || 'Not found',
        vlcPath: findVlcPath() || 'Not found',
        playlistIndex: activePlaylistIndex,
        playlistTotal: streamProxyFiles.length
    };
}

module.exports = {
    findMpvPath,
    findVlcPath,
    getMpvInfo,
    getVlcInfo,
    getStreamFileSize,
    pipeRemoteFileWithRange,
    startStreamProxy,
    stopStreamProxy,
    killMpv,
    launchMpv,
    getStatus,
    VIDEO_EXTENSIONS,
    AUDIO_EXTENSIONS,
    MEDIA_EXTENSIONS
};
