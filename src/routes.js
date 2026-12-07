const path = require('path');
const fs = require('fs-extra');
const axios = require('axios');
const busboy = require('busboy');
const { createClient } = require('webdav');
const state = require('./state');
const {
    sanitizeFilename,
    formatBytes,
    stripLeadingSlash,
    openPathInFileManager,
    detectFolderPicker,
    pickFolderNative,
    pickFileNative,
    getDiskSpace,
    getOmarchyThemeColors
} = require('./utils');
const {
    anitsuHeaders,
    isSessionExpired,
    getUserFromCookie,
    renewCookie,
    getOrRenewCookieShared,
    setupCookieRenewTimer,
    clearSession,
    anitsuRequestWithRetry,
    generateCodeVerifier,
    generateCodeChallenge,
    buildSupabaseCookieString
} = require('./auth');
const { getCatalogData } = require('./catalog');
const { enqueueFile, enqueueFolder, processQueue } = require('./downloader');
const {
    startStreamProxy,
    pipeRemoteFileWithRange,
    killMpv,
    launchMpv,
    getStatus: getStreamStatus,
    getMpvInfo,
    getVlcInfo,
    VIDEO_EXTENSIONS,
    MEDIA_EXTENSIONS
} = require('./streaming');
const { saveSettingsToConfig, setupAutoClearTimer, VALID_THEMES, VALID_PLAYERS } = require('./config');
const { getCbzInfo, getCbzPageBuffer } = require('./reader');
const {
    listPlaylists,
    getPlaylist,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addItemsToPlaylist,
    removeItemFromPlaylist,
    shuffleArray
} = require('./playlists');

/**
 * Registers all HTTP routes on the Express app.
 * @param {import('express').Application} app
 */
function register(app) {
    // ─── Health & Linux System Routes ────────────────────────────────────────────

    app.get('/api/health', (req, res) => {
        res.json({
            ok: true,
            app: 'AniGUI',
            version: state.APP_VERSION,
            platform: process.platform,
            port: state.PORT,
            nuvemUrl: state.NUVEM_URL
        });
    });

    app.get('/api/system/info', (req, res) => {
        const mpv = getMpvInfo();
        const vlc = getVlcInfo();
        const disk = getDiskSpace(state.userDownloadDir);
        const omarchyColors = getOmarchyThemeColors();
        res.json({
            platform: process.platform,
            arch: process.arch,
            nodeVersion: process.version,
            appVersion: state.APP_VERSION,
            siteUrl: state.SITE_URL,
            nuvemUrl: state.NUVEM_URL,
            downloadDir: state.userDownloadDir,
            player: state.userPlayer,
            mpv,
            vlc,
            diskFreeBytes: disk ? disk.freeBytes : null,
            diskTotalBytes: disk ? disk.totalBytes : null,
            hasOmarchyTheme: !!omarchyColors,
            folderPicker: detectFolderPicker()
        });
    });

    app.get('/api/system/omarchy-theme', (req, res) => {
        const colors = getOmarchyThemeColors();
        res.json({ available: !!colors, colors });
    });

    app.post('/api/open-downloads', async (req, res) => {
        try {
            await fs.ensureDir(state.userDownloadDir);
            await openPathInFileManager(state.userDownloadDir);
            res.json({ success: true, path: state.userDownloadDir });
        } catch (e) {
            res.status(500).json({ success: false, error: e.message });
        }
    });

    app.post('/api/system/pick-folder', async (req, res) => {
        try {
            const initial = req.body?.initialDir || state.userDownloadDir;
            const picked = await pickFolderNative(initial);
            res.json({ success: true, path: picked });
        } catch (e) {
            res.status(501).json({ success: false, error: e.message });
        }
    });

    app.post('/api/system/pick-file', async (req, res) => {
        try {
            const initial = req.body?.initialPath || '/usr/bin';
            const title = req.body?.title || 'Selecionar executável do player — AniGUI';
            const picked = await pickFileNative(initial, title);
            res.json({ success: true, path: picked });
        } catch (e) {
            res.status(501).json({ success: false, error: e.message });
        }
    });

    // ─── Direct Cloud Search (from twicestans.moe /api/search) ───────────────────

    app.get('/api/cloud-search', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu' || !state.anitsuCookie) {
            return res.status(401).json({ error: 'Não conectado à Nuvem.' });
        }
        const q = (req.query.q || '').trim();
        if (!q) return res.status(400).json({ error: 'Parâmetro q ausente.' });
        try {
            const response = await anitsuRequestWithRetry(`${state.NUVEM_URL}/api/search?q=${encodeURIComponent(q)}`);
            if (response.status !== 200) {
                return res.status(response.status).json({ error: `Busca na nuvem retornou HTTP ${response.status}` });
            }
            res.json(response.data);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Manga / Comic (.cbz) Reader Routes ──────────────────────────────────────

    app.get('/api/cbz/info', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu' || !state.anitsuCookie) {
            return res.status(401).json({ error: 'Não conectado à Nuvem.' });
        }
        const filePath = req.query.path;
        if (!filePath) return res.status(400).json({ error: 'Parâmetro path ausente.' });
        try {
            const info = await getCbzInfo(filePath);
            res.json({ success: true, ...info });
        } catch (e) {
            console.error('[CBZ Info] Error:', e.message);
            res.status(500).json({ success: false, error: e.message });
        }
    });

    app.get('/api/cbz/page', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu' || !state.anitsuCookie) {
            return res.status(401).send('Não conectado.');
        }
        const { path: filePath, index } = req.query;
        if (!filePath || index === undefined) return res.status(400).send('Parâmetros ausentes.');
        try {
            const { buffer, mime } = await getCbzPageBuffer(filePath, index);
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'private, max-age=3600');
            res.send(buffer);
        } catch (e) {
            res.status(500).send(e.message);
        }
    });

    // ─── Direct Web Media Proxy (for in-browser Audio/Video preview) ─────────────

    app.get('/api/media-proxy', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu' || !state.anitsuCookie) {
            return res.status(401).send('Não conectado.');
        }
        const filePath = req.query.path;
        if (!filePath) return res.status(400).send('Parâmetro path ausente.');
        try {
            await pipeRemoteFileWithRange(filePath, req, res);
        } catch (e) {
            if (!res.headersSent) res.status(500).send(e.message);
        }
    });

    // ─── Custom Playlists Routes ─────────────────────────────────────────────────

    app.get('/api/playlists', async (req, res) => {
        try {
            const playlists = await listPlaylists();
            res.json({ playlists });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/playlists', async (req, res) => {
        try {
            const playlist = await createPlaylist(req.body?.name);
            res.json({ success: true, playlist });
        } catch (e) {
            res.status(400).json({ success: false, error: e.message });
        }
    });

    app.patch('/api/playlists/:id', async (req, res) => {
        try {
            const playlist = await renamePlaylist(req.params.id, req.body?.name);
            res.json({ success: true, playlist });
        } catch (e) {
            res.status(400).json({ success: false, error: e.message });
        }
    });

    app.delete('/api/playlists/:id', async (req, res) => {
        try {
            const playlists = await deletePlaylist(req.params.id);
            res.json({ success: true, playlists });
        } catch (e) {
            res.status(500).json({ success: false, error: e.message });
        }
    });

    app.post('/api/playlists/:id/items', async (req, res) => {
        try {
            const playlist = await addItemsToPlaylist(req.params.id, req.body?.items || req.body?.item);
            res.json({ success: true, playlist });
        } catch (e) {
            res.status(400).json({ success: false, error: e.message });
        }
    });

    app.delete('/api/playlists/:id/items', async (req, res) => {
        try {
            const playlist = await removeItemFromPlaylist(req.params.id, req.body?.path);
            res.json({ success: true, playlist });
        } catch (e) {
            res.status(400).json({ success: false, error: e.message });
        }
    });

    app.post('/api/stream-playlist', async (req, res) => {
        if (state.currentAuthMode === 'anitsu' && !state.anitsuCookie) {
            return res.status(401).json({ error: 'Não conectado à Nuvem.' });
        }
        try {
            const { playlistId, items, shuffle = false, startIndex = 0, name = 'Playlist' } = req.body || {};
            let paths = [];
            let displayTitle = name;

            if (playlistId) {
                const pl = await getPlaylist(playlistId);
                if (!pl) return res.status(404).json({ error: 'Playlist não encontrada.' });
                paths = pl.items.map(i => i.path);
                displayTitle = pl.name;
            } else if (Array.isArray(items)) {
                paths = items.map(i => (typeof i === 'string' ? i : i.path)).filter(Boolean);
            }

            if (paths.length === 0) {
                return res.status(400).json({ error: 'A playlist está vazia.' });
            }

            if (shuffle) {
                paths = shuffleArray(paths);
            }

            const port = await startStreamProxy(paths);
            const streamUrl = paths.length > 1
                ? `http://127.0.0.1:${port}/playlist.m3u8`
                : `http://127.0.0.1:${port}/stream`;
            const idx = shuffle ? 0 : Math.max(0, Math.min(parseInt(startIndex, 10) || 0, paths.length - 1));
            launchMpv(streamUrl, `${displayTitle} (${paths.length} itens)`, { playlistStart: idx });
            res.json({ success: true, message: `Reproduzindo ${displayTitle}` });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Auth Routes ─────────────────────────────────────────────────────────────

    app.post('/api/logout', async (req, res) => {
        await clearSession('manual logout');
        state.io.emit('force_logout', { reason: 'Logout realizado.' });
        res.json({ success: true });
    });

    app.get('/api/check-session', async (req, res) => {
        try {
            const savedConfig = await fs.readJson(state.CONFIG_PATH).catch(() => null);

            if (savedConfig && savedConfig.cookie && savedConfig.cookie.trim() !== '') {
                state.anitsuCookie = savedConfig.cookie;
                state.currentAuthMode = 'anitsu';

                if (isSessionExpired()) {
                    const renewed = await renewCookie();
                    if (!renewed) {
                        return res.json({ success: false, error: 'Sessão expirada e não pode ser renovada automaticamente.' });
                    }
                }

                setupCookieRenewTimer();
                state.io.emit('catalog_ready', { total: 0 });

                return res.json({ success: true, user: getUserFromCookie(), isFirstRun: state.showFirstRunPrompt });
            }
            return res.json({ success: false, error: 'Nenhuma sessão salva.' });
        } catch (e) {
            return res.json({ success: false, error: e.message });
        }
    });

    app.post('/api/connect', async (req, res) => {
        const { mode, url, username, password, cookie } = req.body;
        try {
            if (mode === 'anitsu') {
                state.currentAuthMode = 'anitsu';

                if (cookie && cookie.trim() !== '') {
                    console.log('[Anitsu Connect] Saving new cookie to config.');
                    state.anitsuCookie = cookie.trim();
                    const existing = await fs.readJson(state.CONFIG_PATH).catch(() => ({}));
                    await fs.writeJson(state.CONFIG_PATH, { ...existing, cookie: state.anitsuCookie }, { spaces: 2 });
                } else {
                    console.log('[Anitsu Connect] No cookie provided, attempting to load from config.');
                    try {
                        const savedConfig = await fs.readJson(state.CONFIG_PATH);
                        if (savedConfig && savedConfig.cookie) {
                            state.anitsuCookie = savedConfig.cookie;
                        } else {
                            throw new Error('Config file missing cookie string');
                        }
                    } catch (e) {
                        return res.status(400).json({ success: false, error: 'Nenhum cookie salvo encontrado. Por favor, cole explicitamente um novo cookie.' });
                    }
                }

                if (isSessionExpired()) {
                    console.log('[Anitsu Connect] Cookie appears expired or about to expire. Attempting immediate renewal...');
                    const renewed = await renewCookie();
                    if (renewed) {
                        console.log('[Anitsu Connect] Cookie renewed successfully! Connecting with fresh session.');
                    } else {
                        console.warn('[Anitsu Connect] Cookie renewal failed. The refresh token may be dead.');
                        return res.status(401).json({
                            success: false,
                            error: 'O cookie está expirado e a renovação automática falhou. Obtenha um cookie recente no navegador e cole-o novamente.'
                        });
                    }
                } else {
                    console.log('[Anitsu Connect] Cookie is still valid. Using it directly.');
                }

                setupCookieRenewTimer();
                state.io.emit('catalog_ready', { total: 0 });
                res.json({ success: true, message: 'Conectado à API do Anitsu', user: getUserFromCookie(), isFirstRun: state.showFirstRunPrompt });
            } else {
                state.currentAuthMode = 'webdav';
                state.clientConfig = { url, username, password };
                state.webdavClient = createClient(url, {
                    username,
                    password,
                    httpAgent: state.httpAgent,
                    httpsAgent: state.httpsAgent
                });
                res.json({ success: true, message: 'Conectado ao WebDAV', user: { username: 'WebDAV', avatar: null }, isFirstRun: state.showFirstRunPrompt });
            }
        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });

    app.post('/api/renew-cookie', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu') {
            return res.status(400).json({ success: false, error: 'Não está no modo Anitsu' });
        }
        console.log('[API] Manual cookie renewal requested.');
        try {
            const renewed = await renewCookie();
            if (renewed) {
                res.json({ success: true, message: 'Cookie renovado com sucesso!' });
            } else {
                res.status(500).json({ success: false, error: 'A renovação falhou. O token de atualização pode ser inválido. Por favor, cole um cookie recente do seu navegador.' });
            }
        } catch (e) {
            res.status(500).json({ success: false, error: e.message });
        }
    });

    // ─── OAuth PKCE Routes ───────────────────────────────────────────────────────

    app.post('/api/oauth-start', async (req, res) => {
        console.log('[OAuth] Starting Discord OAuth PKCE flow...');
        try {
            const codeVerifier = generateCodeVerifier();
            const codeChallenge = await generateCodeChallenge(codeVerifier);

            // IMPORTANT: this exact URL must be whitelisted in Supabase Dashboard
            // > Authentication > URL Configuration > Redirect URLs, otherwise
            // Supabase ignores `redirect_to` and falls back to the Site URL
            // (e.g. https://nuvem.anitsu.moe) — which is exactly the bug where
            // the browser lands on the main site and localhost never sees ?code=.
            const redirectTo = `http://localhost:${state.PORT}/auth/callback`;
            const authorizeUrl = new URL(`${state.SUPABASE_URL}/auth/v1/authorize`);
            authorizeUrl.searchParams.set('provider', 'discord');
            authorizeUrl.searchParams.set('redirect_to', redirectTo);
            authorizeUrl.searchParams.set('code_challenge', codeChallenge);
            authorizeUrl.searchParams.set('code_challenge_method', 's256');

            console.log(`[OAuth] redirect_to=${redirectTo}`);
            console.log('[OAuth] If the browser lands on the main site instead of localhost,');
            console.log(`[OAuth] add "${redirectTo}" (and "http://127.0.0.1:${state.PORT}/auth/callback")`);
            console.log('[OAuth] to Supabase > Authentication > URL Configuration > Redirect URLs.');

            if (state.pendingOAuth?.timeout) clearTimeout(state.pendingOAuth.timeout);

            const SESSION_TIMEOUT = 5 * 60 * 1000;
            const timeout = setTimeout(() => {
                if (state.pendingOAuth) {
                    console.warn('[OAuth] Session timed out.');
                    state.pendingOAuth = null;
                    state.io.emit('oauth_error', { error: 'Login timed out. Please try again.' });
                }
            }, SESSION_TIMEOUT);

            state.pendingOAuth = { codeVerifier, timeout };

            console.log('[OAuth] code_verifier stored. Opening browser at authorize URL...');

            const { openBrowser } = require('./utils');
            // Open the Supabase authorize URL directly. Do NOT pre-fetch it
            // server-side with axios to extract a Discord Location header:
            // that hides redirect_to problems and drops browser cookies/state.
            openBrowser(authorizeUrl.toString());

            return res.json({ success: true, message: 'Browser opened. Complete the Discord login to continue.', authorizeUrl: authorizeUrl.toString(), redirectTo });
        } catch (e) {
            console.error('[OAuth] Error starting OAuth:', e.message);
            return res.status(500).json({ success: false, error: e.message });
        }
    });

    /**
     * Shared PKCE code -> session exchange. Used by both /auth/callback
     * (automatic loopback) and /api/oauth-exchange (manual paste fallback).
     * Returns { ok: true, sessionData } or { ok: false, error }.
     */
    async function exchangeCodeForSession(code) {
        const session = state.pendingOAuth;
        const codeVerifier = session?.codeVerifier || null;
        if (!codeVerifier) {
            console.warn('[OAuth] No pending code_verifier found — attempting exchange without PKCE.');
        }
        if (session?.timeout) clearTimeout(session.timeout);
        state.pendingOAuth = null;

        const body = { auth_code: code };
        if (codeVerifier) body.code_verifier = codeVerifier;

        console.log('[OAuth] Calling Supabase token exchange. Has verifier:', !!codeVerifier);

        const tokenResp = await axios.post(
            `${state.SUPABASE_URL}/auth/v1/token?grant_type=pkce`,
            body,
            {
                headers: {
                    'apikey': state.SUPABASE_ANON_KEY,
                    'Authorization': `Bearer ${state.SUPABASE_ANON_KEY}`,
                    'Content-Type': 'application/json'
                },
                validateStatus: () => true
            }
        );

        console.log('[OAuth] Supabase response status:', tokenResp.status);
        if (tokenResp.status !== 200) {
            console.error('[OAuth] Supabase response body:', JSON.stringify(tokenResp.data));
        }

        if (tokenResp.status !== 200 || !tokenResp.data.access_token) {
            const errMsg = tokenResp.data?.error_description || tokenResp.data?.msg || tokenResp.data?.message || tokenResp.data?.error || 'Token exchange failed.';
            return { ok: false, error: errMsg };
        }

        const sessionData = tokenResp.data;
        const cookieString = buildSupabaseCookieString(sessionData);

        state.anitsuCookie = cookieString;
        state.currentAuthMode = 'anitsu';

        const existing = await fs.readJson(state.CONFIG_PATH).catch(() => ({}));
        await fs.writeJson(state.CONFIG_PATH, { ...existing, cookie: state.anitsuCookie }, { spaces: 2 });

        setupCookieRenewTimer();
        state.io.emit('catalog_ready', { total: 0 });

        console.log('[OAuth] ✅ Login successful! Session stored.');
        state.io.emit('oauth_complete', { success: true });
        return { ok: true, sessionData };
    }

    // Manual fallback: user was redirected to the main site instead of
    // localhost (redirect URL not whitelisted), copied the ?code= from that
    // URL, and pastes it here to finish login without needing localhost.
    app.post('/api/oauth-exchange', async (req, res) => {
        try {
            let { code } = req.body || {};
            if (!code || typeof code !== 'string') {
                return res.status(400).json({ success: false, error: 'Cole o código (ou a URL completa de retorno).' });
            }
            code = code.trim();
            // Accept a full URL paste (e.g. https://nuvem.anitsu.moe/?code=xxx)
            // and extract the code query param.
            const codeMatch = code.match(/[?&]code=([^&#\s]+)/);
            if (codeMatch) code = decodeURIComponent(codeMatch[1]);
            // Strip any leftover whitespace/fragments users may paste.
            code = code.split(/\s+/)[0].split('#')[0];
            if (!code) {
                return res.status(400).json({ success: false, error: 'Nenhum código encontrado no texto colado.' });
            }

            const result = await exchangeCodeForSession(code);
            if (!result.ok) {
                state.io.emit('oauth_error', { error: result.error });
                return res.status(400).json({ success: false, error: result.error });
            }
            return res.json({ success: true, user: getUserFromCookie() });
        } catch (e) {
            console.error('[OAuth Exchange] Exception:', e.message);
            return res.status(500).json({ success: false, error: e.message });
        }
    });

    app.get('/auth/callback', async (req, res) => {
        const { code, error: oauthError, error_description } = req.query;

        console.log('[OAuth Callback] Query params:', JSON.stringify(req.query).substring(0, 200));

        const sendPage = (title, msg, isError = false, autoClose = false) => {
            const autoCloseScript = autoClose ? `
            <p id="countdown" style="margin-top:16px;color:#a855f7;font-size:0.9rem;">Fechando em <b id="sec">3</b>s...</p>
            <script>
                let s=3;
                const el=document.getElementById('sec');
                const t=setInterval(()=>{ s--; el.textContent=s; if(s<=0){ clearInterval(t); window.close(); } },1000);
            <\/script>` : '';
            res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title>
            <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f0f0f;color:#fff;}
            .box{text-align:center;padding:40px;border-radius:12px;background:#1a1a2e;border:1px solid ${isError ? '#ff6b6b' : '#a855f7'};max-width:480px;}
            h1{color:${isError ? '#ff6b6b' : '#a855f7'};font-size:1.8rem;margin-bottom:12px;}
            p{color:#aaa;margin:0;font-size:0.95rem;line-height:1.5;}</style></head><body>
            <div class="box"><h1>${isError ? '❌' : '✅'} ${title}</h1><p>${msg}</p>${autoCloseScript}</div>
            </body></html>`);
        };

        if (oauthError) {
            console.error('[OAuth Callback] Error from provider:', oauthError, error_description);
            state.io.emit('oauth_error', { error: error_description || oauthError });
            return sendPage('Falha no Login', `${error_description || oauthError}<br><br>Pode fechar esta aba.`, true);
        }

        if (!code) {
            const allParams = JSON.stringify(req.query);
            console.error('[OAuth Callback] No code received. All params:', allParams);
            state.io.emit('oauth_error', { error: 'No authorization code received.' });
            return sendPage('Falha no Login', 'Nenhum código de autorização recebido.<br>Pode fechar esta aba.', true);
        }

        const session = state.pendingOAuth;
        const codeVerifier = session?.codeVerifier || null;
        if (!codeVerifier) {
            console.warn('[OAuth Callback] No pending code_verifier found — attempting exchange without PKCE.');
        } else {
            console.log('[OAuth Callback] Found code_verifier. Proceeding with PKCE exchange.');
        }

        try {
            const result = await exchangeCodeForSession(code);

            if (!result.ok) {
                state.io.emit('oauth_error', { error: result.error });
                return sendPage('Falha no Login', `${result.error}<br><br>Pode fechar esta aba.`, true);
            }

            res.send(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>AniGUI</title>
            <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;
            height:100vh;margin:0;background:#0f0f0f;color:#888;font-size:0.9rem;}</style>
            <script>window.close();<\/script></head>
            <body>Autenticado! Pode fechar esta aba.</body></html>`);

        } catch (e) {
            console.error('[OAuth Callback] Exception:', e.message);
            state.io.emit('oauth_error', { error: e.message });
            return sendPage('Falha no Login', `${e.message}<br><br>Pode fechar esta aba.`, true);
        }
    });

    // ─── Explorer Routes ─────────────────────────────────────────────────────────

    app.get('/api/list', async (req, res) => {
        const dirPath = req.query.path || '/';
        try {
            if (state.currentAuthMode === 'anitsu') {
                console.log('[Anitsu List] Requesting path:', dirPath);
                const anitsuPath = stripLeadingSlash(dirPath);
                const response = await anitsuRequestWithRetry(`${state.NUVEM_URL}/api/files?path=${encodeURIComponent(anitsuPath)}`);

                console.log('[Anitsu List] Response status:', response.status);

                if (response.status !== 200) {
                    console.log('[Anitsu List] Error response:', JSON.stringify(response.data).substring(0, 300));
                    return res.status(response.status).json({ error: `Anitsu API returned ${response.status}` });
                }

                const files = (response.data.files || []).map(f => ({
                    filename: dirPath === '/' ? `/${f.name}` : `${dirPath}/${f.name}`.replace(/\/\//g, '/'),
                    basename: f.name,
                    type: f.is_directory ? 'directory' : 'file',
                    size: f.size || 0,
                    extension: f.extension || null,
                    lastmod: f.modified || f.last_modified || new Date().toISOString()
                }));

                files.sort((a, b) => {
                    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
                    return a.basename.localeCompare(b.basename, undefined, { numeric: true, sensitivity: 'base' });
                });

                res.json(files);
            } else {
                if (!state.webdavClient) return res.status(401).json({ error: 'Não conectado' });
                const contents = await state.webdavClient.getDirectoryContents(dirPath);
                contents.sort((a, b) => {
                    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
                    return a.basename.localeCompare(b.basename, undefined, { numeric: true, sensitivity: 'base' });
                });
                res.json(contents);
            }
        } catch (error) {
            console.error('[Anitsu List] Exception:', error.message);
            res.status(500).json({ error: error.message });
        }
    });

    // ─── Catalog Routes ──────────────────────────────────────────────────────────

    app.get('/api/catalog-status', async (req, res) => {
        try {
            const response = await axios.get(`${state.ANIAPI_BASE}/api/catalog-status`);
            res.json(response.data);
        } catch (e) {
            res.json({ ready: true, total: 0, updatedAt: null, cookieConfigured: false });
        }
    });

    app.get('/api/catalog-search', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu') return res.status(400).json({ error: 'Not in Anitsu mode' });
        const q = req.query.q;
        if (!q) return res.status(400).json({ error: 'Missing query parameter' });

        try {
            const catalog = await getCatalogData();
            const query = q.toLowerCase();
            const filtered = catalog.animes.filter(anime => {
                if (anime.name && anime.name.toLowerCase().includes(query)) return true;
                if (anime.jikan) {
                    if (anime.jikan.title && anime.jikan.title.toLowerCase().includes(query)) return true;
                    if (anime.jikan.title_english && anime.jikan.title_english.toLowerCase().includes(query)) return true;
                    if (anime.jikan.title_japanese && anime.jikan.title_japanese.toLowerCase().includes(query)) return true;
                    if (Array.isArray(anime.jikan.title_synonyms)) {
                        if (anime.jikan.title_synonyms.some(syn => syn.toLowerCase().includes(query))) return true;
                    }
                    if (Array.isArray(anime.jikan.titles)) {
                        if (anime.jikan.titles.some(t => t.title && t.title.toLowerCase().includes(query))) return true;
                    }
                }
                return false;
            });
            res.json({ total: filtered.length, animes: filtered });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/catalog', async (req, res) => {
        if (state.currentAuthMode !== 'anitsu') return res.status(400).json({ error: 'Not in Anitsu mode' });
        try {
            const force = req.query.force === 'true';
            console.log(`[API] /api/catalog called. force=${force}`);
            const catalog = await getCatalogData(force);
            res.json(catalog);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/metadata', async (req, res) => {
        const { name, path: pathVal, q, force } = req.query;
        try {
            if (name && pathVal) {
                const response = await axios.post(`${state.ANIAPI_BASE}/api/metadata`, {
                    name,
                    path: pathVal,
                    force: force === 'true'
                });
                res.json(response.data);
            } else if (q) {
                const response = await axios.post(`${state.ANIAPI_BASE}/api/metadata`, {
                    name: q,
                    path: '',
                    force: force === 'true'
                });
                res.json(response.data);
            } else {
                res.status(400).json({ error: 'Missing query parameters' });
            }
        } catch (e) {
            const status = e.response?.status || 500;
            res.status(status).json({ error: e.message });
        }
    });

    // ─── Download Routes ─────────────────────────────────────────────────────────

    app.post('/api/download', async (req, res) => {
        if (state.currentAuthMode === 'webdav' && (!state.webdavClient || !state.clientConfig)) return res.status(401).json({ error: 'Não conectado' });
        if (state.currentAuthMode === 'anitsu' && !state.anitsuCookie) return res.status(401).json({ error: 'Não conectado ao Anitsu' });

        const { remotePath, parts = state.defaultDownloadThreads, size = 0 } = req.body;
        const filename = path.basename(remotePath);
        const safeFilename = sanitizeFilename(filename) || 'download';
        const localPath = path.join(state.userDownloadDir, safeFilename);

        res.json({ success: true, message: 'Download adicionado à fila' });
        enqueueFile(remotePath, localPath, filename, parts, size).catch(e => console.error('Download cancelled or failed:', e.message));
    });

    app.post('/api/download-folder', async (req, res) => {
        if (state.currentAuthMode === 'webdav' && (!state.webdavClient || !state.clientConfig)) return res.status(401).json({ error: 'Não conectado' });
        if (state.currentAuthMode === 'anitsu' && !state.anitsuCookie) return res.status(401).json({ error: 'Não conectado ao Anitsu' });

        const { remotePath } = req.body;
        res.json({ success: true, message: 'Download da pasta adicionado à fila' });
        enqueueFolder(remotePath).catch(e => console.error('Folder download cancelled or failed:', e.message));
    });

    // ─── Queue Routes ────────────────────────────────────────────────────────────

    app.post('/api/queue/start', (req, res) => {
        state.isQueuePaused = false;

        state.downloadQueue.forEach(task => {
            if (task.state === 'paused') {
                task.state = 'queued';
                if (!task.parentId) {
                    state.io.emit('transfer_status', {
                        id: task.transferId,
                        type: 'download',
                        status: 'Na Fila',
                        state: 'queued',
                        parentId: task.parentId
                    });
                }
            }
        });

        for (const [id, t] of Object.entries(state.allTransfers)) {
            if (t.isFolder && t.state === 'paused') {
                state.io.emit('transfer_status', {
                    id: id,
                    type: 'download',
                    filename: t.filename,
                    status: 'Na Fila',
                    state: 'queued',
                    isFolder: true
                });
            }
        }

        processQueue();
        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: false });
        res.json({ success: true });
    });

    app.post('/api/queue/pause', (req, res) => {
        state.isQueuePaused = true;

        state.downloadQueue.forEach(task => {
            if (task.state === 'queued' || task.state === 'active') {
                const wasActive = task.state === 'active';
                task.state = 'paused';
                if (!task.parentId || wasActive) {
                    state.io.emit('transfer_status', {
                        id: task.transferId,
                        type: 'download',
                        status: 'Pausado na Fila',
                        state: 'paused',
                        parentId: task.parentId
                    });
                }
            }
        });

        for (const [id, t] of Object.entries(state.allTransfers)) {
            if (t.isFolder && (t.state === 'queued' || t.state === 'active')) {
                state.io.emit('transfer_status', {
                    id: id,
                    type: 'download',
                    filename: t.filename,
                    status: 'Pausado',
                    state: 'paused',
                    isFolder: true
                });
            }
        }

        for (const [activeId, data] of Object.entries(state.activeControllers)) {
            data.isPaused = true;
            data.controller.abort();
        }

        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: true });
        res.json({ success: true });
    });

    app.post('/api/queue/toggle-pause', (req, res) => {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: 'Missing ID' });

        let isCurrentlyPaused = false;
        const task = state.downloadQueue.find(t => t.transferId === id);
        if (task) {
            isCurrentlyPaused = (task.state === 'paused');
        } else {
            const transfer = state.allTransfers[id];
            if (transfer) {
                isCurrentlyPaused = (transfer.state === 'paused');
            }
        }

        const targetState = isCurrentlyPaused ? 'queued' : 'paused';

        state.downloadQueue.forEach(t => {
            if (t.transferId === id || t.parentId === id) {
                const wasActive = t.state === 'active';
                t.state = targetState;
                if (t.transferId === id || !t.parentId || wasActive) {
                    state.io.emit('transfer_status', {
                        id: t.transferId,
                        type: 'download',
                        status: t.state === 'paused' ? 'Pausado na Fila' : 'Na Fila',
                        state: t.state,
                        parentId: t.parentId
                    });
                }
            }
        });

        if (targetState === 'paused') {
            for (const [activeId, data] of Object.entries(state.activeControllers)) {
                if (activeId === id || data.parentId === id) {
                    data.isPaused = true;
                    data.controller.abort();
                }
            }
        }

        const folderTransfer = state.allTransfers[id];
        if (folderTransfer && folderTransfer.isFolder) {
            state.io.emit('transfer_status', {
                id: id,
                type: 'download',
                filename: folderTransfer.filename,
                status: targetState === 'paused' ? 'Pausado' : 'Na Fila',
                state: targetState,
                isFolder: true
            });
        }

        if (targetState === 'queued') {
            state.isQueuePaused = false;
            processQueue();
        }

        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });
        res.json({ success: true, state: targetState });
    });

    app.post('/api/queue/cancel', (req, res) => {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: 'Missing ID' });

        const cancelledTasks = state.downloadQueue.filter(task => task.transferId === id || task.parentId === id || task.folderName === id);
        cancelledTasks.forEach(async t => {
            if (t.localPath) {
                try { await fs.unlink(t.localPath + '.part'); } catch (e) {}
                try { await fs.unlink(t.localPath + '.parts.json'); } catch (e) {}
            }
        });

        state.downloadQueue = state.downloadQueue.filter(task => task.transferId !== id && task.parentId !== id && task.folderName !== id);
        state.io.emit('transfer_status', { id, type: 'download', filename: id, status: 'Cancelled', state: 'failed' });

        let aborted_anything = false;
        for (const [activeId, data] of Object.entries(state.activeControllers)) {
            if (activeId === id || data.parentId === id) {
                data.controller.abort();
                aborted_anything = true;
            }
        }

        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });
        res.json({ success: true, aborted_active: aborted_anything });
    });

    app.post('/api/queue/cancel-all', (req, res) => {
        const oldQueue = [...state.downloadQueue];
        state.downloadQueue = [];

        oldQueue.forEach(async t => {
            if (t.localPath) {
                try { await fs.unlink(t.localPath + '.part'); } catch (e) {}
                try { await fs.unlink(t.localPath + '.parts.json'); } catch (e) {}
            }
        });

        oldQueue.forEach(task => {
            if (!task.parentId || task.state === 'active') {
                state.io.emit('transfer_status', { id: task.transferId, type: 'download', filename: task.transferId, status: 'Cancelled', state: 'failed', parentId: task.parentId });
            }
        });

        for (const [activeId, data] of Object.entries(state.activeControllers)) {
            data.controller.abort();
        }

        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });
        res.json({ success: true });
    });

    app.post('/api/queue/clear-completed', (req, res) => {
        const parentsToClear = new Set();
        for (const [id, t] of Object.entries(state.allTransfers)) {
            if (!t.parentId && (t.state === 'completed' || t.state === 'failed')) {
                parentsToClear.add(id);
            }
        }

        for (const [id, t] of Object.entries(state.allTransfers)) {
            if (parentsToClear.has(id) || (t.parentId && parentsToClear.has(t.parentId))) {
                delete state.allTransfers[id];
            }
        }
        res.json({ success: true });
    });

    app.post('/api/queue/clear-single', (req, res) => {
        const { id } = req.body;
        if (state.allTransfers[id]) {
            for (const [childId, t] of Object.entries(state.allTransfers)) {
                if (t.parentId === id) {
                    delete state.allTransfers[childId];
                }
            }
            delete state.allTransfers[id];
        }
        res.json({ success: true });
    });

    // ─── Streaming Routes ────────────────────────────────────────────────────────

    app.post('/api/stream', async (req, res) => {
        if (state.currentAuthMode === 'anitsu' && !state.anitsuCookie) return res.status(401).json({ error: 'Não conectado ao Anitsu' });

        const { remotePath } = req.body;
        if (!remotePath) return res.status(400).json({ error: 'Parâmetro remotePath ausente' });

        try {
            const port = await startStreamProxy([remotePath]);
            const streamUrl = `http://127.0.0.1:${port}/stream`;
            const fileName = remotePath.split('/').pop();
            launchMpv(streamUrl, fileName);
            res.json({ success: true, message: `Transmitindo ${fileName}` });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/stream-folder', async (req, res) => {
        if (state.currentAuthMode === 'anitsu' && !state.anitsuCookie) return res.status(401).json({ error: 'Não conectado ao Anitsu' });

        const { remotePath, startFile } = req.body;
        if (!remotePath) return res.status(400).json({ error: 'Parâmetro remotePath ausente' });

        try {
            const gatherMedia = async (dirPath) => {
                let media = [];
                const anitsuP = stripLeadingSlash(dirPath);
                const response = await anitsuRequestWithRetry(`${state.NUVEM_URL}/api/files?path=${encodeURIComponent(anitsuP)}`);
                const files = response.data?.files || [];
                for (const file of files) {
                    const fullPath = dirPath === '/' ? `/${file.name}` : `${dirPath}/${file.name}`.replace(/\/\//g, '/');
                    if (file.is_directory) {
                        media = media.concat(await gatherMedia(fullPath));
                    } else if (MEDIA_EXTENSIONS.test(file.name)) {
                        media.push(fullPath);
                    }
                }
                return media;
            };

            const mediaFiles = await gatherMedia(remotePath);
            if (mediaFiles.length === 0) {
                return res.status(404).json({ error: 'Nenhum arquivo de vídeo ou áudio encontrado na pasta' });
            }

            mediaFiles.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

            let startIdx = 0;
            if (startFile) {
                const found = mediaFiles.findIndex(v => v === startFile || v.endsWith('/' + path.basename(startFile)));
                if (found > 0) startIdx = found;
            }

            const port = await startStreamProxy(mediaFiles);
            const streamUrl = mediaFiles.length > 1
                ? `http://127.0.0.1:${port}/playlist.m3u8`
                : `http://127.0.0.1:${port}/stream`;
            const folderName = remotePath.split('/').pop();
            const displayName = mediaFiles.length > 1 ? `${folderName} (${mediaFiles.length} itens)` : mediaFiles[0].split('/').pop();
            launchMpv(streamUrl, displayName, { playlistStart: startIdx });
            res.json({ success: true, message: `Transmitindo ${mediaFiles.length} arquivo(s) de ${folderName}` });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/stream-stop', (req, res) => {
        killMpv();
        res.json({ success: true });
    });

    app.get('/api/stream-status', (req, res) => {
        res.json(getStreamStatus());
    });

    // ─── Settings Routes ─────────────────────────────────────────────────────────

    app.get('/api/settings', (req, res) => {
        res.json({
            downloadDir: state.userDownloadDir,
            downloadThreads: state.defaultDownloadThreads,
            downloadConcurrency: state.downloadConcurrency,
            clearInterval: state.clearCompletedInterval,
            isQueuePaused: state.isQueuePaused,
            queueCount: state.downloadQueue.length,
            player: state.userPlayer,
            mpvPath: state.userMpvPath,
            vlcPath: state.userVlcPath,
            theme: state.userTheme,
            viewMode: state.userViewMode,
            catalogMode: state.userCatalogMode,
            favorites: state.userFavorites
        });
    });

    app.post('/api/settings', async (req, res) => {
        const { downloadDir, downloadThreads, downloadConcurrency: dc, clearInterval: ci, player, mpvPath, vlcPath, theme, viewMode, catalogMode } = req.body;

        if (downloadThreads) {
            let parsedThreads = parseInt(downloadThreads, 10);
            if (!isNaN(parsedThreads)) {
                state.defaultDownloadThreads = Math.max(1, Math.min(parsedThreads, 4));
            }
        }

        if (dc !== undefined) {
            let parsedDC = parseInt(dc, 10);
            if (!isNaN(parsedDC)) {
                state.downloadConcurrency = Math.max(1, Math.min(parsedDC, 4));
            }
        }

        if (ci !== undefined) {
            let parsedCI = parseInt(ci, 10);
            if (!isNaN(parsedCI) && parsedCI >= 1 && parsedCI <= 60) {
                state.clearCompletedInterval = parsedCI;
                setupAutoClearTimer();
            }
        }

        if (player !== undefined && VALID_PLAYERS.includes(player)) {
            state.userPlayer = player;
        }

        if (mpvPath !== undefined) {
            state.userMpvPath = mpvPath.trim();
        }

        if (vlcPath !== undefined) {
            state.userVlcPath = vlcPath.trim();
        }

        if (theme !== undefined) {
            let normalizedTheme = theme === 'dracula' ? 'amethyst' : theme;
            if (VALID_THEMES.includes(normalizedTheme)) {
                state.userTheme = normalizedTheme;
            }
        }

        if (viewMode !== undefined && (viewMode === 'list' || viewMode === 'grid')) {
            state.userViewMode = viewMode;
        }

        if (catalogMode !== undefined && typeof catalogMode === 'boolean') {
            state.userCatalogMode = catalogMode;
        }

        if (downloadDir) {
            try {
                await fs.ensureDir(downloadDir);
                state.userDownloadDir = downloadDir;
            } catch (e) {
                return res.status(500).json({ error: 'Failed to create directory' });
            }
        }

        await saveSettingsToConfig();
        state.showFirstRunPrompt = false;

        processQueue();

        res.json({
            success: true,
            downloadDir: state.userDownloadDir,
            downloadThreads: state.defaultDownloadThreads,
            downloadConcurrency: state.downloadConcurrency,
            player: state.userPlayer,
            mpvPath: state.userMpvPath,
            vlcPath: state.userVlcPath,
            theme: state.userTheme,
            catalogMode: state.userCatalogMode
        });
    });

    // ─── Favorites Routes ────────────────────────────────────────────────────────

    app.get('/api/favorites', (req, res) => {
        res.json({ favorites: state.userFavorites });
    });

    app.post('/api/favorites', async (req, res) => {
        const { path: favPath, label } = req.body;
        if (!favPath || typeof favPath !== 'string') {
            return res.status(400).json({ error: 'Path is required' });
        }

        if (state.userFavorites.some(f => f.path === favPath)) {
            return res.status(409).json({ error: 'Already in favorites' });
        }

        const favLabel = label || favPath.split('/').filter(p => p).pop() || 'Root';
        state.userFavorites.push({ path: favPath, label: favLabel });

        await saveSettingsToConfig();
        res.json({ success: true, favorites: state.userFavorites });
    });

    app.delete('/api/favorites', async (req, res) => {
        const { path: favPath } = req.body;
        if (!favPath || typeof favPath !== 'string') {
            return res.status(400).json({ error: 'Path is required' });
        }

        state.userFavorites = state.userFavorites.filter(f => f.path !== favPath);

        await saveSettingsToConfig();
        res.json({ success: true, favorites: state.userFavorites });
    });

    // ─── File Management Routes ──────────────────────────────────────────────────

    app.post('/api/create-folder', async (req, res) => {
        if (state.currentAuthMode !== 'webdav') return res.status(400).json({ error: 'Operação não suportada no Modo Anitsu' });
        if (!state.webdavClient) return res.status(401).json({ error: 'Não conectado' });
        const { path: newPath } = req.body;
        try {
            await state.webdavClient.createDirectory(newPath);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.post('/api/delete', async (req, res) => {
        if (state.currentAuthMode !== 'webdav') return res.status(400).json({ error: 'Operação não suportada no Modo Anitsu' });
        if (!state.webdavClient) return res.status(401).json({ error: 'Não conectado' });
        const { paths } = req.body;
        try {
            for (const targetPath of paths) {
                await state.webdavClient.deleteFile(targetPath);
            }
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.post('/api/rename', async (req, res) => {
        if (state.currentAuthMode !== 'webdav') return res.status(400).json({ error: 'Operação não suportada no Modo Anitsu' });
        if (!state.webdavClient) return res.status(401).json({ error: 'Não conectado' });
        const { oldPath, newPath } = req.body;
        try {
            await state.webdavClient.moveFile(oldPath, newPath);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.post('/api/folder-size', async (req, res) => {
        const { remotePath } = req.body;
        try {
            const calculateSize = async (dirPath) => {
                let files = [];
                if (state.currentAuthMode === 'anitsu') {
                    const anitsuPath = stripLeadingSlash(dirPath);
                    const response = await anitsuRequestWithRetry(`${state.NUVEM_URL}/api/files?path=${encodeURIComponent(anitsuPath)}`);
                    files = response.data?.files || [];
                } else {
                    if (!state.webdavClient) throw new Error('Não conectado');
                    files = await state.webdavClient.getDirectoryContents(dirPath);
                }

                const promises = files.map(async (item) => {
                    const isDir = state.currentAuthMode === 'anitsu' ? item.is_directory : item.type === 'directory';
                    const name = state.currentAuthMode === 'anitsu' ? item.name : item.filename;
                    const fullPath = state.currentAuthMode === 'anitsu'
                        ? (dirPath === '/' ? `/${name}` : `${dirPath}/${name}`.replace(/\/\//g, '/'))
                        : item.filename;

                    if (isDir) {
                        return await calculateSize(fullPath);
                    } else {
                        return item.size || 0;
                    }
                });
                const sizes = await Promise.all(promises);
                return sizes.reduce((acc, curr) => acc + curr, 0);
            };

            const size = await calculateSize(remotePath);
            res.json({ success: true, size });
        } catch (error) {
            console.error('Folder sizing error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    });

    app.post('/api/upload', (req, res) => {
        if (state.currentAuthMode !== 'webdav') return res.status(400).json({ error: 'Upload não suportado no Modo Anitsu' });
        if (!state.webdavClient) return res.status(401).json({ error: 'Não conectado' });

        let remoteDir = '/';
        let expectedSize = 0;

        const bb = busboy({ headers: req.headers });

        bb.on('field', (name, val) => {
            if (name === 'path') remoteDir = val || '/';
            if (name === 'size') expectedSize = parseInt(val, 10) || 0;
        });

        bb.on('file', async (name, fileStream, info) => {
            const { filename } = info;
            const remotePath = path.posix.join(remoteDir, filename);

            state.io.emit('transfer_status', { id: filename, type: 'upload', filename: filename, status: 'Starting', progress: 0, state: 'active' });

            const encodedPath = remotePath.split('/').map(encodeURIComponent).join('/');
            const uploadUrl = state.clientConfig.url.endsWith('/')
                ? `${state.clientConfig.url}${encodedPath.replace(/^\//, '')}`
                : `${state.clientConfig.url}${encodedPath}`;
            const authHeader = 'Basic ' + Buffer.from(state.clientConfig.username + ':' + state.clientConfig.password).toString('base64');

            let uploadedSize = 0;
            let lastTime = Date.now();
            let lastSize = 0;

            fileStream.on('data', (chunk) => {
                uploadedSize += chunk.length;
                const now = Date.now();
                if (now - lastTime > 500) {
                    const diffTime = (now - lastTime) / 1000;
                    const speedObj = (uploadedSize - lastSize) / diffTime;
                    const speed = formatBytes(speedObj) + '/s';

                    let percent = undefined;
                    let eta = '--';
                    if (expectedSize > 0) {
                        percent = Math.round((uploadedSize / expectedSize) * 100);
                        const etaSeconds = speedObj > 0 ? (expectedSize - uploadedSize) / speedObj : 0;
                        eta = Math.round(etaSeconds) + 's';
                    }

                    state.io.emit('transfer_status', {
                        id: filename, type: 'upload', filename: filename,
                        status: 'Transferring', progress: percent, speed: speed, eta: eta, state: 'active'
                    });

                    lastTime = now;
                    lastSize = uploadedSize;
                }
            });

            const headers = {
                'Authorization': authHeader,
                'Content-Type': 'application/octet-stream'
            };
            if (expectedSize > 0) {
                headers['Content-Length'] = expectedSize.toString();
            }

            try {
                await axios({
                    method: 'PUT',
                    url: uploadUrl,
                    data: fileStream,
                    headers: headers,
                    maxContentLength: Infinity,
                    maxBodyLength: Infinity,
                    maxRedirects: 0,
                    httpAgent: state.httpAgent,
                    httpsAgent: state.httpsAgent
                });

                state.io.emit('transfer_status', { id: filename, type: 'upload', filename: filename, status: 'Completed', progress: 100, state: 'completed' });
                res.json({ success: true });
            } catch (error) {
                const errMsg = error.response ? `HTTP ${error.response.status}` : error.message;
                state.io.emit('transfer_status', { id: filename, type: 'upload', filename: filename, status: 'Failed: ' + errMsg, state: 'failed' });
                if (!res.headersSent) res.status(500).json({ error: errMsg });
            }
        });

        bb.on('error', (err) => {
            if (!res.headersSent) res.status(500).json({ error: err.message });
        });

        req.pipe(bb);
    });
}

module.exports = { register };
