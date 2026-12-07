const path = require('path');
const fs = require('fs-extra');
const state = require('./state');

const VALID_THEMES = ['default', 'obsidian', 'catppuccin', 'amethyst', 'midnight', 'forest', 'crimson', 'aqua', 'light', 'omarchy'];
const VALID_PLAYERS = ['mpv', 'vlc'];

function isWindowsPath(p) {
    if (!p || typeof p !== 'string') return false;
    return /^[a-zA-Z]:[\\/]/.test(p) || p.includes('\\') || p.toLowerCase().endsWith('.exe');
}

function loadConfig() {
    try {
        const savedConfig = fs.readJsonSync(state.CONFIG_PATH, { throws: false }) || {};

        if (savedConfig.downloadDir && typeof savedConfig.downloadDir === 'string') {
            if (path.isAbsolute(savedConfig.downloadDir) || /^[a-zA-Z]:[\\/]/.test(savedConfig.downloadDir)) {
                const isWinPathOnLinux = process.platform !== 'win32' && /^[a-zA-Z]:[\\/]/.test(savedConfig.downloadDir);
                const isLinuxPathOnWin = process.platform === 'win32' && savedConfig.downloadDir.startsWith('/') && !savedConfig.downloadDir.startsWith('//');
                if (!isWinPathOnLinux && !isLinuxPathOnWin) {
                    state.userDownloadDir = savedConfig.downloadDir;
                } else {
                    state.needsConfigRewrite = true;
                }
            } else {
                state.userDownloadDir = path.resolve(state.APP_DIR, savedConfig.downloadDir);
            }
        }

        if (savedConfig.downloadThreads && Number.isFinite(savedConfig.downloadThreads)) {
            state.defaultDownloadThreads = Math.max(1, Math.min(4, savedConfig.downloadThreads));
        }
        if (savedConfig.downloadConcurrency && Number.isFinite(savedConfig.downloadConcurrency)) {
            state.downloadConcurrency = Math.max(1, Math.min(4, savedConfig.downloadConcurrency));
        }
        if (savedConfig.clearInterval && Number.isFinite(savedConfig.clearInterval)) {
            state.clearCompletedInterval = Math.max(1, Math.min(60, savedConfig.clearInterval));
        }
        if (savedConfig.player && VALID_PLAYERS.includes(savedConfig.player)) {
            state.userPlayer = savedConfig.player;
        }
        if (savedConfig.mpvPath && typeof savedConfig.mpvPath === 'string') {
            if (process.platform !== 'win32' && isWindowsPath(savedConfig.mpvPath)) {
                console.log(`[Config] Detected Windows mpvPath ("${savedConfig.mpvPath}") on Linux — migrating to native mpv.`);
                state.userMpvPath = fs.existsSync('/usr/bin/mpv') ? '/usr/bin/mpv' : 'mpv';
                state.needsConfigRewrite = true;
            } else if (process.platform === 'win32' && savedConfig.mpvPath.startsWith('/')) {
                state.needsConfigRewrite = true;
            } else {
                state.userMpvPath = savedConfig.mpvPath;
            }
        }
        if (savedConfig.vlcPath && typeof savedConfig.vlcPath === 'string') {
            const invalidWinOnLinux = process.platform !== 'win32' && isWindowsPath(savedConfig.vlcPath);
            const invalidLinuxOnWin = process.platform === 'win32' && savedConfig.vlcPath.startsWith('/');
            if (!invalidWinOnLinux && !invalidLinuxOnWin) {
                state.userVlcPath = savedConfig.vlcPath;
            }
        }
        if (savedConfig.theme && typeof savedConfig.theme === 'string') {
            const normalized = savedConfig.theme === 'dracula' ? 'amethyst' : savedConfig.theme;
            state.userTheme = VALID_THEMES.includes(normalized) ? normalized : 'default';
        }
        if (savedConfig.viewMode && (savedConfig.viewMode === 'list' || savedConfig.viewMode === 'grid')) {
            state.userViewMode = savedConfig.viewMode;
        }
        if (savedConfig.catalogMode !== undefined && typeof savedConfig.catalogMode === 'boolean') {
            state.userCatalogMode = savedConfig.catalogMode;
        }
        if (Array.isArray(savedConfig.favorites)) {
            state.userFavorites = savedConfig.favorites;
        }

        console.log(`[Config] Loaded: nuvem="${state.NUVEM_URL}", auth="${state.SUPABASE_URL}", player="${state.userPlayer}", mpv="${state.userMpvPath}", theme="${state.userTheme}", catalogMode=${state.userCatalogMode}`);
    } catch {
        console.log('[Config] No saved settings found, using defaults.');
    }

    fs.ensureDirSync(state.userDownloadDir);
    setupAutoClearTimer();

    if (state.needsConfigRewrite) {
        saveSettingsToConfig();
    }
}

function setupAutoClearTimer() {}

async function saveSettingsToConfig() {
    try {
        const existing = await fs.readJson(state.CONFIG_PATH).catch(() => ({}));

        let dirToSave = state.userDownloadDir;
        if (state.userDownloadDir === state.DOWNLOAD_DIR) {
            dirToSave = './downloads';
        } else if (state.userDownloadDir.startsWith(state.APP_DIR + path.sep)) {
            dirToSave = './' + path.relative(state.APP_DIR, state.userDownloadDir).replace(/\\/g, '/');
        }

        const updated = {
            ...existing,
            downloadDir: dirToSave,
            downloadThreads: state.defaultDownloadThreads,
            downloadConcurrency: state.downloadConcurrency,
            clearInterval: state.clearCompletedInterval,
            player: state.userPlayer,
            mpvPath: state.userMpvPath,
            vlcPath: state.userVlcPath,
            theme: state.userTheme,
            viewMode: state.userViewMode,
            catalogMode: state.userCatalogMode,
            favorites: state.userFavorites
        };
        await fs.writeJson(state.CONFIG_PATH, updated, { spaces: 2 });
        console.log('[Config] Settings saved to anitsu_config.json');
    } catch (e) {
        console.error('[Config] Failed to save settings:', e.message);
    }
}

module.exports = { loadConfig, saveSettingsToConfig, setupAutoClearTimer, VALID_THEMES, VALID_PLAYERS, isWindowsPath };
