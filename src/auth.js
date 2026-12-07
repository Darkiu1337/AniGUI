const fs = require('fs-extra');
const axios = require('axios');
const crypto = require('crypto');
const state = require('./state');

// ─── Cookie / Session Helpers ──────────────────────────────────────────────────

function anitsuHeaders() {
    return {
        "cookie": state.anitsuCookie,
        "accept": "*/*",
        "user-agent": state.ANITSU_USER_AGENT
    };
}

/**
 * Returns true if the current Anitsu session cookie is expired (or about to expire within 5 min).
 */
function isSessionExpired() {
    try {
        if (!state.anitsuCookie) return true;

        const chunkMap = {};
        const pairs = state.anitsuCookie.split(';');
        for (let p of pairs) {
            p = p.trim();
            const eqIdx = p.indexOf('=');
            if (eqIdx === -1) continue;
            const key = p.substring(0, eqIdx);
            const val = p.substring(eqIdx + 1);
            const match = key.match(/^sb-[a-z0-9]+-auth-token\.(\d+)$/);
            if (match) chunkMap[match[1]] = decodeURIComponent(val);
        }

        const maxIndex = Object.keys(chunkMap).map(Number).sort((a, b) => b - a)[0];
        if (maxIndex === undefined) return true;

        let fullBase64 = '';
        for (let i = 0; i <= maxIndex; i++) {
            if (chunkMap[i]) fullBase64 += chunkMap[i];
        }
        if (fullBase64.startsWith('base64-')) fullBase64 = fullBase64.substring(7);

        const jsonStr = Buffer.from(fullBase64, 'base64').toString('utf8');
        const sessionData = JSON.parse(jsonStr);

        if (!sessionData.expires_at) return false;

        const nowSeconds = Math.floor(Date.now() / 1000);
        const bufferSeconds = 5 * 60;
        const isExpired = sessionData.expires_at <= (nowSeconds + bufferSeconds);

        if (isExpired) {
            const expiredAgo = nowSeconds - sessionData.expires_at;
            console.log(`[Cookie Check] Session expired ${expiredAgo > 0 ? expiredAgo + 's ago' : 'in ' + Math.abs(expiredAgo) + 's (within buffer)'}`);
        } else {
            const validFor = sessionData.expires_at - nowSeconds;
            console.log(`[Cookie Check] Session valid for ${Math.round(validFor / 60)} more minutes.`);
        }

        return isExpired;
    } catch (e) {
        console.warn('[Cookie Check] Could not parse session to check expiry:', e.message);
        return false;
    }
}

/**
 * Decodes Discord user info from Supabase session stored in the cookie.
 */
function getUserFromCookie() {
    try {
        if (!state.anitsuCookie) return null;

        const chunkMap = {};
        const pairs = state.anitsuCookie.split(';');
        for (let p of pairs) {
            p = p.trim();
            const eqIdx = p.indexOf('=');
            if (eqIdx === -1) continue;
            const key = p.substring(0, eqIdx);
            const val = p.substring(eqIdx + 1);
            const match = key.match(/^sb-[a-z0-9]+-auth-token\.(\d+)$/);
            if (match) chunkMap[match[1]] = decodeURIComponent(val);
        }

        const maxIndex = Object.keys(chunkMap).map(Number).sort((a, b) => b - a)[0];
        if (maxIndex === undefined) return null;

        let fullBase64 = '';
        for (let i = 0; i <= maxIndex; i++) {
            if (chunkMap[i]) fullBase64 += chunkMap[i];
        }
        if (fullBase64.startsWith('base64-')) fullBase64 = fullBase64.substring(7);

        const jsonStr = Buffer.from(fullBase64, 'base64').toString('utf8');
        const sessionData = JSON.parse(jsonStr);

        const user = sessionData?.user;
        if (user) {
            const metadata = user.user_metadata || {};
            return {
                username: metadata.custom_claims?.global_name || metadata.full_name || metadata.user_name || metadata.name || user.email || 'Usuário',
                avatar: metadata.avatar_url || metadata.picture || null
            };
        }
        return null;
    } catch (e) {
        console.warn('[User Info Parse] Failed to extract user info from cookie:', e.message);
        return null;
    }
}

// ─── Cookie Renewal ─────────────────────────────────────────────────────────────

/**
 * Renews the Anitsu cookie via Supabase refresh token.
 * Rewritten to match ZLKing Version exactly.
 */
async function renewCookie() {
    try {
        if (!state.anitsuCookie) {
            console.warn('Nenhum cookie base configurado.');
            return false;
        }

        const cookieStr = state.anitsuCookie;
        const chunkMap = {};
        const pairs = cookieStr.split(';');

        for (let p of pairs) {
            p = p.trim();
            const eqIdx = p.indexOf('=');
            if (eqIdx === -1) continue;
            const key = p.substring(0, eqIdx);
            const val = p.substring(eqIdx + 1);
            const match = key.match(/^sb-[a-z0-9]+-auth-token\.(\d+)$/);
            if (match) {
                chunkMap[match[1]] = decodeURIComponent(val);
            }
        }

        const maxIndex = Object.keys(chunkMap).map(Number).sort((a, b) => b - a)[0];
        if (maxIndex === undefined) {
            console.warn('Sessão Supabase ausente. O cookie informado não possui tokens do Anitsu.');
            return false;
        }

        let fullBase64 = '';
        for (let i = 0; i <= maxIndex; i++) {
            if (chunkMap[i]) fullBase64 += chunkMap[i];
        }
        if (fullBase64.startsWith('base64-')) {
            fullBase64 = fullBase64.substring(7);
        }

        let sessionData;
        try {
            const jsonStr = Buffer.from(fullBase64, 'base64').toString('utf8');
            sessionData = JSON.parse(jsonStr);
        } catch (e) {
            console.warn('Falha ao parsear os cookies de sessão atuais como JWT Supabase.', { error: e.message });
            return false;
        }

        if (!sessionData.refresh_token) {
            console.warn('A sessão não possui refresh_token. Será necessário relogar e pegar um novo cookie manualmente.');
            return false;
        }

        console.log('Solicitando nova sessão para Supabase via Refresh Token...');

        const response = await axios.post(`${state.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            refresh_token: sessionData.refresh_token
        }, {
            headers: {
                'apikey': state.SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${state.SUPABASE_ANON_KEY}`,
                'Content-Type': 'application/json'
            },
            validateStatus: () => true
        });

        if (response.status !== 200 || !response.data.access_token) {
            console.error('Falha fatal na renovação de cookie. Sessão oficialmente morta. Renove manualmente pelo navegador.', { details: response.data });
            return false;
        }

        const newSessionData = response.data;
        if (!newSessionData.expires_at && newSessionData.expires_in) {
            newSessionData.expires_at = Math.round(Date.now() / 1000) + newSessionData.expires_in;
        }

        const newJsonStr = JSON.stringify(newSessionData);
        const newBase64 = 'base64-' + Buffer.from(newJsonStr, 'utf8').toString('base64url');

        const CHUNK_SIZE = 3000;
        let chunkedCookies = [];
        const baseCookieName = 'sb-auth-auth-token';

        for (let i = 0; i < Math.ceil(newBase64.length / CHUNK_SIZE); i++) {
            const cStr = newBase64.substring(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
            chunkedCookies.push(`${baseCookieName}.${i}=${encodeURIComponent(cStr)}`);
        }

        const oldOtherCookies = pairs.filter(p => p.indexOf(baseCookieName) === -1 && p.trim() !== '').map(p => p.trim());
        const finalCookieString = [...oldOtherCookies, ...chunkedCookies].join('; ');

        state.anitsuCookie = finalCookieString;

        const existing = await fs.readJson(state.CONFIG_PATH).catch(() => ({}));
        await fs.writeJson(state.CONFIG_PATH, { ...existing, cookie: state.anitsuCookie }, { spaces: 2 }).catch(e => console.error('Failed to save renewed cookie:', e));

        console.log(`Sessão Supabase renovada nativamente com sucesso! Nova validade: +${newSessionData.expires_in}s.`);
        return true;
    } catch (error) {
        console.error('Exceção imprevista ao tentar renovar cookie com Supabase.', { error: error.message });
        return false;
    }
}

/**
 * Shared renewal lock — prevents duplicate concurrent renewals.
 */
async function getOrRenewCookieShared() {
    if (state.cookieRenewalPromise) {
        return state.cookieRenewalPromise;
    }
    state.cookieRenewalPromise = (async () => {
        try {
            console.log('[Auth] Iniciando renovação compartilhada de cookie...');
            return await renewCookie();
        } catch (e) {
            console.error('[Auth] Erro na renovação compartilhada de cookie:', e.message);
            return false;
        } finally {
            state.cookieRenewalPromise = null;
        }
    })();
    return state.cookieRenewalPromise;
}

function setupCookieRenewTimer() {
    if (state.cookieRenewTimer) clearInterval(state.cookieRenewTimer);
    state.cookieRenewTimer = setInterval(renewCookie, 55 * 60 * 1000); // every 55 mins
}

/**
 * Clears the current session: wipes cookie from memory and disk, stops renewal timer.
 * Optionally emits 'force_logout' to all connected frontends.
 */
async function clearSession(reason = '') {
    state.anitsuCookie = '';
    state.currentAuthMode = 'webdav';
    if (state.cookieRenewTimer) {
        clearInterval(state.cookieRenewTimer);
        state.cookieRenewTimer = null;
    }
    try {
        const existing = await fs.readJson(state.CONFIG_PATH).catch(() => ({}));
        delete existing.cookie;
        await fs.writeJson(state.CONFIG_PATH, existing, { spaces: 2 });
    } catch (_) {}
    console.log(`[Session] Cleared.${reason ? ' Reason: ' + reason : ''}`);
}

/**
 * Makes an Anitsu API GET request with automatic retry on 401/403 (attempts cookie renewal).
 */
async function anitsuRequestWithRetry(url, options = {}) {
    const makeRequest = async () => {
        return axios.get(url, {
            headers: anitsuHeaders(),
            validateStatus: () => true,
            ...options
        });
    };

    let response = await makeRequest();

    if (response.status === 401 || response.status === 403) {
        console.log(`[Anitsu Retry] Got ${response.status}, attempting automatic cookie renewal...`);
        const renewed = await getOrRenewCookieShared();
        if (renewed) {
            console.log('[Anitsu Retry] Cookie renewed, retrying request...');
            response = await makeRequest();
        } else {
            console.warn('[Anitsu Retry] Cookie renewal failed. Session is dead. Forcing logout.');
            await clearSession('cookie renewal failed after 401/403');
            state.io.emit('force_logout', { reason: 'Sessão expirada e não foi possível renovar. Faça login novamente.' });
        }
    }

    return response;
}

// ─── OAuth PKCE Helpers ─────────────────────────────────────────────────────────

function generateCodeVerifier() {
    return crypto.randomBytes(48).toString('base64url');
}

async function generateCodeChallenge(verifier) {
    const hash = crypto.createHash('sha256').update(verifier).digest();
    return hash.toString('base64url');
}

/**
 * Builds the chunked Supabase auth cookie string from a Supabase session object.
 * Replicates exactly what @supabase/ssr does in Next.js.
 */
function buildSupabaseCookieString(sessionData) {
    if (!sessionData.expires_at && sessionData.expires_in) {
        sessionData.expires_at = Math.round(Date.now() / 1000) + sessionData.expires_in;
    }

    const jsonStr = JSON.stringify(sessionData);
    const base64Val = 'base64-' + Buffer.from(jsonStr, 'utf8').toString('base64url');

    const CHUNK_SIZE = 3000;
    const baseName = 'sb-auth-auth-token';
    const chunks = [];
    for (let i = 0; i < Math.ceil(base64Val.length / CHUNK_SIZE); i++) {
        const chunk = base64Val.substring(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        chunks.push(`${baseName}.${i}=${encodeURIComponent(chunk)}`);
    }
    return chunks.join('; ');
}

module.exports = {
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
};
