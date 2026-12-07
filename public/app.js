import { socket } from './js/socket.js';
import { formatBytes, formatDate, pathBasename, showToast, applyTheme, ensureLeadingSlash, escapeHtml } from './js/utils.js';
import { createTransferCard, handleTransferStatus, clearCompletedTransfers } from './js/transfers.js';
// transfers.js auto-exposes: window.cancelTransfer, window.toggleTransferPause, window.clearSingleTransfer

// UI Elements
const connectModal = document.getElementById('connect-modal');
const workspace = document.getElementById('workspace');
const btnConnect = document.getElementById('btn-connect');
const fileListBody = document.getElementById('file-list-body');
const breadcrumbs = document.getElementById('breadcrumbs');
const btnRefresh = document.getElementById('btn-refresh');
const btnUpload = document.getElementById('btn-upload');
const fileUploader = document.getElementById('file-uploader');
const transferList = document.getElementById('transfer-list');

// File Management UI
const selectAll = document.getElementById('selectAll');
const btnNewFolder = document.getElementById('btn-new-folder');
const btnDlSelected = document.getElementById('btn-dl-selected');
const bulkActions = document.querySelectorAll('.bulk-action');

// Modals
const newFolderModal = document.getElementById('new-folder-modal');
const settingsModal = document.getElementById('settings-modal');
const aboutModal = document.getElementById('about-modal');
const btnSettings = document.getElementById('btn-settings');
const btnAbout = document.getElementById('btn-about');
const btnAboutClose = document.getElementById('btn-about-close');
const inputSettingsDownloadDir = document.getElementById('settings-download-dir');
const inputSettingsDownloadThreads = document.getElementById('settings-download-threads');
const inputSettingsDownloadConcurrency = document.getElementById('settings-download-concurrency');
const inputSettingsMpvPath = document.getElementById('settings-mpv-path');
const inputSettingsTheme = document.getElementById('settings-theme');
const inputSettingsCatalogMode = document.getElementById('settings-catalog-mode');
const catalogFilterBar = document.getElementById('catalog-filter-bar');
const btnClearCompleted = document.getElementById('btn-clear-completed');

let catalogModeEnabled = false;
let allCatalogAnimes = [];
let searchResultsAnimes = [];
let currentCatalogLetter = '';
let currentCatalogGenre = '';
let currentCatalogYear = '';
let currentCatalogSeason = '';
let currentCatalogType = '';
let currentCatalogStatus = '';
let currentCatalogTheme = '';
let currentCatalogDemographic = '';
let currentCatalogSortBy = 'name';
let currentCatalogSortOrder = 'asc';
let catalogRenderLimit = 60;
let activeCatalogAnime = null;
let catalogScrollPosition = 0;
let catalogSavedRenderLimit = 60;

const catalogTranslations = {
    season: {
        'winter': 'Inverno',
        'spring': 'Primavera',
        'summer': 'Verão',
        'fall': 'Outono'
    },
    type: {
        'tv': 'TV',
        'movie': 'Filme',
        'ova': 'OVA',
        'ona': 'ONA',
        'special': 'Especial',
        'music': 'Música'
    },
    status: {
        'finished airing': 'Finalizado',
        'currently airing': 'Lançando',
        'not yet aired': 'Em Breve'
    },
    demographic: {
        'shounen': 'Shounen',
        'shoujo': 'Shoujo',
        'seinen': 'Seinen',
        'josei': 'Josei',
        'kids': 'Infantil'
    },
    sortBy: {
        'name': 'Nome',
        'score': 'Nota'
    },
    sortOrder: {
        'asc': 'Ascendente',
        'desc': 'Descendente'
    }
};

function translateCatalogTerm(category, term) {
    if (!term) return '';
    const key = term.toLowerCase();
    return (catalogTranslations[category] && catalogTranslations[category][key]) || term;
}

function extractFilterOptions() {
    const genres = new Set();
    const years = new Set();
    const seasons = new Set();
    const types = new Set();
    const statuses = new Set();
    const themes = new Set();
    const demographics = new Set();

    const listToExtract = allCatalogAnimes.length > 0 ? allCatalogAnimes : searchResultsAnimes;

    listToExtract.forEach(anime => {
        if (!anime.jikan) return;
        
        if (Array.isArray(anime.jikan.genres)) {
            anime.jikan.genres.forEach(g => {
                if (g.name) genres.add(g.name);
            });
        }
        
        const y = anime.jikan.year || (anime.jikan.aired && anime.jikan.aired.prop && anime.jikan.aired.prop.from && anime.jikan.aired.prop.from.year);
        if (y) {
            years.add(y.toString());
        }
        
        if (anime.jikan.season) {
            seasons.add(anime.jikan.season);
        }
        
        if (anime.jikan.type) {
            types.add(anime.jikan.type);
        }
        
        if (anime.jikan.status) {
            statuses.add(anime.jikan.status);
        }

        if (Array.isArray(anime.jikan.themes)) {
            anime.jikan.themes.forEach(t => {
                if (t.name) themes.add(t.name);
            });
        }

        if (Array.isArray(anime.jikan.demographics)) {
            anime.jikan.demographics.forEach(d => {
                if (d.name) demographics.add(d.name);
            });
        }
    });

    const seasonOrder = ['winter', 'spring', 'summer', 'fall'];
    const sortedSeasons = Array.from(seasons).sort((a, b) => {
        return seasonOrder.indexOf(a.toLowerCase()) - seasonOrder.indexOf(b.toLowerCase());
    });

    return {
        genres: Array.from(genres).sort((a, b) => a.localeCompare(b, 'pt-BR')),
        years: Array.from(years).sort((a, b) => b - a),
        seasons: sortedSeasons,
        types: Array.from(types).sort(),
        statuses: Array.from(statuses).sort(),
        themes: Array.from(themes).sort((a, b) => a.localeCompare(b, 'pt-BR')),
        demographics: Array.from(demographics).sort((a, b) => a.localeCompare(b, 'pt-BR'))
    };
}

function getFilteredCatalogAnimes() {
    let filtered = currentPath.startsWith('search:') ? searchResultsAnimes : allCatalogAnimes;
    
    if (currentCatalogLetter) {
        if (currentCatalogLetter === 'Favoritos') {
            filtered = filtered.filter(anime => isFavorite(`${anime.path}/${anime.name}`));
        } else if (currentCatalogLetter === '#') {
            filtered = filtered.filter(anime => {
                const dispName = getAnimeDisplayName(anime);
                const firstChar = dispName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").charAt(0).toUpperCase();
                return /^[0-9]$/.test(firstChar) || /[^A-Z0-9]/.test(firstChar);
            });
        } else {
            filtered = filtered.filter(anime => {
                const dispName = getAnimeDisplayName(anime);
                const firstChar = dispName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").charAt(0).toUpperCase();
                return firstChar === currentCatalogLetter;
            });
        }
    }
    
    if (currentCatalogGenre) {
        filtered = filtered.filter(anime => anime.jikan && Array.isArray(anime.jikan.genres) && anime.jikan.genres.some(g => g.name === currentCatalogGenre));
    }
    if (currentCatalogYear) {
        filtered = filtered.filter(anime => {
            if (!anime.jikan) return false;
            const y = anime.jikan.year || (anime.jikan.aired && anime.jikan.aired.prop && anime.jikan.aired.prop.from && anime.jikan.aired.prop.from.year);
            return y && y.toString() === currentCatalogYear;
        });
    }
    if (currentCatalogSeason) {
        filtered = filtered.filter(anime => anime.jikan && anime.jikan.season && anime.jikan.season.toLowerCase() === currentCatalogSeason.toLowerCase());
    }
    if (currentCatalogType) {
        filtered = filtered.filter(anime => anime.jikan && anime.jikan.type && anime.jikan.type.toLowerCase() === currentCatalogType.toLowerCase());
    }
    if (currentCatalogStatus) {
        filtered = filtered.filter(anime => anime.jikan && anime.jikan.status && anime.jikan.status.toLowerCase() === currentCatalogStatus.toLowerCase());
    }
    if (currentCatalogTheme) {
        filtered = filtered.filter(anime => anime.jikan && Array.isArray(anime.jikan.themes) && anime.jikan.themes.some(t => t.name === currentCatalogTheme));
    }
    if (currentCatalogDemographic) {
        filtered = filtered.filter(anime => anime.jikan && Array.isArray(anime.jikan.demographics) && anime.jikan.demographics.some(d => d.name === currentCatalogDemographic));
    }
    
    return filtered;
}

function getAnimeDisplayName(anime) {
    if (!anime) return '';
    if (anime.jikan && anime.jikan.title) {
        return anime.jikan.title;
    }
    if (!anime.name) return '';
    return anime.name.replace(/\[.*?\]/g, '').replace(/\s+/g, ' ').trim();
}

function compareCatalogAnimes(a, b) {
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    const pathA = `${a.path || ''}/${a.name || ''}`;
    const pathB = `${b.path || ''}/${b.name || ''}`;
    const isFavA = isFavorite(pathA);
    const isFavB = isFavorite(pathB);
    
    if (isFavA && !isFavB) return -1;
    if (!isFavA && isFavB) return 1;
    
    let result = 0;
    if (currentCatalogSortBy === 'score') {
        const scoreA = a.jikan?.score || 0;
        const scoreB = b.jikan?.score || 0;
        result = scoreA - scoreB;
    } else {
        const nameA = getAnimeDisplayName(a);
        const nameB = getAnimeDisplayName(b);
        result = nameA.localeCompare(nameB, 'pt-BR');
    }
    
    if (currentCatalogSortOrder === 'desc') {
        result = -result;
    }
    
    return result;
}

function getCatalogCardStarHtml(anime) {
    const isFav = isFavorite(`${anime.path}/${anime.name}`);
    const starClass = isFav ? 'fa-solid fa-star fav-active' : 'fa-regular fa-star';
    return `<div class="anime-card-fav-btn" title="${isFav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}"><i class="${starClass}"></i></div>`;
}

function bindCatalogCardStarListener(card, anime) {
    const favBtn = card.querySelector('.anime-card-fav-btn');
    if (favBtn) {
        favBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const animePath = `${anime.path}/${anime.name}`;
            if (isFavorite(animePath)) {
                await removeFavorite(animePath);
            } else {
                await addFavorite(animePath);
            }
            if (currentPath.startsWith('search:')) {
                const isNowFav = isFavorite(animePath);
                favBtn.title = isNowFav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos';
                const starIcon = favBtn.querySelector('i');
                if (starIcon) {
                    starIcon.className = isNowFav ? 'fa-solid fa-star fav-active' : 'fa-regular fa-star';
                }
            } else {
                renderCatalogViewItems();
            }
        });
    }
}

const btnCancelAll = document.getElementById('btn-cancel-all');

const btnQueueStart = document.getElementById('btn-queue-start');
const btnQueuePause = document.getElementById('btn-queue-pause');

let isQueuePausedLocal = true;
const frontendUploadQueue = [];
const folderPlayableCache = {};
let userFavorites = []; // Array of { path, label }

// View Mode (grid / list) — loaded from server via loadSettings()
let currentViewMode = 'list';
const fileGridContainer = document.getElementById('file-grid-container');

async function checkFolderPlayable(folderPath) {
    if (folderPlayableCache[folderPath] !== undefined) {
        return folderPlayableCache[folderPath];
    }
    try {
        const response = await fetch(`/api/list?path=${encodeURIComponent(folderPath)}`);
        const contents = await response.json();
        if (!Array.isArray(contents)) {
            folderPlayableCache[folderPath] = false;
            return false;
        }

        // Check top-level files in this folder only
        const hasVideo = contents.some(child => 
            child.type === 'file' && /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv)$/i.test(child.basename || '')
        );
        folderPlayableCache[folderPath] = hasVideo;
        return hasVideo;
    } catch (e) {
        console.error('Failed to check folder playability:', folderPath, e);
        folderPlayableCache[folderPath] = false;
        return false;
    }
}

let activeUploadsCount = 0;

async function processFrontendUploadQueue() {
    if (isQueuePausedLocal || frontendUploadQueue.length === 0) return;

    while (frontendUploadQueue.length > 0 && !isQueuePausedLocal && activeUploadsCount < 1) {
        const task = frontendUploadQueue.shift();
        activeUploadsCount++;

        _runUploadTask(task).finally(() => {
            activeUploadsCount--;
            processFrontendUploadQueue();
        });
    }
}

async function _runUploadTask(task) {
    try {
        const formData = new FormData();
        formData.append('path', task.path);
        formData.append('size', task.file.size.toString());
        formData.append('file', task.file);

        await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });

        if (currentPath === task.path) {
            setTimeout(() => loadDirectory(currentPath), 1000);
        }
    } catch (e) {
        console.error('Upload failed:', e);
    }
}

let currentPath = '/';
let selectedItems = []; // Array of { path, type }
let currentDisplayItems = []; // Items currently visible (flat tree representation)

let pathHistory = [];
let historyIndex = -1;
let isNavigatingHistory = false;

// Decodes and displays Discord user info in the header
function updateUserProfile(user) {
    const profileName = document.getElementById('user-profile-name');
    const profileAvatar = document.getElementById('user-profile-avatar');
    
    if (user) {
        if (profileName) profileName.textContent = user.username || 'Usuário';
        if (profileAvatar) {
            if (user.avatar) {
                profileAvatar.src = user.avatar;
            } else {
                profileAvatar.src = 'https://cdn.discordapp.com/embed/avatars/0.png';
            }
            profileAvatar.style.display = 'block';
        }
    } else {
        if (profileName) profileName.textContent = 'Usuário';
        if (profileAvatar) {
            profileAvatar.src = 'https://cdn.discordapp.com/embed/avatars/0.png';
            profileAvatar.style.display = 'block';
        }
    }
}

// Show first run modal to choose between Browser and Catalog mode
function showFirstRunModal() {
    const firstRunModal = document.getElementById('first-run-modal');
    if (!firstRunModal) return;
    
    firstRunModal.classList.remove('hidden');
    
    const btnBrowser = document.getElementById('btn-choose-browser');
    const btnCatalog = document.getElementById('btn-choose-catalog');
    
    const handleChoice = async (catalogMode) => {
        try {
            const response = await fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ catalogMode })
            });
            const settingsData = await response.json();
            if (settingsData.success) {
                catalogModeEnabled = catalogMode;
                if (inputSettingsCatalogMode) inputSettingsCatalogMode.checked = catalogMode;
                
                showToast(catalogMode ? 'Modo Catálogo ativado por padrão.' : 'Modo Pasta / Browser ativado por padrão.', 'success', 4000);
                
                if (catalogModeEnabled) {
                    document.getElementById('workspace').classList.add('catalog-mode-active');
                    pathHistory = ['/'];
                    historyIndex = 0;
                    loadCatalogView();
                } else {
                    document.getElementById('workspace').classList.remove('catalog-mode-active');
                    if (catalogFilterBar) catalogFilterBar.classList.add('hidden');
                    if (currentPath === '/') {
                        const sidebar = document.getElementById('directory-tree-sidebar');
                        if (sidebar) sidebar.classList.remove('hidden');
                        initializeDirectoryTree();
                        loadDirectory('/');
                    }
                }
            }
        } catch (e) {
            console.error('Erro ao salvar preferência de inicialização:', e);
        } finally {
            firstRunModal.classList.add('hidden');
        }
    };
    
    if (btnBrowser) {
        btnBrowser.onclick = () => handleChoice(false);
    }
    if (btnCatalog) {
        btnCatalog.onclick = () => handleChoice(true);
    }
}

// Start sequence: Check session instantly and try to navigate without hitting Connect Modal
document.addEventListener('DOMContentLoaded', async () => {
    try {
        const res = await fetch('/api/check-session');
        const data = await res.json();
        if (data.success) {
            onConnectionSuccess(data);
        }
    } catch (e) {
        // Failed -> Let user click connect manually in the modal
    }
});

async function onConnectionSuccess(connData) {
    const user = connData?.user;
    const isFirstRun = connData?.isFirstRun;

    connectModal.classList.add('hidden');
    workspace.classList.remove('hidden');
    
    updateUserProfile(user);
    
    if (isFirstRun) {
        showFirstRunModal();
    }
    
    const sbContainer = document.getElementById('anitsu-search-container');
    if (sbContainer) sbContainer.classList.remove('hidden');
    
    const btnNewFolder = document.getElementById('btn-new-folder');
    if (btnNewFolder) btnNewFolder.style.display = 'none';
    
    const btnUploadObj = document.getElementById('btn-upload');
    if (btnUploadObj) btnUploadObj.style.display = 'none';

    if (anitsuSearchInput) {
        anitsuSearchInput.placeholder = 'Buscar animes...';
        anitsuSearchInput.disabled = false;
    }
    isCatalogReadyLocal = true;

    const data = await loadSettings();
    if (data && data.catalogMode) {
        pathHistory = ['/'];
        historyIndex = 0;
        loadCatalogView();
    } else {
        initializeDirectoryTree(); // Inicializa a árvore de pastas lateral
        loadDirectory('/');
    }
}

// showToast, formatBytes, formatDate, pathBasename imported from ./js/utils.js

let clientMode = 'anitsu';

// Setup Manual Toggle
const btnToggleManual = document.getElementById('btn-toggle-manual');
const manualCookieSection = document.getElementById('manual-cookie-section');
if (btnToggleManual) {
    btnToggleManual.addEventListener('click', () => {
        manualCookieSection.classList.toggle('hidden');
    });
}

// Login via Discord (PKCE OAuth)
const btnAutoLogin = document.getElementById('btn-auto-login');
const oauthStatus = document.getElementById('oauth-status');

let oauthFallbackTimer = null;

function setOAuthWaiting(waiting) {
    const fallback = document.getElementById('oauth-fallback');
    if (oauthFallbackTimer) { clearTimeout(oauthFallbackTimer); oauthFallbackTimer = null; }
    if (waiting) {
        btnAutoLogin.innerHTML = '<i class="fa-brands fa-discord"></i> Abrindo Discord...';
        btnAutoLogin.disabled = true;
        if (oauthStatus) oauthStatus.style.display = 'block';
        // Keep the UI clean for the normal automatic case: only reveal the
        // manual-code fallback if login hasn't completed after 25s
        // (i.e. the browser likely landed on the main site instead).
        if (fallback) {
            fallback.classList.add('hidden');
            oauthFallbackTimer = setTimeout(() => {
                if (btnAutoLogin.disabled) fallback.classList.remove('hidden');
            }, 25000);
        }
    } else {
        btnAutoLogin.innerHTML = '<i class="fa-brands fa-discord"></i> Conectar com o Discord';
        btnAutoLogin.disabled = false;
        if (oauthStatus) oauthStatus.style.display = 'none';
        if (fallback) fallback.classList.add('hidden');
    }
}

function showOAuthFallback() {
    const fallback = document.getElementById('oauth-fallback');
    if (fallback) fallback.classList.remove('hidden');
}

if (btnAutoLogin) {
    btnAutoLogin.addEventListener('click', async () => {
        setOAuthWaiting(true);
        try {
            const response = await fetch('/api/oauth-start', { method: 'POST' });
            const data = await response.json();
            if (!data.success) {
                showToast('Erro ao iniciar login: ' + data.error, 'error');
                setOAuthWaiting(false);
            } else if (data.authorizeUrl) {
                // Keep the waiting state: success means the browser was opened,
                // now we wait for oauth_complete via Socket.IO. Fully automatic
                // when the redirect URL is whitelisted — the user does nothing.
                showToast('Navegador aberto. Complete o login no Discord.', 'success', 4000);
            }
            // Success: browser opened, now we wait for oauth_complete via Socket.IO
        } catch (e) {
            showToast('Não foi possível iniciar o login. Verifique se o servidor está rodando.', 'error');
            setOAuthWaiting(false);
        }
    });
}

// Manual fallback: user landed on the main site (redirect URL not whitelisted)
// and pastes the ?code= URL here to finish login.
const btnOAuthFinish = document.getElementById('btn-oauth-finish');
if (btnOAuthFinish) {
    btnOAuthFinish.addEventListener('click', async () => {
        const field = document.getElementById('oauth-code');
        const code = field ? field.value.trim() : '';
        if (!code) {
            showToast('Cole o código ou a URL de retorno primeiro.', 'error');
            return;
        }
        btnOAuthFinish.disabled = true;
        btnOAuthFinish.innerText = 'Trocando código...';
        try {
            const response = await fetch('/api/oauth-exchange', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code })
            });
            const data = await response.json();
            if (data.success) {
                if (field) field.value = '';
                // Reuse the normal connect path to enter the workspace.
                const conn = await fetch('/api/connect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode: 'anitsu' })
                }).then(r => r.json());
                if (conn.success) {
                    setOAuthWaiting(false);
                    onConnectionSuccess(conn);
                    showToast('Login via Discord concluído! Bem-vindo ao AniGUI.', 'success', 5000);
                } else {
                    showToast('Código trocado mas falhou ao conectar: ' + conn.error, 'error', 6000);
                }
            } else {
                showToast('Falha ao trocar código: ' + data.error, 'error', 6000);
            }
        } catch (e) {
            showToast('Erro ao trocar código.', 'error');
        } finally {
            btnOAuthFinish.disabled = false;
            btnOAuthFinish.innerText = 'Concluir login com código';
        }
    });
}

// Socket.IO: backend notifies us when OAuth completes (or fails)
socket.on('oauth_complete', () => {
    setOAuthWaiting(false);
    fetch('/api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'anitsu' })
    }).then(r => r.json()).then(data => {
        if (data.success) {
            onConnectionSuccess(data);
            showToast('Login via Discord concluído! Bem-vindo ao AniGUI.', 'success', 5000);
        } else {
            showToast('OAuth concluído mas falhou ao conectar: ' + data.error, 'error', 6000);
        }
    }).catch(() => showToast('Erro ao finalizar conexão após login.', 'error'));
});

socket.on('oauth_error', (data) => {
    setOAuthWaiting(false);
    showOAuthFallback();
    showToast('Erro no login Discord: ' + (data.error || 'Erro desconhecido'), 'error', 6000);
});


// ── Logout ────────────────────────────────────────────────────────────
function performLogout(toastMsg = 'Sess\u00e3o encerrada.', toastType = 'success') {
    // Reset UI to login screen
    workspace.classList.add('hidden');
    connectModal.classList.remove('hidden');
    connectModal.classList.remove('hidden');

    // Reset OAuth waiting state if it was pending
    setOAuthWaiting(false);

    // Reset manual cookie field
    const cookieField = document.getElementById('anitsu-cookie');
    if (cookieField) cookieField.value = '';

    isCatalogReadyLocal = false;

    // Reset User Profile UI
    const profileName = document.getElementById('user-profile-name');
    const profileAvatar = document.getElementById('user-profile-avatar');
    if (profileName) profileName.textContent = 'Carregando...';
    if (profileAvatar) profileAvatar.src = 'https://cdn.discordapp.com/embed/avatars/0.png';

    const profileDropdown = document.getElementById('user-profile-dropdown');
    if (profileDropdown) profileDropdown.classList.remove('show');

    showToast(toastMsg, toastType, 5000);
}

const btnLogout = document.getElementById('btn-logout');
if (btnLogout) {
    btnLogout.addEventListener('click', async () => {
        btnLogout.disabled = true;
        try {
            await fetch('/api/logout', { method: 'POST' });
        } catch (_) {}
        btnLogout.disabled = false;
        performLogout('Logout realizado com sucesso.', 'success');
    });
}

// Toggle user profile dropdown
const userProfileTrigger = document.getElementById('user-profile-trigger');
const userProfileDropdown = document.getElementById('user-profile-dropdown');
if (userProfileTrigger && userProfileDropdown) {
    userProfileTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        userProfileDropdown.classList.toggle('show');
    });

    document.addEventListener('click', (e) => {
        if (!userProfileTrigger.contains(e.target) && !userProfileDropdown.contains(e.target)) {
            userProfileDropdown.classList.remove('show');
        }
    });

    // Close dropdown when any item inside it is clicked
    const dropdownItems = userProfileDropdown.querySelectorAll('button, a');
    dropdownItems.forEach(item => {
        item.addEventListener('click', () => {
            userProfileDropdown.classList.remove('show');
        });
    });
}

// Server forces logout (invalid cookie, renewal failed, etc.)
socket.on('force_logout', (data) => {
    const reason = data?.reason || 'Sess\u00e3o inv\u00e1lida. Fa\u00e7a login novamente.';
    performLogout(reason, 'error');
});

// Connect Logic
btnConnect.addEventListener('click', async () => {
    let payload = { mode: 'anitsu' };
    payload.cookie = document.getElementById('anitsu-cookie').value.trim();
    // Allow empty cookie to try loading from saved config

    btnConnect.innerText = 'Conectando...';
    btnConnect.disabled = true;

    try {
        const response = await fetch('/api/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();
        if (data.success) {
            onConnectionSuccess(data);
        } else {
            showToast('Falha na Conexão: ' + data.error, 'error');
        }
    } catch (e) {
        showToast('Erro de Conexão', 'error');
    } finally {
        btnConnect.innerText = 'Conectar Manualmente';
        btnConnect.disabled = false;
    }
});

// --- Search & Metadata (Anime Grid) ---
const anitsuSearchInput = document.getElementById('anitsu-search');
const btnAnitsuSearch = document.getElementById('btn-anitsu-search');
const animeGrid = document.getElementById('anime-grid');
const animeDetailsHeader = document.getElementById('anime-details-header');
const btnDetailFav = document.getElementById('detail-fav-btn');
const btnDetailDownload = document.getElementById('detail-download-btn');
const explorerTable = document.getElementById('explorer-table');

let isCatalogReadyLocal = true;

// Catalog is always ready when served from AniAPI — keep isCatalogReadyLocal = true
socket.on('catalog_ready', (data) => {
    if (anitsuSearchInput) {
        anitsuSearchInput.placeholder = 'Buscar animes...';
        anitsuSearchInput.disabled = false;
    }
    isCatalogReadyLocal = true;
});

// Update catalog loading bar progress from server side API download progress
socket.on('catalog_sync_progress', (data) => {
    const wrapper = document.querySelector('.catalog-loading-wrapper');
    if (wrapper) {
        let barBg = wrapper.querySelector('.catalog-loading-bar-bg');
        let pct = document.getElementById('catalog-loading-percentage');
        
        if (!barBg) {
            barBg = document.createElement('div');
            barBg.className = 'catalog-loading-bar-bg';
            barBg.innerHTML = '<div id="catalog-loading-bar-progress" class="catalog-loading-bar-progress" style="width: 0%;"></div>';
            wrapper.appendChild(barBg);
        }
        
        if (!pct) {
            pct = document.createElement('span');
            pct.id = 'catalog-loading-percentage';
            pct.className = 'catalog-loading-percentage';
            wrapper.appendChild(pct);
        }
        
        const bar = document.getElementById('catalog-loading-bar-progress');
        const txt = document.getElementById('catalog-loading-text');
        
        const percent = data.progress || 0;
        if (bar) bar.style.width = `${percent}%`;
        if (pct) pct.textContent = `${percent}%`;
        if (txt) {
            txt.textContent = `Sincronizando Catálogo... (Página ${data.page} de ${data.total})`;
        }
    }
});

if (btnAnitsuSearch) {
    btnAnitsuSearch.addEventListener('click', () => performSearch(anitsuSearchInput.value));
    anitsuSearchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') performSearch(anitsuSearchInput.value);
    });
}

async function performSearch(query, isHistoryNavigation = false) {
    if (!query || clientMode !== 'anitsu' || !isCatalogReadyLocal) return;

    // Reset filters when searching
    currentCatalogLetter = '';
    currentCatalogGenre = '';
    currentCatalogYear = '';
    currentCatalogSeason = '';
    currentCatalogType = '';
    currentCatalogStatus = '';
    currentCatalogTheme = '';
    currentCatalogDemographic = '';
    renderCatalogFilterBar();

    const ws = document.getElementById('workspace');
    if (ws) {
        ws.classList.add('catalog-mode-active');
        ws.classList.add('catalog-grid-active');
    }

    anitsuSearchInput.blur(); // Remove focus from search input so it does not stay selected

    animeGrid.innerHTML = '<div style="color:var(--text-secondary); width:100%; grid-column: 1 / -1; text-align:center;"><i class="fa-solid fa-spinner fa-spin" style="margin-right:8px;"></i>Buscando no Catálogo...</div>';
    animeGrid.classList.remove('hidden');
    explorerTable.classList.add('hidden');
    animeDetailsHeader.classList.add('hidden');
    if (fileGridContainer) fileGridContainer.classList.add('hidden');

    const searchPath = `search:${query}`;
    currentPath = searchPath;

    if (!isHistoryNavigation) {
        if (historyIndex < pathHistory.length - 1) {
            pathHistory = pathHistory.slice(0, historyIndex + 1);
        }
        if (pathHistory[historyIndex] !== searchPath) {
            pathHistory.push(searchPath);
            historyIndex++;
        }
    }
    updateNavButtons();
    updateBreadcrumbs(true);

    try {
        const res = await fetch(`/api/catalog-search?q=${encodeURIComponent(query)}`);
        const data = await res.json();

        if (res.status !== 200) {
            animeGrid.innerHTML = `<div style="color:var(--danger); width:100%; grid-column: 1 / -1; text-align:center;">${data.error || 'Erro na busca'}</div>`;
            return;
        }

        if (data.animes && data.animes.length > 0) {
            searchResultsAnimes = data.animes || [];
            if (catalogFilterBar) {
                catalogFilterBar.classList.remove('hidden');
                renderCatalogFilterBar();
            }
            renderCatalogViewItems();
        } else {
            searchResultsAnimes = [];
            animeGrid.innerHTML = '<div style="color:var(--text-secondary); width:100%; grid-column: 1 / -1; text-align:center;">Nenhum resultado encontrado.</div>';
        }
    } catch (error) {
        animeGrid.innerHTML = '<div style="color:var(--danger); width:100%; grid-column: 1 / -1; text-align:center;">Erro ao buscar.</div>';
    }
}

/**
 * Render the new local catalog search grid.
 */
function renderCatalogGrid(animes, totalCount, originalQuery) {
    animeGrid.innerHTML = '';
    
    // Add a summary header if we have lots of results
    if (totalCount > 100) {
        const summary = document.createElement('div');
        summary.style = 'grid-column: 1 / -1; color: var(--text-secondary); font-size: 0.9em; margin-bottom: 10px;';
        summary.textContent = `Mostrando ${animes.length > 100 ? 'os primeiros 100 de ' : ''}${totalCount} resultados para "${originalQuery}"`;
        animeGrid.appendChild(summary);
    }

    const cardsToEnrich = [];

    // Only render up to 100 to avoid DOM lag
    const limit = Math.min(animes.length, 100);
    for (let i = 0; i < limit; i++) {
        const anime = animes[i];
        const card = document.createElement('div');
        card.className = 'anime-card';
        card.dataset.name = anime.name; // Keep for finding it later
        card.dataset.path = anime.path;

        const starIcon = getCatalogCardStarHtml(anime);

        // Render with Jikan metadata if available, otherwise show placeholder and queue for enrichment
        if (anime.jikan) {
            const coverUrl = anime.jikan.images?.webp?.large_image_url || anime.jikan.images?.jpg?.large_image_url || anime.jikan.images?.webp?.image_url || anime.jikan.images?.jpg?.image_url || 'https://i.imgur.com/3Kvz1Z5.png';
            const score = anime.jikan.score || '';
            const year = anime.jikan.year || '';
            const typeLabel = anime.jikan.type || '';
            const episodes = anime.jikan.episodes || '';
            const epsText = episodes ? (episodes === 1 ? '1 ep' : `${episodes} eps`) : typeLabel;
            const epsBadge = epsText ? `<div class="anime-card-tag">${escapeHtml(epsText)}</div>` : '';
            const scoreBadge = score ? `<div class="anime-card-score-pill"><i class="fa-solid fa-star"></i> ${escapeHtml(score)}</div>` : '';

            const displayName = anime.jikan.title || anime.name;
            const safeName = escapeHtml(displayName);
            const metaLeft = [year || '', typeLabel || ''].filter(Boolean).join(' · ') || (anime.jikan.status || '');
            card.innerHTML = `
                <div class="anime-card-img-wrapper">
                    <img src="${escapeHtml(coverUrl)}" alt="${safeName}" class="anime-card-img" loading="lazy" decoding="async" onerror="this.src='https://i.imgur.com/3Kvz1Z5.png'">
                    ${scoreBadge}
                    ${epsBadge}
                    ${starIcon}
                </div>
                <div class="anime-card-info">
                    <div class="anime-card-title" title="${safeName}">${safeName}</div>
                    <div class="anime-card-meta">
                        <span>${escapeHtml(metaLeft)}</span>
                    </div>
                </div>
            `;
        } else {
            const safeName = escapeHtml(anime.name);
            card.innerHTML = `
                <div class="anime-card-img-wrapper">
                    <img src="https://i.imgur.com/3Kvz1Z5.png" alt="${safeName}" class="anime-card-img" loading="lazy" decoding="async" style="opacity: 0.45;">
                    ${starIcon}
                </div>
                <div class="anime-card-info">
                    <div class="anime-card-title" title="${safeName}">${safeName}</div>
                    <div class="anime-card-meta">
                        <span>${escapeHtml(anime.path.split('/').pop())}</span>
                    </div>
                </div>
            `;
            cardsToEnrich.push(anime);
        }

        bindCatalogCardStarListener(card, anime);

        card.addEventListener('click', () => {
            activeCatalogAnime = anime;
            // Navigate directly to the actual folder path
            const fullPath = `${anime.path}/${anime.name}`;
            loadDirectory(fullPath);
        });

        animeGrid.appendChild(card);
    }

    // Trigger background enrichment via metadata API for cards without jikan data
    if (cardsToEnrich.length > 0) {
        enrichCatalogCards(cardsToEnrich);
    }
}




function showAnimeDetails(anime) {
    animeDetailsHeader.classList.remove('hidden');
    const coverImgUrl = anime.images?.webp?.large_image_url || anime.images?.jpg?.large_image_url || anime.images?.webp?.image_url || anime.images?.jpg?.image_url || '';
    document.getElementById('detail-cover').src = coverImgUrl;
    const backdropEl = document.getElementById('detail-backdrop');
    if (backdropEl) {
        backdropEl.style.backgroundImage = coverImgUrl ? `url("${coverImgUrl}")` : 'none';
    }
    
    // Configurar o link para o MyAnimeList
    const coverLink = document.getElementById('detail-cover-link');
    if (coverLink) {
        if (anime.url) {
            coverLink.href = anime.url;
            coverLink.style.pointerEvents = 'auto';
            coverLink.title = 'Ver no MyAnimeList';
        } else {
            coverLink.removeAttribute('href');
            coverLink.style.pointerEvents = 'none';
            coverLink.title = '';
        }
    }

    document.getElementById('detail-title').textContent = anime.title || 'Título Desconhecido';
    document.getElementById('detail-jp-title').textContent = anime.title_english || anime.title_japanese || '';
    let statusText = anime.status || 'Desconhecido';
    if (statusText === 'Finished Airing') statusText = 'Finalizado';
    else if (statusText === 'Currently Airing') statusText = 'Lançando';
    else if (statusText.includes('Not yet aired')) statusText = 'Em Breve';
    document.getElementById('detail-status').textContent = statusText;
    document.getElementById('detail-score').textContent = `⭐ ${anime.score || 'N/A'}`;
    document.getElementById('detail-eps').textContent = `📺 ${anime.episodes || '?'} eps`;

    const genresThemesContainer = document.getElementById('detail-genres-themes');
    if (genresThemesContainer) {
        genresThemesContainer.innerHTML = '';
        
        // Gêneros
        if (Array.isArray(anime.genres) && anime.genres.length > 0) {
            anime.genres.forEach(g => {
                if (g.name) {
                    const badge = document.createElement('span');
                    badge.className = 'badge-genre';
                    badge.textContent = g.name;
                    genresThemesContainer.appendChild(badge);
                }
            });
        }

        // Temas
        if (Array.isArray(anime.themes) && anime.themes.length > 0) {
            anime.themes.forEach(t => {
                if (t.name) {
                    const badge = document.createElement('span');
                    badge.className = 'badge-theme';
                    badge.textContent = t.name;
                    genresThemesContainer.appendChild(badge);
                }
            });
        }

        // Demografias
        if (Array.isArray(anime.demographics) && anime.demographics.length > 0) {
            anime.demographics.forEach(d => {
                if (d.name) {
                    const badge = document.createElement('span');
                    badge.className = 'badge-demographic';
                    badge.textContent = translateCatalogTerm('demographic', d.name);
                    genresThemesContainer.appendChild(badge);
                }
            });
        }
    }

    document.getElementById('detail-synopsis').textContent = anime.synopsis || 'Sem sinopse disponível.';
}

// Selection Update Helper
function updateBulkActions() {
    const hasSelection = selectedItems.length > 0;
    bulkActions.forEach(btn => btn.classList.toggle('hidden', !hasSelection));

}

async function loadSettings() {
    try {
        const res = await fetch('/api/settings');
        const data = await res.json();
        inputSettingsDownloadDir.value = data.downloadDir || '';
        if (inputSettingsDownloadThreads) {
            inputSettingsDownloadThreads.value = Math.min(4, data.downloadThreads || 1);
        }
        if (inputSettingsDownloadConcurrency) {
            inputSettingsDownloadConcurrency.value = Math.min(4, data.downloadConcurrency || 2);
        }
        if (inputSettingsMpvPath) {
            inputSettingsMpvPath.value = data.mpvPath || '';
        }
        if (inputSettingsTheme) {
            inputSettingsTheme.value = data.theme || 'default';
        }
        applyTheme(data.theme || 'default');
        updateQueueUI(data.isQueuePaused);

        // Load view mode
        if (data.viewMode === 'list' || data.viewMode === 'grid') {
            currentViewMode = data.viewMode;
            const btnList = document.getElementById('btn-view-list');
            const btnGrid = document.getElementById('btn-view-grid');
            if (currentViewMode === 'grid') {
                btnList.classList.remove('active');
                btnGrid.classList.add('active');
            } else {
                btnList.classList.add('active');
                btnGrid.classList.remove('active');
            }
        }

        // Load favorites
        if (Array.isArray(data.favorites)) {
            userFavorites = data.favorites;
            renderFavorites();
        }

        // Load catalogMode
        if (data.catalogMode !== undefined) {
            catalogModeEnabled = data.catalogMode;
            if (inputSettingsCatalogMode) {
                inputSettingsCatalogMode.checked = catalogModeEnabled;
            }
            if (typeof window.__syncModeSwitcher === 'function') {
                window.__syncModeSwitcher(catalogModeEnabled ? 'catalog' : 'browser');
            }
        }
        if (typeof window.__syncPlayerSettings === 'function') {
            window.__syncPlayerSettings(data);
        }

        return data;
    } catch (e) { }
}

function updateQueueUI(isPaused) {
    isQueuePausedLocal = isPaused;
    if (isPaused) {
        btnQueueStart.classList.remove('hidden');
        btnQueuePause.classList.add('hidden');
    } else {
        btnQueueStart.classList.add('hidden');
        btnQueuePause.classList.remove('hidden');
        processFrontendUploadQueue();
    }
}
// Expose for socket.js queue_update handler
window.updateQueueUI = updateQueueUI;

// Load Directory
async function loadDirectory(path) {
    if (typeof window.__hideExtraViews === 'function') window.__hideExtraViews();
    // Salvar posição do scroll ao sair do catálogo
    if (currentPath === '/' && catalogModeEnabled && path !== '/') {
        const scrollContainer = document.querySelector('.directory-content-scroll');
        if (scrollContainer) {
            catalogScrollPosition = scrollContainer.scrollTop;
            catalogSavedRenderLimit = catalogRenderLimit;
        }
    }

    if (path === '/' && catalogModeEnabled) {
        currentPath = '/';
        if (anitsuSearchInput) {
            anitsuSearchInput.value = '';
        }
        
        if (!isNavigatingHistory) {
            if (historyIndex < pathHistory.length - 1) {
                pathHistory = pathHistory.slice(0, historyIndex + 1);
            }
            if (pathHistory[historyIndex] !== '/') {
                pathHistory.push('/');
                historyIndex++;
            }
            // Clique explícito no catálogo deve voltar para "Todos", resetar o limite e rolar para o topo
            currentCatalogLetter = '';
            catalogScrollPosition = 0;
            catalogSavedRenderLimit = 60;
            catalogRenderLimit = 60;
            
            const scrollContainer = document.querySelector('.directory-content-scroll');
            if (scrollContainer) {
                scrollContainer.scrollTop = 0;
            }
        }
        isNavigatingHistory = false;
        
        loadCatalogView();
        return;
    }

    if (path.startsWith('search:')) {
        const query = path.substring(7);
        isNavigatingHistory = true;
        await performSearch(query, true);
        isNavigatingHistory = false;
        return;
    }

    currentPath = path;

    const ws = document.getElementById('workspace');
    if (ws) {
        if (catalogModeEnabled) {
            ws.classList.add('catalog-mode-active');
        } else {
            ws.classList.remove('catalog-mode-active');
        }
        ws.classList.remove('catalog-grid-active');
    }
    if (catalogFilterBar) catalogFilterBar.classList.add('hidden');

    if (animeGrid) animeGrid.classList.add('hidden');
    if (explorerTable) explorerTable.classList.remove('hidden');
    
    // Oculta o banner de detalhes de anime ao carregar um diretório de arquivos comum
    if (animeDetailsHeader) {
        animeDetailsHeader.classList.add('hidden');
    }

    if (catalogModeEnabled && allCatalogAnimes.length > 0) {
        const matchedAnime = allCatalogAnimes.find(anime => {
            const fullAnimePath = ensureLeadingSlash(`${anime.path}/${anime.name}`);
            const cleanPath = ensureLeadingSlash(path);
            return cleanPath === fullAnimePath || cleanPath.startsWith(fullAnimePath + '/');
        });
        if (matchedAnime) {
            activeCatalogAnime = matchedAnime;
        } else {
            activeCatalogAnime = null;
        }
    } else {
        if (activeCatalogAnime) {
            const fullAnimePath = ensureLeadingSlash(`${activeCatalogAnime.path}/${activeCatalogAnime.name}`);
            const cleanPath = ensureLeadingSlash(path);
            if (cleanPath !== fullAnimePath && !cleanPath.startsWith(fullAnimePath + '/')) {
                activeCatalogAnime = null;
            }
        }
    }

    if (!isNavigatingHistory) {
        if (historyIndex < pathHistory.length - 1) {
            pathHistory = pathHistory.slice(0, historyIndex + 1);
        }
        if (pathHistory[historyIndex] !== path) {
            pathHistory.push(path);
            historyIndex++;
        }
    }
    isNavigatingHistory = false;
    updateNavButtons();

    updateBreadcrumbs(false);
    fileListBody.innerHTML = '<tr><td colspan="5" style="text-align:center;"><i class="fa-solid fa-spinner fa-spin" style="margin-right:8px;"></i>Carregando...</td></tr>';

    const panelSplit = document.querySelector('.panel-content-split');
    if (panelSplit) panelSplit.classList.add('loading-state');

    try {
        const cleanPath = path.startsWith('search:') ? path.substring(7) : path;
        const endpoint = `/api/list?path=${encodeURIComponent(cleanPath)}`;
        const response = await fetch(endpoint);
        const data = await response.json();
        
        const results = data;

        // Convert base folder into flat tree view layer 0
        currentDisplayItems = results.map(item => ({
            ...item,
            depth: 0,
            isExpanded: false
        }));

        // Reset Selection on new dir load
        selectedItems = [];
        selectAll.checked = false;
        updateBulkActions();

        renderFileList();

        // Sincronizar seleção na árvore lateral esquerda
        syncTreeSelection(path);

        // Exibir detalhes se o caminho for de um anime do catálogo
        const handleDetails = () => {
            let matchedAnime = allCatalogAnimes.find(anime => {
                const fullAnimePath = ensureLeadingSlash(`${anime.path}/${anime.name}`);
                const cleanPath = ensureLeadingSlash(path);
                return cleanPath === fullAnimePath || cleanPath.startsWith(fullAnimePath + '/');
            });
            if (!matchedAnime && activeCatalogAnime) {
                const fullAnimePath = ensureLeadingSlash(`${activeCatalogAnime.path}/${activeCatalogAnime.name}`);
                const cleanPath = ensureLeadingSlash(path);
                if (cleanPath === fullAnimePath || cleanPath.startsWith(fullAnimePath + '/')) {
                    matchedAnime = activeCatalogAnime;
                }
            }
            if (matchedAnime) {
                activeCatalogAnime = matchedAnime;
                const fullAnimePath = ensureLeadingSlash(`${matchedAnime.path}/${matchedAnime.name}`);
                updateDetailFavButton(fullAnimePath);
                updateBreadcrumbs(false);
                if (ensureLeadingSlash(path) === fullAnimePath) {
                    if (matchedAnime.jikan) {
                        showAnimeDetails(matchedAnime.jikan);
                    } else {
                        // Exibir banner com dados de fallback/placeholder
                        const placeholderJikan = {
                            title: matchedAnime.name,
                            title_japanese: '',
                            status: 'Sem metadados',
                            score: 'N/A',
                            episodes: '?',
                            synopsis: 'Carregando metadados no background...'
                        };
                        showAnimeDetails(placeholderJikan);

                        // Buscar metadados no background e atualizar
                        fetch(`/api/metadata?name=${encodeURIComponent(matchedAnime.name)}&path=${encodeURIComponent(matchedAnime.path)}`)
                            .then(res => res.json())
                            .then(data => {
                                if (data && data.data && data.data[0]) {
                                    matchedAnime.jikan = data.data[0];
                                    if (currentPath === path) {
                                        showAnimeDetails(matchedAnime.jikan);
                                    }
                                } else {
                                    if (currentPath === path) {
                                        document.getElementById('detail-synopsis').textContent = 'Nenhuma informação encontrada automaticamente.';
                                    }
                                }
                            }).catch(err => {
                                console.error(err);
                                if (currentPath === path) {
                                    document.getElementById('detail-synopsis').textContent = 'Falha ao buscar informações automaticamente.';
                                }
                            });
                    }
                }
            } else {
                activeCatalogAnime = null;
            }
        };

        if (allCatalogAnimes.length > 0) {
            handleDetails();
        } else if (catalogModeEnabled) {
            fetch('/api/catalog')
                .then(res => res.json())
                .then(data => {
                    allCatalogAnimes = data.animes || [];
                    allCatalogAnimes.sort(compareCatalogAnimes);
                    handleDetails();
                })
                .catch(err => console.error('[Catalog] Error pre-fetching catalog:', err));
        }
    } catch (e) {
        fileListBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:red;">Falha ao carregar diretório</td></tr>';
    } finally {
        const panelSplit = document.querySelector('.panel-content-split');
        if (panelSplit) panelSplit.classList.remove('loading-state');
    }
}

// ============================================================================
// WINDOWS EXPLORER DIRECTORY TREE SIDEBAR
// ============================================================================

function initializeDirectoryTree() {
    const treeContainer = document.getElementById('directory-tree');
    if (!treeContainer) return;
    treeContainer.innerHTML = '';

    // Cria o nó raiz
    const rootNode = createTreeNodeElement('/', 'Root');
    treeContainer.appendChild(rootNode);

    // Expandir o nó raiz por padrão
    expandTreeNode(rootNode);
}

function createTreeNodeElement(path, label) {
    const node = document.createElement('div');
    node.className = 'tree-node';
    node.dataset.path = path;

    const content = document.createElement('div');
    content.className = 'tree-node-content';
    content.dataset.path = path;
    content.title = label; // Mostra o nome completo ao passar o mouse
    
    if (path === currentPath) {
        content.classList.add('active');
    }

    const caret = document.createElement('i');
    caret.className = 'fa-solid fa-caret-right tree-caret mr-5';
    
    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-folder file-folder mr-5';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'tree-label';
    labelSpan.textContent = label;

    content.appendChild(caret);
    content.appendChild(icon);
    content.appendChild(labelSpan);

    const childrenContainer = document.createElement('div');
    childrenContainer.className = 'tree-node-children hidden';
    childrenContainer.style.paddingLeft = '15px';

    node.appendChild(content);
    node.appendChild(childrenContainer);

    // Eventos
    caret.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTreeNode(node);
    });

    content.addEventListener('click', (e) => {
        e.stopPropagation();
        if (path === '/') {
            collapseAllTreeNodes();
        }
        if (content.classList.contains('active')) {
            if (path !== '/') {
                toggleTreeNode(node);
            }
        } else {
            loadDirectory(path);
        }
    });

    // Clique direito na sidebar (árvore de pastas)
    content.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();

        // Determina se a pasta fica na raiz ou é a própria raiz
        let isFolderInRoot = false;
        if (path === '/') {
            isFolderInRoot = true;
        } else {
            const lastSlashIdx = path.lastIndexOf('/');
            const parentPath = lastSlashIdx <= 0 ? '/' : path.substring(0, lastSlashIdx);
            if (parentPath === '/') {
                isFolderInRoot = true;
            }
        }

        selectedItems = [{ path: path, type: 'directory' }];

        // Limpa as seleções da tabela do meio
        const cbs = document.querySelectorAll('.row-cb');
        cbs.forEach(checkbox => checkbox.checked = false);
        const rows = fileListBody.querySelectorAll('tr');
        rows.forEach(r => r.classList.remove('selected'));
        if (selectAll) selectAll.checked = false;
        updateBulkActions();

        const ctxMenu = document.getElementById('context-menu');
        ctxMenu.classList.remove('hidden');

        // Sempre mostra a opção "Open" para pastas na barra lateral
        ctxOpen.classList.remove('hidden');

        if (isFolderInRoot) {
            ctxPlay.classList.add('hidden');
            ctxDownload.classList.add('hidden');
        } else {
            ctxDownload.classList.remove('hidden');

            const isPlayableFolder = folderPlayableCache[path] === true;
            const isPlayable = isPlayableFolder;

            if (isPlayable) {
                ctxPlay.classList.remove('hidden');
            } else {
                ctxPlay.classList.add('hidden');

                if (folderPlayableCache[path] === undefined) {
                    checkFolderPlayable(path).then((hasVideos) => {
                        if (hasVideos) {
                            if (selectedItems.length === 1 && selectedItems[0].path === path && !ctxMenu.classList.contains('hidden')) {
                                ctxPlay.classList.remove('hidden');
                            }
                        }
                    });
                }
            }
        }

        // Show/hide favorites options
        updateFavoriteContextMenu(path, 'directory', isFolderInRoot);

        let x = e.pageX;
        let y = e.pageY;

        setTimeout(() => {
            const rect = ctxMenu.getBoundingClientRect();
            if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width;
            if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height;

            ctxMenu.style.left = `${x}px`;
            ctxMenu.style.top = `${y}px`;
        }, 0);
    });

    return node;
}

async function toggleTreeNode(node) {
    const childrenContainer = node.querySelector('.tree-node-children');
    const caret = node.querySelector('.tree-caret');
    
    if (childrenContainer.classList.contains('hidden')) {
        await expandTreeNode(node);
    } else {
        childrenContainer.classList.add('hidden');
        caret.classList.remove('expanded');
    }
}

async function expandTreeNode(node) {
    const childrenContainer = node.querySelector('.tree-node-children');
    const caret = node.querySelector('.tree-caret');
    const path = node.dataset.path;

    if (node.dataset.loaded === 'true') {
        childrenContainer.classList.remove('hidden');
        caret.classList.add('expanded');
        return;
    }

    caret.className = 'fa-solid fa-spinner fa-spin tree-caret mr-5';

    try {
        const response = await fetch(`/api/list?path=${encodeURIComponent(path)}`);
        const data = await response.json();
        
        const subfolders = data.filter(item => item.type === 'directory');

        childrenContainer.innerHTML = '';
        if (subfolders.length > 0) {
            subfolders.forEach(folder => {
                const childNode = createTreeNodeElement(folder.filename, folder.basename);
                childrenContainer.appendChild(childNode);
            });
            caret.className = 'fa-solid fa-caret-right tree-caret mr-5 expanded';
        } else {
            caret.className = 'fa-solid fa-caret-right tree-caret mr-5';
            caret.style.visibility = 'hidden';
        }

        childrenContainer.classList.remove('hidden');
        node.dataset.loaded = 'true';
    } catch (e) {
        console.error('Failed to load subfolders for tree node', path, e);
        caret.className = 'fa-solid fa-caret-right tree-caret mr-5';
    }
}

function collapseAllTreeNodes() {
    const treeContainer = document.getElementById('directory-tree');
    if (!treeContainer) return;

    const nodes = treeContainer.querySelectorAll('.tree-node');
    nodes.forEach(node => {
        const path = node.dataset.path;
        if (path === '/') return;

        const childrenContainer = node.querySelector('.tree-node-children');
        const caret = node.querySelector('.tree-caret');

        if (childrenContainer) {
            childrenContainer.classList.add('hidden');
        }
        if (caret) {
            caret.classList.remove('expanded');
        }
    });
}
// Expose for inline onclick handlers in breadcrumbs HTML
window.collapseAllTreeNodes = collapseAllTreeNodes;
window.loadDirectory = loadDirectory;


async function syncTreeSelection(path) {
    const activeNodes = document.querySelectorAll('.tree-node-content.active');
    activeNodes.forEach(el => el.classList.remove('active'));


    const treeContainer = document.getElementById('directory-tree');
    if (!treeContainer) return;

    if (path === '/') {
        collapseAllTreeNodes();
    }

    if (path.startsWith('search:')) return;

    const segments = ['/'];
    if (path !== '/') {
        const parts = path.split('/').filter(p => p);
        let current = '';
        parts.forEach(part => {
            current += '/' + part;
            segments.push(current);
        });
    }

    let currentNode = treeContainer.querySelector(`.tree-node[data-path="/"]`);
    if (!currentNode) return;

    for (let i = 0; i < segments.length; i++) {
        const currentSegmentPath = segments[i];
        
        if (currentNode.dataset.path === currentSegmentPath) {
            if (i === segments.length - 1) {
                const contentEl = currentNode.querySelector('.tree-node-content');
                if (contentEl) {
                    contentEl.classList.add('active');
                    contentEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
                break;
            }

            const childrenContainer = currentNode.querySelector('.tree-node-children');
            if (childrenContainer.classList.contains('hidden') || currentNode.dataset.loaded !== 'true') {
                await expandTreeNode(currentNode);
            }

            const nextSegmentPath = segments[i + 1];
            const escapedPath = nextSegmentPath.replace(/"/g, '\\"');
            const nextNode = childrenContainer.querySelector(`.tree-node[data-path="${escapedPath}"]`);
            if (nextNode) {
                currentNode = nextNode;
            } else {
                break;
            }
        }
    }
}

function renderFileList() {
    if (animeGrid && !animeGrid.classList.contains('hidden')) {
        if (explorerTable) explorerTable.classList.add('hidden');
        if (fileGridContainer) fileGridContainer.classList.add('hidden');
        return;
    }

    if (currentViewMode === 'grid') {
        explorerTable.classList.add('hidden');
        fileGridContainer.classList.remove('hidden');
        renderFileGrid();
    } else {
        explorerTable.classList.remove('hidden');
        fileGridContainer.classList.add('hidden');
        renderFileListTable();
    }
    updateExplorerFooter();
}

function renderFileGrid() {
    fileGridContainer.innerHTML = '';

    let lastCheckedIndex = null;
    currentDisplayItems.forEach((item, index) => {
        const card = document.createElement('div');
        card.className = 'file-grid-item';
        card.dataset.filename = item.filename;
        card.title = item.basename;

        // Check if already selected
        const isSelected = selectedItems.some(si => si.path === item.filename);
        if (isSelected) card.classList.add('selected');

        // Checkbox
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'grid-checkbox row-cb';
        cb.checked = isSelected;

        cb.addEventListener('click', (e) => {
            e.stopPropagation();
            if (e.shiftKey && lastCheckedIndex !== null) {
                const allCbs = fileGridContainer.querySelectorAll('.row-cb');
                const start = Math.min(lastCheckedIndex, index);
                const end = Math.max(lastCheckedIndex, index);
                const isChecked = cb.checked;
                for (let i = start; i <= end; i++) {
                    if (i === index) continue;
                    if (allCbs[i].checked !== isChecked) {
                        allCbs[i].checked = isChecked;
                        allCbs[i].dispatchEvent(new Event('change'));
                    }
                }
            }
            lastCheckedIndex = index;
        });

        cb.addEventListener('change', (e) => {
            const checked = e.target.checked;
            card.classList.toggle('selected', checked);
            if (checked) {
                if (!selectedItems.some(si => si.path === item.filename)) {
                    selectedItems.push({ path: item.filename, type: item.type });
                }
            } else {
                selectedItems = selectedItems.filter(si => si.path !== item.filename);
            }
            updateBulkActions();
            const visibleSelected = selectedItems.filter(si => currentDisplayItems.some(di => di.filename === si.path));
            selectAll.checked = (visibleSelected.length === currentDisplayItems.length && currentDisplayItems.length > 0);
        });

        card.appendChild(cb);

        // Icon
        let iconClass = 'fa-solid fa-file file-generic';
        if (item.type === 'directory') {
            iconClass = 'fa-solid fa-folder file-folder';
        } else {
            const VIDEO_EXT = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv|ogm|ogv)$/i;
            const SUB_EXT = /\.(ass|srt|vtt|ssa|sub)$/i;
            if (VIDEO_EXT.test(item.basename || '')) {
                iconClass = 'fa-solid fa-file-video file-video';
            } else if (SUB_EXT.test(item.basename || '')) {
                iconClass = 'fa-solid fa-file-signature file-subtitle';
            }
        }

        const iconEl = document.createElement('i');
        iconEl.className = `file-grid-icon ${iconClass}`;
        card.appendChild(iconEl);

        // Name
        const nameEl = document.createElement('div');
        nameEl.className = 'file-grid-name';
        nameEl.textContent = item.basename;
        card.appendChild(nameEl);

        // Bottom Row Wrapper
        const bottomRowEl = document.createElement('div');
        bottomRowEl.className = 'file-grid-bottom-row';

        // Actions (left side)
        const actionsEl = document.createElement('div');
        actionsEl.className = 'file-grid-actions';

        const isVideo = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv)$/i.test(item.basename || '');
        const isFolderInRoot = item.type === 'directory' && currentPath === '/';
        const isPlayableFolder = item.type === 'directory' && (item.isLeafWithVideos || folderPlayableCache[item.filename] === true);

        if ((isVideo || isPlayableFolder) && !isFolderInRoot) {
            const btnPlay = document.createElement('button');
            btnPlay.className = 'btn-grid-action text-success';
            btnPlay.innerHTML = '<i class="fa-solid fa-play"></i>';
            btnPlay.title = item.type === 'directory' ? 'Reproduzir todos os vídeos' : 'Reproduzir no MPV';
            btnPlay.addEventListener('click', (e) => { e.stopPropagation(); startStream(item.filename, item.type); });
            actionsEl.appendChild(btnPlay);
        }

        if (item.type === 'file' || !isFolderInRoot) {
            const btnDl = document.createElement('button');
            btnDl.className = 'btn-grid-action';
            btnDl.innerHTML = '<i class="fa-solid fa-download"></i>';
            btnDl.title = 'Download';
            if (item.type === 'file') {
                btnDl.addEventListener('click', (e) => { e.stopPropagation(); startDownload(item.filename, item.size); });
            } else {
                btnDl.addEventListener('click', (e) => { e.stopPropagation(); startFolderDownload(item.filename); });
            }
            actionsEl.appendChild(btnDl);
        }
        bottomRowEl.appendChild(actionsEl);

        // Size (right side)
        const metaEl = document.createElement('div');
        metaEl.className = 'file-grid-meta';
        if (item.type === 'directory') {
            metaEl.textContent = item.sizeCalculated ? formatBytes(item.size) : 'Pasta';
        } else {
            metaEl.textContent = formatBytes(item.size);
        }
        bottomRowEl.appendChild(metaEl);

        card.appendChild(bottomRowEl);

        // Click to open directory / toggle selection
        card.addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.closest('button')) return;
            if (item.type === 'directory') {
                loadDirectory(item.filename);
            } else {
                // Toggle checkbox on click
                cb.checked = !cb.checked;
                cb.dispatchEvent(new Event('change'));
            }
        });

        card.addEventListener('dblclick', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.closest('button')) return;
            if (item.type === 'directory') {
                loadDirectory(item.filename);
            }
        });

        // Context menu — same logic as list view
        card.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const isFolderInRoot = item.type === 'directory' && currentPath === '/';

            if (!selectedItems.some(si => si.path === item.filename)) {
                selectedItems = [{ path: item.filename, type: item.type }];
                const allCbs = fileGridContainer.querySelectorAll('.row-cb');
                allCbs.forEach(checkbox => checkbox.checked = false);
                cb.checked = true;
                fileGridContainer.querySelectorAll('.file-grid-item').forEach(c => c.classList.remove('selected'));
                card.classList.add('selected');
                updateBulkActions();
            }

            const ctxMenu = document.getElementById('context-menu');
            ctxMenu.classList.remove('hidden');

            if (item.type === 'directory') {
                ctxOpen.classList.remove('hidden');
                if (isFolderInRoot) {
                    ctxPlay.classList.add('hidden');
                    ctxDownload.classList.add('hidden');
                } else {
                    ctxDownload.classList.remove('hidden');
                    const isPlayableFolder = item.isLeafWithVideos || folderPlayableCache[item.filename] === true;
                    if (isPlayableFolder) {
                        ctxPlay.classList.remove('hidden');
                    } else {
                        ctxPlay.classList.add('hidden');
                        if (folderPlayableCache[item.filename] === undefined) {
                            checkFolderPlayable(item.filename).then((hasVideos) => {
                                if (hasVideos && selectedItems.length === 1 && selectedItems[0].path === item.filename && !ctxMenu.classList.contains('hidden')) {
                                    ctxPlay.classList.remove('hidden');
                                }
                            });
                        }
                    }
                }
            } else {
                ctxOpen.classList.add('hidden');
                ctxDownload.classList.remove('hidden');
                if (isVideo) {
                    ctxPlay.classList.remove('hidden');
                } else {
                    ctxPlay.classList.add('hidden');
                }
            }

            updateFavoriteContextMenu(item.filename, item.type, isFolderInRoot);

            let x = e.pageX;
            let y = e.pageY;
            setTimeout(() => {
                const rect = ctxMenu.getBoundingClientRect();
                if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width;
                if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height;
                ctxMenu.style.left = `${x}px`;
                ctxMenu.style.top = `${y}px`;
            }, 0);
        });

        fileGridContainer.appendChild(card);
    });

    if (currentDisplayItems.length === 0) {
        fileGridContainer.innerHTML = '<div class="file-grid-empty">Nenhum item encontrado</div>';
    }

    const visibleSelected = selectedItems.filter(si => currentDisplayItems.some(di => di.filename === si.path));
    selectAll.checked = (visibleSelected.length === currentDisplayItems.length && currentDisplayItems.length > 0);
}

function renderFileListTable() {
    fileListBody.innerHTML = '';

    let lastCheckedIndex = null;
    currentDisplayItems.forEach((item, index) => {
        const tr = document.createElement('tr');
        tr.dataset.filename = item.filename;

        // Shift+click em qualquer lugar da linha para alternar seleção
        tr.addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.closest('button') || e.target.closest('.item-name') || e.target.closest('.fa-calculator')) return;
            if (!e.shiftKey) return; // Só seleciona via shift+click na linha
            
            const mouseEvent = new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: e.shiftKey });
            cb.dispatchEvent(mouseEvent);
        });

        // Checkbox cell
        const tdCheck = document.createElement('td');
        tdCheck.className = 'col-check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'row-cb';
        const isSelected = selectedItems.some(si => si.path === item.filename);
        cb.checked = isSelected;
        
        if (isSelected) {
            tr.classList.add('selected');
        }

        cb.addEventListener('click', (e) => {
            if (e.shiftKey && lastCheckedIndex !== null) {
                const allCbs = document.querySelectorAll('.row-cb');
                const start = Math.min(lastCheckedIndex, index);
                const end = Math.max(lastCheckedIndex, index);
                
                const isChecked = cb.checked;
                
                for (let i = start; i <= end; i++) {
                    if (i === index) continue;
                    if (allCbs[i].checked !== isChecked) {
                        allCbs[i].checked = isChecked;
                        allCbs[i].dispatchEvent(new Event('change'));
                    }
                }
            }
            lastCheckedIndex = index;
        });

        cb.addEventListener('change', (e) => {
            const checked = e.target.checked;
            tr.classList.toggle('selected', checked);
            
            if (checked) {
                if (!selectedItems.some(si => si.path === item.filename)) {
                    selectedItems.push({ path: item.filename, type: item.type });
                }
            } else {
                selectedItems = selectedItems.filter(si => si.path !== item.filename);
            }
            updateBulkActions();

            const visibleSelected = selectedItems.filter(si => currentDisplayItems.some(di => di.filename === si.path));
            selectAll.checked = (visibleSelected.length === currentDisplayItems.length && currentDisplayItems.length > 0);
        });
        tdCheck.appendChild(cb);

        // Icon dynamic logic
        let iconClass = 'fa-solid fa-file file-generic';
        const VIDEO_EXT = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv|ogm|ogv)$/i;
        const AUDIO_EXT = /\.(mp3|flac|ogg|opus|m4a|wav|aac|alac)$/i;
        const SUB_EXT = /\.(ass|srt|vtt|ssa|sub)$/i;
        const CBZ_EXT = /\.cbz$/i;

        if (item.type === 'directory') {
            iconClass = 'fa-solid fa-folder file-folder';
        } else if (VIDEO_EXT.test(item.basename || '')) {
            iconClass = 'fa-solid fa-file-video file-video';
        } else if (AUDIO_EXT.test(item.basename || '')) {
            iconClass = 'fa-solid fa-file-audio file-video';
        } else if (CBZ_EXT.test(item.basename || '')) {
            iconClass = 'fa-solid fa-book-open file-subtitle';
        } else if (SUB_EXT.test(item.basename || '')) {
            iconClass = 'fa-solid fa-file-signature file-subtitle';
        }

        // Name cell
        const tdName = document.createElement('td');
        const safeBase = escapeHtml(item.basename);
        tdName.innerHTML = `<div class="flex" style="align-items: center;">
            <i class="file-icon ${iconClass} mr-10" style="font-size: 1.15rem;"></i> 
            <span class="item-name" title="${safeBase}" style="cursor: pointer; font-weight: 500;">${safeBase}</span>
        </div>`;

        const isMediaFile = item.type === 'file' && (VIDEO_EXT.test(item.basename || '') || AUDIO_EXT.test(item.basename || ''));
        const isCbzFile = item.type === 'file' && CBZ_EXT.test(item.basename || '');

        if (item.type === 'directory') {
            tdName.querySelector('.item-name').addEventListener('click', () => loadDirectory(item.filename));
            tr.addEventListener('dblclick', () => loadDirectory(item.filename));
            tr.style.cursor = 'pointer';
        } else if (isCbzFile) {
            tdName.querySelector('.item-name').addEventListener('click', () => window.openCbzReader && window.openCbzReader(item.filename));
            tr.addEventListener('dblclick', () => window.openCbzReader && window.openCbzReader(item.filename));
            tr.style.cursor = 'pointer';
        } else if (isMediaFile) {
            tr.addEventListener('dblclick', () => startStream(item.filename, 'file'));
            tr.style.cursor = 'pointer';
        }

        // Size cell
        const tdSize = document.createElement('td');
        if (item.type === 'directory') {
            tdSize.innerText = item.sizeCalculated ? formatBytes(item.size) : '\u2014';
            tdSize.className = item.sizeCalculated ? '' : 'text-secondary';
        } else {
            tdSize.innerText = formatBytes(item.size);
        }

        // Date cell
        const tdDate = document.createElement('td');
        tdDate.innerText = formatDate(item.lastmod);

        // Action cell
        const tdAction = document.createElement('td');
        tdAction.className = 'flex gap-5';

        // Play / Read button
        const isVideo = isMediaFile;
        const isFolderInRoot = item.type === 'directory' && currentPath === '/';
        const isPlayableFolder = item.type === 'directory' && (item.isLeafWithVideos || folderPlayableCache[item.filename] === true);
        if (isCbzFile) {
            const btnRead = document.createElement('button');
            btnRead.className = 'btn-action text-primary';
            btnRead.innerHTML = '<i class="fa-solid fa-book-open"></i> Ler';
            btnRead.title = 'Abrir no leitor de mangá (.cbz)';
            btnRead.addEventListener('click', () => window.openCbzReader && window.openCbzReader(item.filename));
            tdAction.appendChild(btnRead);
        } else if ((isVideo || isPlayableFolder) && !isFolderInRoot) {
            const btnPlay = document.createElement('button');
            btnPlay.className = 'btn-action text-success';
            btnPlay.innerHTML = '<i class="fa-solid fa-play"></i> Reproduzir';
            btnPlay.title = item.type === 'directory' ? 'Reproduzir todos os arquivos de mídia da pasta' : 'Reproduzir no Player';
            btnPlay.addEventListener('click', () => startStream(item.filename, item.type));
            tdAction.appendChild(btnPlay);
        }

        const btnDl = document.createElement('button');
        btnDl.className = 'btn-action';
        btnDl.innerHTML = '<i class="fa-solid fa-download"></i> Download';
        btnDl.title = item.type === 'file' ? 'Baixar arquivo' : 'Baixar pasta';

        if (item.type === 'file') {
            btnDl.addEventListener('click', () => startDownload(item.filename, item.size));
        } else {
            btnDl.addEventListener('click', () => startFolderDownload(item.filename));
        }
        tdAction.appendChild(btnDl);

        // Context Menu Event
        tr.addEventListener('contextmenu', (e) => {
            e.preventDefault();

            const isFolderInRoot = item.type === 'directory' && currentPath === '/';
            
            if (!selectedItems.some(si => si.path === item.filename)) {
                selectedItems = [{ path: item.filename, type: item.type }];
                const cbs = document.querySelectorAll('.row-cb');
                cbs.forEach(checkbox => checkbox.checked = false);
                cb.checked = true;
                
                const rows = fileListBody.querySelectorAll('tr');
                rows.forEach(r => r.classList.remove('selected'));
                tr.classList.add('selected');
                
                updateBulkActions();
            }

            const ctxMenu = document.getElementById('context-menu');
            ctxMenu.classList.remove('hidden');

            if (item.type === 'directory') {
                // Sempre mostra "Open" para diretórios
                ctxOpen.classList.remove('hidden');

                if (isFolderInRoot) {
                    ctxPlay.classList.add('hidden');
                    ctxDownload.classList.add('hidden');
                } else {
                    ctxDownload.classList.remove('hidden');

                    // Show/Hide Play in MPV context option based on file compatibility or playable folders
                    const isPlayableFolder = item.isLeafWithVideos || folderPlayableCache[item.filename] === true;
                    if (isPlayableFolder) {
                        ctxPlay.classList.remove('hidden');
                    } else {
                        ctxPlay.classList.add('hidden');
                        
                        // Try to check playability rapidly in background
                        if (folderPlayableCache[item.filename] === undefined) {
                            checkFolderPlayable(item.filename).then((hasVideos) => {
                                if (hasVideos) {
                                    if (selectedItems.length === 1 && selectedItems[0].path === item.filename && !ctxMenu.classList.contains('hidden')) {
                                        ctxPlay.classList.remove('hidden');
                                    }
                                    
                                    // Inject play button inline in table action column if not already present
                                    const row = fileListBody.querySelector(`tr[data-filename="${CSS.escape(item.filename)}"]`);
                                    if (row) {
                                        const tdAction = row.querySelector('td.flex.gap-5') || row.querySelector('td:last-child');
                                        if (tdAction) {
                                            const existingPlayBtn = Array.from(tdAction.querySelectorAll('button')).find(btn => btn.innerText.includes('Reproduzir'));
                                            if (!existingPlayBtn) {
                                                const btnPlay = document.createElement('button');
                                                btnPlay.className = 'btn-action text-success';
                                                btnPlay.innerHTML = '<i class="fa-solid fa-play"></i> Reproduzir';
                                                btnPlay.title = 'Reproduzir todos os vídeos na pasta';
                                                btnPlay.addEventListener('click', () => startStream(item.filename, 'directory'));
                                                tdAction.insertBefore(btnPlay, tdAction.firstChild);
                                            }
                                        }
                                    }
                                }
                            });
                        }
                    }
                }
            } else {
                // Para arquivos, oculta a opção "Open"
                ctxOpen.classList.add('hidden');
                ctxDownload.classList.remove('hidden');

                const isPlayable = isVideo;
                if (isPlayable) {
                    ctxPlay.classList.remove('hidden');
                } else {
                    ctxPlay.classList.add('hidden');
                }
            }
            
            // Show/hide favorites options
            updateFavoriteContextMenu(item.filename, item.type, isFolderInRoot);

            let x = e.pageX;
            let y = e.pageY;
            
            setTimeout(() => {
                const rect = ctxMenu.getBoundingClientRect();
                if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width;
                if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height;
                
                ctxMenu.style.left = `${x}px`;
                ctxMenu.style.top = `${y}px`;
            }, 0);
        });

        tr.append(tdCheck, tdName, tdSize, tdDate, tdAction);
        fileListBody.appendChild(tr);
    });

    if (currentDisplayItems.length === 0) {
        fileListBody.innerHTML = '<tr><td colspan="5" class="text-center text-secondary">Nenhum item encontrado</td></tr>';
    }

    const visibleSelected = selectedItems.filter(si => currentDisplayItems.some(di => di.filename === si.path));
    selectAll.checked = (visibleSelected.length === currentDisplayItems.length && currentDisplayItems.length > 0);

}

// Shared footer update for both list and grid modes
function updateExplorerFooter() {
    let foldersCount = 0;
    let filesCount = 0;
    let totalSizeBytes = 0;

    currentDisplayItems.forEach(item => {
        if (item.type === 'directory') {
            foldersCount++;
        } else {
            filesCount++;
            totalSizeBytes += (item.size || 0);
        }
    });

    const foldersEl = document.getElementById('footer-folders-count');
    const filesEl = document.getElementById('footer-files-count');
    const sizeEl = document.getElementById('footer-size-sum');
    const footerEl = document.getElementById('explorer-footer');

    let hasVisibleItems = false;

    if (foldersEl) {
        const parent = foldersEl.parentElement;
        if (foldersCount === 0) {
            parent.classList.add('hidden');
        } else {
            parent.classList.remove('hidden');
            foldersEl.innerText = `${foldersCount} ${foldersCount === 1 ? 'pasta' : 'pastas'}`;
            hasVisibleItems = true;
        }
    }

    if (filesEl) {
        const parent = filesEl.parentElement;
        if (filesCount === 0) {
            parent.classList.add('hidden');
        } else {
            parent.classList.remove('hidden');
            filesEl.innerText = `${filesCount} ${filesCount === 1 ? 'arquivo' : 'arquivos'}`;
            hasVisibleItems = true;
        }
    }

    if (sizeEl) {
        const parent = sizeEl.parentElement;
        if (totalSizeBytes === 0) {
            parent.classList.add('hidden');
        } else {
            parent.classList.remove('hidden');
            sizeEl.innerText = formatBytes(totalSizeBytes);
            hasVisibleItems = true;
        }
    }

    // Footer always visible (has the toggle), but hide count items when empty
    if (footerEl) {
        footerEl.classList.remove('hidden');
    }
}

function updateBreadcrumbs(isSearch = false) {
    const homeLabel = catalogModeEnabled ? 'Catálogo' : 'Root';
    const rootContainer = document.getElementById('root-crumb-container');
    
    if (isSearch) {
        if (rootContainer) {
            rootContainer.innerHTML = `<span class="crumb" onclick="collapseAllTreeNodes(); loadDirectory('/')"><i class="fa-solid fa-house mr-5"></i>${homeLabel}</span>`;
        }
        const cleanTitle = currentPath.startsWith('search:') ? currentPath.substring(7) : currentPath;
        breadcrumbs.innerHTML = ` <span class="text-secondary">/</span> <span class="crumb active">Busca: ${cleanTitle}</span>`;
        setTimeout(() => {
            breadcrumbs.scrollLeft = breadcrumbs.scrollWidth;
        }, 0);
        return;
    }

    if (rootContainer) {
        rootContainer.innerHTML = `<span class="crumb ${currentPath === '/' ? 'active' : ''}" onclick="collapseAllTreeNodes(); loadDirectory('/')"><i class="fa-solid fa-house mr-5"></i>${homeLabel}</span>`;
    }

    let html = '';
    if (currentPath !== '/') {
        const parts = currentPath.split('/').filter(p => p);
        
        let builtPath = '';
        parts.forEach((part, index) => {
            builtPath += '/' + part;
            if (catalogModeEnabled) {
                // Skip 'Animes' (index 0) and the category folder (index 1) if we have enough parts
                if (parts.length >= 3 && index < 2) {
                    return;
                }
                // If parts.length < 3, just skip 'Animes' (index 0)
                if (parts.length < 3 && index === 0) {
                    return;
                }
            }
            const isLast = index === parts.length - 1;
            html += ` <span class="text-secondary">/</span> <span class="crumb ${isLast ? 'active' : ''}" ${isLast ? '' : `onclick="loadDirectory('${builtPath.replace(/'/g, "\\'")}')"`}>${part}</span>`;
        });
    }
    
    breadcrumbs.innerHTML = html;
    setTimeout(() => {
        breadcrumbs.scrollLeft = breadcrumbs.scrollWidth;
    }, 0);
}

function updateNavButtons() {
    const btnBack = document.getElementById('btn-back');
    const btnForward = document.getElementById('btn-forward');
    const btnUp = document.getElementById('btn-up');

    if (historyIndex > 0) {
        btnBack.style.opacity = '1';
        btnBack.style.cursor = 'pointer';
    } else {
        btnBack.style.opacity = '0.5';
        btnBack.style.cursor = 'not-allowed';
    }

    if (historyIndex < pathHistory.length - 1) {
        btnForward.style.opacity = '1';
        btnForward.style.cursor = 'pointer';
    } else {
        btnForward.style.opacity = '0.5';
        btnForward.style.cursor = 'not-allowed';
    }

    if (currentPath === '/') {
        btnUp.style.opacity = '0.5';
        btnUp.style.cursor = 'not-allowed';
    } else {
        btnUp.style.opacity = '1';
        btnUp.style.cursor = 'pointer';
    }
}

document.getElementById('btn-back').addEventListener('click', () => {
    if (historyIndex > 0) {
        historyIndex--;
        isNavigatingHistory = true;
        loadDirectory(pathHistory[historyIndex]);
    }
});

document.getElementById('btn-forward').addEventListener('click', () => {
    if (historyIndex < pathHistory.length - 1) {
        historyIndex++;
        isNavigatingHistory = true;
        loadDirectory(pathHistory[historyIndex]);
    }
});

document.getElementById('btn-up').addEventListener('click', () => {
    if (currentPath !== '/') {
        let parts = currentPath.split('/').filter(p => p);
        parts.pop();
        let upPath = parts.length > 0 ? '/' + parts.join('/') : '/';
        loadDirectory(upPath);
    }
});

let refreshTimeout;
let isForcedRefresh = false;

function forceCatalogRefresh() {
    showToast('Forçando atualização do catálogo...', 'info', 3000);
    if (catalogModeEnabled && currentPath === '/') {
        animeGrid.innerHTML = '<div style="color:var(--text-secondary); width:100%; grid-column: 1 / -1; text-align:center;"><i class="fa-solid fa-spinner fa-spin" style="margin-right:8px;"></i>Atualizando Catálogo...</div>';
    }
    
    fetch('/api/catalog?force=true')
        .then(res => {
            if (!res.ok) throw new Error('Falha na resposta do servidor');
            return res.json();
        })
        .then(data => {
            allCatalogAnimes = data.animes || [];
            allCatalogAnimes.sort(compareCatalogAnimes);
            showToast('Catálogo atualizado com sucesso!', 'success');
            
            if (catalogModeEnabled && currentPath === '/') {
                catalogRenderLimit = catalogSavedRenderLimit || 60;
                renderCatalogViewItems();
            }
        })
        .catch(err => {
            showToast('Erro ao atualizar o catálogo.', 'error');
            if (catalogModeEnabled && currentPath === '/') {
                animeGrid.innerHTML = '<div style="color:var(--danger); width:100%; grid-column: 1 / -1; text-align:center;">Erro ao atualizar o catálogo.</div>';
            }
        });
}

function startHold() {
    isForcedRefresh = false;
    clearTimeout(refreshTimeout);
    refreshTimeout = setTimeout(() => {
        isForcedRefresh = true;
        forceCatalogRefresh();
    }, 5000);
}

function endHold() {
    clearTimeout(refreshTimeout);
}

btnRefresh.addEventListener('mousedown', startHold);
btnRefresh.addEventListener('mouseup', endHold);
btnRefresh.addEventListener('mouseleave', endHold);

btnRefresh.addEventListener('touchstart', (e) => {
    startHold();
});
btnRefresh.addEventListener('touchend', endHold);
btnRefresh.addEventListener('touchcancel', endHold);

btnRefresh.addEventListener('click', (e) => {
    if (isForcedRefresh) {
        isForcedRefresh = false;
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    loadDirectory(currentPath);
});

function updateDetailFavButton(path) {
    if (!btnDetailFav) return;
    const isFav = isFavorite(path);
    btnDetailFav.innerHTML = `<i class="${isFav ? 'fa-solid fa-star fav-active' : 'fa-regular fa-star'}"></i> ${isFav ? 'Remover Favorito' : 'Adicionar Favorito'}`;
    btnDetailFav.title = isFav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos';
}

if (btnDetailFav) {
    btnDetailFav.addEventListener('click', async () => {
        if (!activeCatalogAnime) return;
        const animePath = `${activeCatalogAnime.path}/${activeCatalogAnime.name}`;
        if (isFavorite(animePath)) {
            await removeFavorite(animePath);
        } else {
            await addFavorite(animePath);
        }
        updateDetailFavButton(animePath);
        if (currentPath === '/') {
            renderCatalogViewItems();
        }
    });
}

if (btnDetailDownload) {
    btnDetailDownload.addEventListener('click', () => {
        if (!activeCatalogAnime) return;
        const fullPath = `${activeCatalogAnime.path}/${activeCatalogAnime.name}`;
        startFolderDownload(fullPath);
        showToast(`Download da pasta iniciado: ${activeCatalogAnime.name}`, 'success');
    });
}

// Checkbox Master
selectAll.addEventListener('change', (e) => {
    const cbs = document.querySelectorAll('.row-cb');
    const isChecked = e.target.checked;

    // Only modify selection for current visible items
    // First, remove visible ones from selection
    selectedItems = selectedItems.filter(si => !currentDisplayItems.some(di => di.filename === si.path));

    if (isChecked) {
        // Add all visible to selection
        currentDisplayItems.forEach(item => {
            selectedItems.push({ path: item.filename, type: item.type });
        });
    }

    // Update DOM checkboxes correctly
    cbs.forEach(cb => { cb.checked = isChecked; });

    // Update grid card selected state
    if (currentViewMode === 'grid') {
        fileGridContainer.querySelectorAll('.file-grid-item').forEach(card => {
            card.classList.toggle('selected', isChecked);
        });
    }

    updateBulkActions();
});

// File Management Actions API
btnNewFolder.addEventListener('click', () => {
    newFolderModal.classList.remove('hidden');
    document.getElementById('new-folder-name').focus();
});

document.getElementById('btn-create-folder-cancel').addEventListener('click', () => newFolderModal.classList.add('hidden'));
document.getElementById('btn-create-folder-confirm').addEventListener('click', async () => {
    const name = document.getElementById('new-folder-name').value.trim();
    if (!name) return;

    const newPath = currentPath === '/' ? `/${name}` : `${currentPath}/${name}`;
    document.getElementById('btn-create-folder-confirm').innerText = '...';

    await fetch('/api/create-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: newPath })
    });

    newFolderModal.classList.add('hidden');
    document.getElementById('new-folder-name').value = '';
    document.getElementById('btn-create-folder-confirm').innerText = 'Criar';
    loadDirectory(currentPath);
});

// Context Menu & Actions
const ctxOpen = document.getElementById('ctx-open');
const ctxPlay = document.getElementById('ctx-play');
const ctxDownload = document.getElementById('ctx-download');
const ctxSeparator = document.getElementById('ctx-separator');
const ctxAddFavorite = document.getElementById('ctx-add-favorite');
const ctxRemoveFavorite = document.getElementById('ctx-remove-favorite');

document.addEventListener('click', (e) => {
    const ctxMenu = document.getElementById('context-menu');
    if (ctxMenu && !ctxMenu.contains(e.target)) {
        ctxMenu.classList.add('hidden');
    }
}, true);

// Close custom context menu if right-clicking anywhere outside the file list rows, grid items, directory tree nodes, and favorites
document.addEventListener('contextmenu', (e) => {
    const ctxMenu = document.getElementById('context-menu');
    if (ctxMenu && !e.target.closest('#file-list-body tr') && !e.target.closest('.file-grid-item') && !e.target.closest('.tree-node-content') && !e.target.closest('.favorite-item')) {
        ctxMenu.classList.add('hidden');
    }
}, true);

ctxOpen.addEventListener('click', () => {
    document.getElementById('context-menu').classList.add('hidden');
    if (selectedItems.length === 1 && selectedItems[0].type === 'directory') {
        loadDirectory(selectedItems[0].path);
    }
});

ctxPlay.addEventListener('click', () => {
    document.getElementById('context-menu').classList.add('hidden');
    if (selectedItems.length === 0) return;
    // If single item, stream it directly
    if (selectedItems.length === 1) {
        startStream(selectedItems[0].path, selectedItems[0].type);
    } else {
        // Multiple items: stream first selected video or folder
        const first = selectedItems[0];
        startStream(first.path, first.type);
    }
});
ctxDownload.addEventListener('click', () => {
    document.getElementById('context-menu').classList.add('hidden');
    btnDlSelected.click();
});

// Favorites Context Menu Actions
ctxAddFavorite.addEventListener('click', async () => {
    document.getElementById('context-menu').classList.add('hidden');
    if (selectedItems.length === 1 && selectedItems[0].type === 'directory') {
        await addFavorite(selectedItems[0].path);
    }
});

ctxRemoveFavorite.addEventListener('click', async () => {
    document.getElementById('context-menu').classList.add('hidden');
    if (selectedItems.length === 1) {
        await removeFavorite(selectedItems[0].path);
    }
});
// ============================================================================
// VIEW MODE TOGGLE (GRID / LIST)
// ============================================================================

function setViewMode(mode) {
    currentViewMode = mode;

    // Update toggle buttons
    const btnList = document.getElementById('btn-view-list');
    const btnGrid = document.getElementById('btn-view-grid');
    if (mode === 'grid') {
        btnList.classList.remove('active');
        btnGrid.classList.add('active');
    } else {
        btnList.classList.add('active');
        btnGrid.classList.remove('active');
    }

    // Re-render
    renderFileList();

    // Persist to server
    fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewMode: mode })
    }).catch(() => {});
}

document.getElementById('btn-view-list').addEventListener('click', () => setViewMode('list'));
document.getElementById('btn-view-grid').addEventListener('click', () => setViewMode('grid'));

// ============================================================================
// FAVORITES SYSTEM
// ============================================================================

// ensureLeadingSlash imported from ./js/utils.js


function isFavorite(path) {
    const clean = ensureLeadingSlash(path);
    return userFavorites.some(f => ensureLeadingSlash(f.path) === clean);
}

async function addFavorite(favPath) {
    const cleanPath = ensureLeadingSlash(favPath);
    const label = cleanPath.split('/').filter(p => p).pop() || 'Root';
    try {
        const res = await fetch('/api/favorites', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: cleanPath, label })
        });
        const data = await res.json();
        if (data.favorites) {
            userFavorites = data.favorites;
            renderFavorites();
            showToast(`"${label}" adicionado aos favoritos`, 'success', 3000);
        } else if (data.error) {
            showToast(data.error, 'error', 3000);
        }
    } catch (e) {
        showToast('Erro ao adicionar favorito', 'error');
    }
}

async function removeFavorite(favPath) {
    const cleanPath = ensureLeadingSlash(favPath);
    const label = cleanPath.split('/').filter(p => p).pop() || 'Root';
    try {
        const res = await fetch('/api/favorites', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: cleanPath })
        });
        const data = await res.json();
        if (data.favorites !== undefined) {
            userFavorites = data.favorites;
            renderFavorites();
            showToast(`"${label}" removido dos favoritos`, 'success', 3000);
        }
    } catch (e) {
        showToast('Erro ao remover favorito', 'error');
    }
}

function renderFavorites() {
    const section = document.getElementById('favorites-section');
    const list = document.getElementById('favorites-list');
    if (!section || !list) return;

    if (userFavorites.length === 0) {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    list.innerHTML = '';

    userFavorites.forEach(fav => {
        const item = document.createElement('div');
        item.className = 'favorite-item';
        item.title = fav.path;

        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-star fav-icon';

        const label = document.createElement('span');
        label.className = 'fav-label';
        label.textContent = fav.label;

        const removeBtn = document.createElement('i');
        removeBtn.className = 'fa-solid fa-xmark fav-remove';
        removeBtn.title = 'Remover dos favoritos';

        removeBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            await removeFavorite(fav.path);
        });

        item.addEventListener('click', () => {
            loadDirectory(fav.path);
        });

        // Context menu on favorites
        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();

            selectedItems = [{ path: fav.path, type: 'directory' }];

            const ctxMenu = document.getElementById('context-menu');
            ctxMenu.classList.remove('hidden');

            ctxOpen.classList.remove('hidden');
            ctxPlay.classList.add('hidden');
            ctxDownload.classList.add('hidden');
            ctxAddFavorite.classList.add('hidden');
            ctxRemoveFavorite.classList.remove('hidden');

            let x = e.pageX;
            let y = e.pageY;

            setTimeout(() => {
                const rect = ctxMenu.getBoundingClientRect();
                if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width;
                if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height;
                ctxMenu.style.left = `${x}px`;
                ctxMenu.style.top = `${y}px`;
            }, 0);
        });

        item.append(icon, label, removeBtn);
        list.appendChild(item);
    });

    if (activeCatalogAnime) {
        updateDetailFavButton(`${activeCatalogAnime.path}/${activeCatalogAnime.name}`);
    }
}

/**
 * Updates the visibility of favorites context menu items based on selected item.
 * Should be called when showing the context menu for directories.
 */
function updateFavoriteContextMenu(itemPath, itemType, isFolderInRoot) {
    if (itemType !== 'directory') {
        ctxAddFavorite.classList.add('hidden');
        ctxRemoveFavorite.classList.add('hidden');
        if (ctxSeparator) ctxSeparator.classList.add('hidden');
        return;
    }
    if (isFavorite(itemPath)) {
        ctxAddFavorite.classList.add('hidden');
        ctxRemoveFavorite.classList.remove('hidden');
        if (ctxSeparator) ctxSeparator.classList.remove('hidden');
    } else {
        if (isFolderInRoot) {
            ctxAddFavorite.classList.add('hidden');
            if (ctxSeparator) ctxSeparator.classList.add('hidden');
        } else {
            ctxAddFavorite.classList.remove('hidden');
            if (ctxSeparator) ctxSeparator.classList.remove('hidden');
        }
        ctxRemoveFavorite.classList.add('hidden');
    }
}

btnDlSelected.addEventListener('click', () => {
    // Prevent duplication: If a Folder is selected, do not process its child files/folders 
    // since the backend gathers all children of a folder recursively.
    const filteredSelection = selectedItems.filter(item => {
        const hasSelectedParent = selectedItems.some(parent => {
            if (parent.type !== 'directory') return false;
            if (parent.path === item.path) return false;
            return item.path.startsWith(parent.path + '/');
        });
        return !hasSelectedParent;
    });

    filteredSelection.forEach(item => {
        if (item.type === 'file') startDownload(item.path, item.size);
        else startFolderDownload(item.path);
    });
    // Uncheck all after adding to download queue
    selectAll.checked = false;
    selectAll.dispatchEvent(new Event('change'));
});

// About Modal Event Listeners
btnAbout.addEventListener('click', () => {
    aboutModal.classList.remove('hidden');
});
btnAboutClose.addEventListener('click', () => {
    aboutModal.classList.add('hidden');
});

// Settings & Queue Event Listeners
let _themeBeforeOpen = 'default';

btnSettings.addEventListener('click', () => {
    _themeBeforeOpen = inputSettingsTheme ? inputSettingsTheme.value : 'default';
    settingsModal.classList.remove('hidden');
});

// Live preview theme when the dropdown changes
if (inputSettingsTheme) {
    inputSettingsTheme.addEventListener('change', () => {
        applyTheme(inputSettingsTheme.value);
    });
}

document.getElementById('btn-settings-cancel').addEventListener('click', () => {
    // Revert theme to what it was before opening settings
    if (inputSettingsTheme) inputSettingsTheme.value = _themeBeforeOpen;
    applyTheme(_themeBeforeOpen);
    settingsModal.classList.add('hidden');
});

// Close modals when clicking outside their content boxes (on the backdrop overlay)
settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
        if (inputSettingsTheme) inputSettingsTheme.value = _themeBeforeOpen;
        applyTheme(_themeBeforeOpen);
        settingsModal.classList.add('hidden');
    }
});

newFolderModal.addEventListener('click', (e) => {
    if (e.target === newFolderModal) {
        newFolderModal.classList.add('hidden');
    }
});

// Close modals when pressing the ESC key
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (settingsModal && !settingsModal.classList.contains('hidden')) {
            if (inputSettingsTheme) inputSettingsTheme.value = _themeBeforeOpen;
            applyTheme(_themeBeforeOpen);
            settingsModal.classList.add('hidden');
        }
        if (newFolderModal && !newFolderModal.classList.contains('hidden')) {
            newFolderModal.classList.add('hidden');
        }
        if (aboutModal && !aboutModal.classList.contains('hidden')) {
            aboutModal.classList.add('hidden');
        }
    }
});

document.getElementById('btn-settings-save').addEventListener('click', async () => {
    const dir = inputSettingsDownloadDir.value.trim();
    const threadsVal = inputSettingsDownloadThreads ? inputSettingsDownloadThreads.value.trim() : '1';
    const concurrencyVal = inputSettingsDownloadConcurrency ? inputSettingsDownloadConcurrency.value.trim() : '2';
    const threads = Math.min(4, Math.max(1, parseInt(threadsVal, 10) || 1)).toString();
    const concurrency = Math.min(4, Math.max(1, parseInt(concurrencyVal, 10) || 2)).toString();
    const mpv = inputSettingsMpvPath ? inputSettingsMpvPath.value.trim() : '';
    const vlcInput = document.getElementById('settings-vlc-path');
    const vlc = vlcInput ? vlcInput.value.trim() : '';
    const activePlayerBtn = document.querySelector('.player-choice-btn.active');
    const selectedPlayer = activePlayerBtn ? activePlayerBtn.dataset.player : 'mpv';
    const theme = inputSettingsTheme ? inputSettingsTheme.value : 'default';
    const catalogMode = inputSettingsCatalogMode ? inputSettingsCatalogMode.checked : false;

    applyTheme(theme);

    document.getElementById('btn-settings-save').innerText = '...';
    const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
            downloadDir: dir || undefined, 
            downloadThreads: threads, 
            downloadConcurrency: concurrency, 
            player: selectedPlayer,
            mpvPath: mpv || undefined, 
            vlcPath: vlc || undefined,
            theme: theme,
            catalogMode: catalogMode
        })
    });
    
    const wasCatalogModeEnabled = catalogModeEnabled;
    catalogModeEnabled = catalogMode;

    if (wasCatalogModeEnabled && !catalogModeEnabled) {
        window.location.reload();
        return;
    }

    if (catalogModeEnabled) {
        document.getElementById('workspace').classList.add('catalog-mode-active');
        pathHistory = ['/'];
        historyIndex = 0;
        loadCatalogView();
    } else {
        document.getElementById('workspace').classList.remove('catalog-mode-active');
        if (catalogFilterBar) catalogFilterBar.classList.add('hidden');
        if (currentPath === '/') {
            const sidebar = document.getElementById('directory-tree-sidebar');
            if (sidebar) sidebar.classList.remove('hidden');
            initializeDirectoryTree();
            loadDirectory('/');
        }
    }

    settingsModal.classList.add('hidden');
    document.getElementById('btn-settings-save').innerText = 'Salvar';
});

btnQueueStart.addEventListener('click', async () => {
    await fetch('/api/queue/start', { method: 'POST' });
});

btnQueuePause.addEventListener('click', async () => {
    await fetch('/api/queue/pause', { method: 'POST' });
});

// Downloads
async function startDownload(remotePath, size) {
    createTransferCard(pathBasename(remotePath), 'download', false);

    await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath, size })
    });
}

async function startFolderDownload(remotePath) {
    createTransferCard(pathBasename(remotePath), 'download', true);

    await fetch('/api/download-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath })
    });
}

// Uploads
btnUpload.addEventListener('click', () => {
    fileUploader.click();
});

fileUploader.addEventListener('change', async (e) => {
    if (!e.target.files.length) return;

    const files = Array.from(e.target.files);

    files.forEach((file) => {
        createTransferCard(file.name, 'upload', false);
        
        const safeId = encodeURIComponent(file.name);
        const card = document.getElementById(`tf-${safeId}`);
        if (card) card.classList.add('state-queued');
        const tStatus = document.getElementById(`ts-${safeId}`);
        if (tStatus) tStatus.innerText = isQueuePausedLocal ? 'Pausado na Fila' : 'Na Fila';

        frontendUploadQueue.push({ file, path: currentPath, name: file.name });
    });

    // Clear input so we can re-select the same file later if needed
    fileUploader.value = '';

    if (!isQueuePausedLocal) {
        processFrontendUploadQueue();
    }
});

// handleTransferStatus imported from ./js/transfers.js



socket.on('transfer_status', (data) => handleTransferStatus(data));

socket.on('initial_transfers', (transfers) => transfers.forEach(data => handleTransferStatus(data)));
socket.on('queue_update', (data) => updateQueueUI(data.paused));

// clearCompletedTransfers imported from ./js/transfers.js

// Manual clear button
btnClearCompleted.addEventListener('click', clearCompletedTransfers);

// window.cancelTransfer and window.clearSingleTransfer exposed by ./js/transfers.js

if (btnCancelAll) {
    btnCancelAll.addEventListener('click', async () => {
        await fetch('/api/queue/cancel-all', { method: 'POST' });
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// MPV STREAMING — Play in MPV via server-side streaming proxy
// ═══════════════════════════════════════════════════════════════════════════════

async function startStream(remotePath, type) {
    const endpoint = type === 'directory' ? '/api/stream-folder' : '/api/stream';

    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ remotePath })
        });

        const data = await response.json();
        if (!data.success) {
            showToast('Falha na transmissão: ' + (data.error || 'Erro desconhecido'), 'error');
        }
    } catch (e) {
        showToast('Erro na transmissão: ' + e.message, 'error');
    }
}

// Now Playing indicator and state tracking
const nowPlayingEl = document.getElementById('now-playing');
const nowPlayingText = document.getElementById('now-playing-text');
const btnStopStream = document.getElementById('btn-stop-stream');

let mpvLoadStartTime = 0;
let mpvPlayTimeout = null;
let latestMpvStatus = null;

socket.on('mpv_status', (data) => {
    latestMpvStatus = data;
    
    if (mpvPlayTimeout) {
        clearTimeout(mpvPlayTimeout);
        mpvPlayTimeout = null;
    }

    if (data.active) {
        nowPlayingText.textContent = data.fileName || 'Vídeo';
        nowPlayingEl.classList.remove('hidden');
        
        const badgeEl = nowPlayingEl.querySelector('.now-playing-badge');
        const mediaIconEl = nowPlayingEl.querySelector('.now-playing-media-icon i');
        
        if (data.status === 'loading') {
            mpvLoadStartTime = Date.now();
            nowPlayingEl.classList.add('state-loading');
            nowPlayingEl.classList.remove('state-playing');
            if (badgeEl) {
                badgeEl.innerHTML = '<span class="badge-dot loading-dot"></span> Carregando MPV...';
            }
            if (mediaIconEl) {
                mediaIconEl.className = 'fa-solid fa-spinner fa-spin';
            }
        } else {
            const elapsed = Date.now() - mpvLoadStartTime;
            const minDelay = 5000; // 5 segundos
            
            const transitionToPlaying = () => {
                if (latestMpvStatus && latestMpvStatus.active && latestMpvStatus.status === 'playing') {
                    nowPlayingEl.classList.remove('state-loading');
                    nowPlayingEl.classList.add('state-playing');
                    if (badgeEl) {
                        badgeEl.innerHTML = '<span class="badge-dot"></span> Reproduzindo no MPV';
                    }
                    if (mediaIconEl) {
                        mediaIconEl.className = 'fa-solid fa-compact-disc mpv-media-disc';
                    }
                }
            };

            if (elapsed >= minDelay || mpvLoadStartTime === 0) {
                transitionToPlaying();
            } else {
                nowPlayingEl.classList.add('state-loading');
                nowPlayingEl.classList.remove('state-playing');
                if (badgeEl) {
                    badgeEl.innerHTML = '<span class="badge-dot loading-dot"></span> Carregando MPV...';
                }
                if (mediaIconEl) {
                    mediaIconEl.className = 'fa-solid fa-spinner fa-spin';
                }
                
                mpvPlayTimeout = setTimeout(transitionToPlaying, minDelay - elapsed);
            }
        }
    } else {
        nowPlayingEl.classList.add('hidden');
        nowPlayingEl.classList.remove('state-loading', 'state-playing');
        mpvLoadStartTime = 0;
        if (data.error) {
            showToast('Erro no MPV: ' + data.error, 'error');
        }
    }
});

if (btnStopStream) {
    btnStopStream.addEventListener('click', async () => {
        await fetch('/api/stream-stop', { method: 'POST' });
    });
}

// ============================================================================
// EXPERIMENTAL CATALOG VIEW LOGIC
// ============================================================================

function loadCatalogView() {
    if (typeof window.__hideExtraViews === 'function') window.__hideExtraViews();
    currentPath = '/';
    const ws = document.getElementById('workspace');
    if (ws) {
        ws.classList.add('catalog-mode-active');
        ws.classList.add('catalog-grid-active');
    }
    
    if (explorerTable) explorerTable.classList.add('hidden');
    if (fileGridContainer) fileGridContainer.classList.add('hidden');
    if (animeDetailsHeader) animeDetailsHeader.classList.add('hidden');
    
    // Mostra a barra de filtros
    if (catalogFilterBar) {
        catalogFilterBar.classList.remove('hidden');
        renderCatalogFilterBar();
    }
    
    updateBreadcrumbs(false);
    updateNavButtons();

    if (allCatalogAnimes.length === 0) {
        animeGrid.innerHTML = `
            <div class="catalog-loading-wrapper">
                <div class="catalog-loading-spinner-row">
                    <i class="fa-solid fa-spinner fa-spin"></i>
                    <span id="catalog-loading-text">Carregando Catálogo...</span>
                </div>
            </div>
        `;
        animeGrid.classList.remove('hidden');

        fetch('/api/catalog')
            .then(res => res.json())
            .then(data => {
                const bar = document.getElementById('catalog-loading-bar-progress');
                const pct = document.getElementById('catalog-loading-percentage');
                if (bar && pct) {
                    bar.style.width = '100%';
                    pct.textContent = '100%';
                }
                
                setTimeout(() => {
                    allCatalogAnimes = data.animes || [];
                    allCatalogAnimes.sort(compareCatalogAnimes);
                    catalogRenderLimit = catalogSavedRenderLimit || 60;
                    renderCatalogFilterBar();
                    renderCatalogViewItems();
                    restoreCatalogScroll();
                }, 200);
            })
            .catch(err => {
                animeGrid.innerHTML = '<div style="color:var(--danger); width:100%; grid-column: 1 / -1; text-align:center;">Erro ao carregar o catálogo.</div>';
            });
    } else {
        animeGrid.classList.remove('hidden');
        catalogRenderLimit = catalogSavedRenderLimit || 60;
        renderCatalogFilterBar();
        renderCatalogViewItems();
        restoreCatalogScroll();
    }
}

function restoreCatalogScroll() {
    if (catalogScrollPosition > 0) {
        const scrollContainer = document.querySelector('.directory-content-scroll');
        if (scrollContainer) {
            setTimeout(() => {
                scrollContainer.scrollTop = catalogScrollPosition;
            }, 50);
        }
    }
}

function renderCatalogFilterBar() {
    if (!catalogFilterBar) return;
    catalogFilterBar.innerHTML = '';
    
    // --- Helper: count active filters ---
    const countActiveFilters = () => {
        let count = 0;
        if (currentCatalogGenre) count++;
        if (currentCatalogTheme) count++;
        if (currentCatalogDemographic) count++;
        if (currentCatalogYear) count++;
        if (currentCatalogSeason) count++;
        if (currentCatalogType) count++;
        if (currentCatalogStatus) count++;
        return count;
    };

    // --- Helper: get active filter labels for chips ---
    const getActiveFilterChips = () => {
        const chips = [];
        if (currentCatalogGenre) chips.push({ label: currentCatalogGenre, icon: 'fa-tags', clear: () => { currentCatalogGenre = ''; } });
        if (currentCatalogTheme) chips.push({ label: currentCatalogTheme, icon: 'fa-palette', clear: () => { currentCatalogTheme = ''; } });
        if (currentCatalogDemographic) chips.push({ label: translateCatalogTerm('demographic', currentCatalogDemographic), icon: 'fa-people-group', clear: () => { currentCatalogDemographic = ''; } });
        if (currentCatalogYear) chips.push({ label: currentCatalogYear, icon: 'fa-calendar', clear: () => { currentCatalogYear = ''; } });
        if (currentCatalogSeason) chips.push({ label: translateCatalogTerm('season', currentCatalogSeason), icon: 'fa-cloud-sun', clear: () => { currentCatalogSeason = ''; } });
        if (currentCatalogType) chips.push({ label: translateCatalogTerm('type', currentCatalogType), icon: 'fa-compact-disc', clear: () => { currentCatalogType = ''; } });
        if (currentCatalogStatus) chips.push({ label: translateCatalogTerm('status', currentCatalogStatus), icon: 'fa-circle-info', clear: () => { currentCatalogStatus = ''; } });
        return chips;
    };

    // ═══════════════════════════════════════════
    // 1. TOP TOOLBAR: Filter toggle + Sort + Reset
    // ═══════════════════════════════════════════
    const toolbar = document.createElement('div');
    toolbar.className = 'catalog-toolbar';

    // Left side: Filter toggle button
    const toolbarLeft = document.createElement('div');
    toolbarLeft.className = 'catalog-toolbar-left';

    if (allCatalogAnimes.length > 0 || searchResultsAnimes.length > 0) {
        const filterToggleBtn = document.createElement('button');
        filterToggleBtn.className = 'catalog-toolbar-btn catalog-filter-toggle-btn';
        const activeCount = countActiveFilters();
        filterToggleBtn.innerHTML = `<i class="fa-solid fa-sliders"></i> Filtros${activeCount > 0 ? ` <span class="catalog-filter-count">${activeCount}</span>` : ''}`;
        if (activeCount > 0) filterToggleBtn.classList.add('has-active');
        filterToggleBtn.addEventListener('click', () => {
            const panel = document.getElementById('catalog-filter-panel');
            if (panel) {
                const isOpen = panel.classList.toggle('open');
                filterToggleBtn.classList.toggle('active', isOpen);
            }
        });
        toolbarLeft.appendChild(filterToggleBtn);
    }

    toolbar.appendChild(toolbarLeft);

    // Right side: Sort controls + Reset
    if (allCatalogAnimes.length > 0 || searchResultsAnimes.length > 0) {
        const toolbarRight = document.createElement('div');
        toolbarRight.className = 'catalog-toolbar-right';

        // Sort label
        const sortLabel = document.createElement('span');
        sortLabel.className = 'catalog-sort-label';
        sortLabel.innerHTML = '<i class="fa-solid fa-arrow-down-wide-short"></i>';
        toolbarRight.appendChild(sortLabel);

        // Sort By
        const sortByContainer = document.createElement('div');
        sortByContainer.className = 'catalog-select-container catalog-select-sm';
        const sortBySelect = document.createElement('select');
        sortBySelect.id = 'catalog-select-sort-by';
        sortBySelect.className = 'catalog-select-style';
        [['name', 'Nome'], ['score', 'Nota']].forEach(([val, text]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = text;
            if (val === currentCatalogSortBy) opt.selected = true;
            sortBySelect.appendChild(opt);
        });
        sortBySelect.addEventListener('change', (e) => {
            currentCatalogSortBy = e.target.value || 'name';
            catalogScrollPosition = 0; catalogSavedRenderLimit = 60; catalogRenderLimit = 60;
            const sc = document.querySelector('.directory-content-scroll');
            if (sc) sc.scrollTop = 0;
            renderCatalogViewItems();
        });
        sortByContainer.appendChild(sortBySelect);
        toolbarRight.appendChild(sortByContainer);

        // Sort Order toggle button
        const sortOrderBtn = document.createElement('button');
        sortOrderBtn.className = 'catalog-toolbar-btn catalog-sort-order-btn';
        sortOrderBtn.innerHTML = currentCatalogSortOrder === 'asc'
            ? '<i class="fa-solid fa-arrow-up-short-wide"></i>'
            : '<i class="fa-solid fa-arrow-down-wide-short"></i>';
        sortOrderBtn.title = currentCatalogSortOrder === 'asc' ? 'Ascendente' : 'Descendente';
        sortOrderBtn.addEventListener('click', () => {
            currentCatalogSortOrder = currentCatalogSortOrder === 'asc' ? 'desc' : 'asc';
            catalogScrollPosition = 0; catalogSavedRenderLimit = 60; catalogRenderLimit = 60;
            const sc = document.querySelector('.directory-content-scroll');
            if (sc) sc.scrollTop = 0;
            sortOrderBtn.innerHTML = currentCatalogSortOrder === 'asc'
                ? '<i class="fa-solid fa-arrow-up-short-wide"></i>'
                : '<i class="fa-solid fa-arrow-down-wide-short"></i>';
            sortOrderBtn.title = currentCatalogSortOrder === 'asc' ? 'Ascendente' : 'Descendente';
            renderCatalogViewItems();
        });
        toolbarRight.appendChild(sortOrderBtn);

        // Divider
        const divider = document.createElement('div');
        divider.className = 'catalog-toolbar-divider';
        toolbarRight.appendChild(divider);

        // Reset Button
        const resetBtn = document.createElement('button');
        resetBtn.id = 'catalog-btn-reset-filters';
        resetBtn.className = 'catalog-toolbar-btn catalog-reset-btn';
        resetBtn.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Limpar';
        resetBtn.addEventListener('click', () => {
            currentCatalogLetter = '';
            currentCatalogGenre = '';
            currentCatalogYear = '';
            currentCatalogSeason = '';
            currentCatalogType = '';
            currentCatalogStatus = '';
            currentCatalogTheme = '';
            currentCatalogDemographic = '';
            currentCatalogSortBy = 'name';
            currentCatalogSortOrder = 'asc';
            
            catalogScrollPosition = 0;
            catalogSavedRenderLimit = 60;
            catalogRenderLimit = 60;
            const scrollContainer = document.querySelector('.directory-content-scroll');
            if (scrollContainer) scrollContainer.scrollTop = 0;
            
            renderCatalogFilterBar();
            renderCatalogViewItems();
        });
        toolbarRight.appendChild(resetBtn);

        toolbar.appendChild(toolbarRight);
    }

    catalogFilterBar.appendChild(toolbar);

    // ═══════════════════════════════════════════
    // 2. LETTERS ROW
    // ═══════════════════════════════════════════
    const lettersRow = document.createElement('div');
    lettersRow.className = 'catalog-letters-row';
    
    const letters = ['Todos', 'Favoritos', '#', 'A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
    letters.forEach(letter => {
        const btn = document.createElement('button');
        btn.className = 'catalog-filter-btn';
        if ((letter === 'Todos' && currentCatalogLetter === '') || (letter === currentCatalogLetter)) {
            btn.classList.add('active');
        }
        if (letter === 'Favoritos') {
            btn.innerHTML = '<i class="fa-solid fa-star" style="color: #ffd700; margin-right: 5px;"></i> Favoritos';
        } else {
            btn.textContent = letter;
        }
        btn.addEventListener('click', () => {
            lettersRow.querySelectorAll('.catalog-filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            if (letter === 'Todos') {
                currentCatalogLetter = '';
            } else {
                currentCatalogLetter = letter;
            }
            
            catalogScrollPosition = 0;
            catalogSavedRenderLimit = 60;
            catalogRenderLimit = 60;
            const scrollContainer = document.querySelector('.directory-content-scroll');
            if (scrollContainer) scrollContainer.scrollTop = 0;
            
            renderCatalogViewItems();
            updateResetFiltersBtnVisibility();
        });
        lettersRow.appendChild(btn);
    });
    catalogFilterBar.appendChild(lettersRow);
    
    if (allCatalogAnimes.length === 0 && searchResultsAnimes.length === 0) return;

    // ═══════════════════════════════════════════
    // 3. ACTIVE FILTER CHIPS
    // ═══════════════════════════════════════════
    const activeChips = getActiveFilterChips();
    if (activeChips.length > 0) {
        const chipsRow = document.createElement('div');
        chipsRow.className = 'catalog-active-chips';
        activeChips.forEach(chip => {
            const chipEl = document.createElement('button');
            chipEl.className = 'catalog-chip';
            chipEl.innerHTML = `<i class="fa-solid ${chip.icon}"></i> ${chip.label} <i class="fa-solid fa-xmark catalog-chip-close"></i>`;
            chipEl.addEventListener('click', () => {
                chip.clear();
                catalogScrollPosition = 0; catalogSavedRenderLimit = 60; catalogRenderLimit = 60;
                const sc = document.querySelector('.directory-content-scroll');
                if (sc) sc.scrollTop = 0;
                renderCatalogFilterBar();
                renderCatalogViewItems();
            });
            chipsRow.appendChild(chipEl);
        });
        catalogFilterBar.appendChild(chipsRow);
    }

    // ═══════════════════════════════════════════
    // 4. COLLAPSIBLE FILTER PANEL
    // ═══════════════════════════════════════════
    const options = extractFilterOptions();

    const createFilterSelect = (iconClass, id, placeholder, items, currentValue, onChange, isTranslation = false, translationCategory = '') => {
        const container = document.createElement('div');
        container.className = 'catalog-select-container';
        
        const icon = document.createElement('i');
        icon.className = iconClass;
        container.appendChild(icon);
        
        const select = document.createElement('select');
        select.id = id;
        select.className = 'catalog-select-style';
        
        if (placeholder) {
            const defaultOpt = document.createElement('option');
            defaultOpt.value = '';
            defaultOpt.textContent = placeholder;
            select.appendChild(defaultOpt);
        }
        
        items.forEach(item => {
            const opt = document.createElement('option');
            opt.value = item;
            opt.textContent = isTranslation ? translateCatalogTerm(translationCategory, item) : item;
            if (item === currentValue) {
                opt.selected = true;
            }
            select.appendChild(opt);
        });
        
        select.addEventListener('change', (e) => {
            onChange(e.target.value);
            catalogScrollPosition = 0;
            catalogSavedRenderLimit = 60;
            catalogRenderLimit = 60;
            const scrollContainer = document.querySelector('.directory-content-scroll');
            if (scrollContainer) scrollContainer.scrollTop = 0;
            renderCatalogFilterBar();
            renderCatalogViewItems();
            // Keep panel open
            const panel = document.getElementById('catalog-filter-panel');
            if (panel) panel.classList.add('open');
            const toggleBtn = document.querySelector('.catalog-filter-toggle-btn');
            if (toggleBtn) toggleBtn.classList.add('active');
        });
        
        container.appendChild(select);
        return container;
    };

    const filterPanel = document.createElement('div');
    filterPanel.id = 'catalog-filter-panel';
    filterPanel.className = 'catalog-filter-panel';
    // Open by default if filters are active
    if (countActiveFilters() > 0) filterPanel.classList.add('open');

    // Inner wrapper for grid collapse animation
    const filterPanelInner = document.createElement('div');
    filterPanelInner.className = 'catalog-filter-panel-inner';

    // --- Group: Conteúdo (Genre, Theme, Demographic) ---
    const contentGroup = document.createElement('div');
    contentGroup.className = 'catalog-filter-group';
    
    const contentHeader = document.createElement('div');
    contentHeader.className = 'catalog-filter-group-label';
    contentHeader.innerHTML = '<i class="fa-solid fa-layer-group"></i> Conteúdo';
    contentGroup.appendChild(contentHeader);

    const contentSelects = document.createElement('div');
    contentSelects.className = 'catalog-filter-group-selects';

    contentSelects.appendChild(createFilterSelect('fa-solid fa-tags', 'catalog-select-genre', 'Gênero: Todos', options.genres, currentCatalogGenre, (val) => { currentCatalogGenre = val; }));
    contentSelects.appendChild(createFilterSelect('fa-solid fa-palette', 'catalog-select-theme', 'Tema: Todos', options.themes, currentCatalogTheme, (val) => { currentCatalogTheme = val; }));
    contentSelects.appendChild(createFilterSelect('fa-solid fa-people-group', 'catalog-select-demographic', 'Demografia: Todos', options.demographics, currentCatalogDemographic, (val) => { currentCatalogDemographic = val; }, true, 'demographic'));

    contentGroup.appendChild(contentSelects);
    filterPanelInner.appendChild(contentGroup);

    // --- Group: Detalhes (Year, Season, Type, Status) ---
    const detailsGroup = document.createElement('div');
    detailsGroup.className = 'catalog-filter-group';
    
    const detailsHeader = document.createElement('div');
    detailsHeader.className = 'catalog-filter-group-label';
    detailsHeader.innerHTML = '<i class="fa-solid fa-circle-nodes"></i> Detalhes';
    detailsGroup.appendChild(detailsHeader);

    const detailsSelects = document.createElement('div');
    detailsSelects.className = 'catalog-filter-group-selects';

    detailsSelects.appendChild(createFilterSelect('fa-solid fa-calendar', 'catalog-select-year', 'Ano: Todos', options.years, currentCatalogYear, (val) => { currentCatalogYear = val; }));
    detailsSelects.appendChild(createFilterSelect('fa-solid fa-cloud-sun', 'catalog-select-season', 'Temporada: Todos', options.seasons, currentCatalogSeason, (val) => { currentCatalogSeason = val; }, true, 'season'));
    detailsSelects.appendChild(createFilterSelect('fa-solid fa-compact-disc', 'catalog-select-type', 'Formato: Todos', options.types, currentCatalogType, (val) => { currentCatalogType = val; }, true, 'type'));
    detailsSelects.appendChild(createFilterSelect('fa-solid fa-circle-info', 'catalog-select-status', 'Status: Todos', options.statuses, currentCatalogStatus, (val) => { currentCatalogStatus = val; }, true, 'status'));

    detailsGroup.appendChild(detailsSelects);
    filterPanelInner.appendChild(detailsGroup);

    filterPanel.appendChild(filterPanelInner);
    catalogFilterBar.appendChild(filterPanel);
    updateResetFiltersBtnVisibility();
}

function updateResetFiltersBtnVisibility() {
    const resetBtn = document.getElementById('catalog-btn-reset-filters');
    if (!resetBtn) return;
    
    const hasActiveFilters = currentCatalogLetter !== '' ||
                             currentCatalogGenre !== '' ||
                             currentCatalogYear !== '' ||
                             currentCatalogSeason !== '' ||
                             currentCatalogType !== '' ||
                             currentCatalogStatus !== '' ||
                             currentCatalogTheme !== '' ||
                             currentCatalogDemographic !== '';
                             
    if (hasActiveFilters) {
        resetBtn.classList.remove('hidden');
        resetBtn.style.display = 'inline-flex';
    } else {
        resetBtn.classList.add('hidden');
        resetBtn.style.display = 'none';
    }
}

let _cachedFilteredCatalog = [];

function renderCatalogViewItems(appendFromIndex = 0) {
    const isSearching = currentPath.startsWith('search:');
    if (!catalogModeEnabled && !isSearching) return;
    if (currentPath !== '/' && !isSearching) return;

    let filtered;
    if (appendFromIndex > 0 && _cachedFilteredCatalog.length > 0) {
        filtered = _cachedFilteredCatalog;
    } else {
        // Sort & filter only on fresh render (never during infinite-scroll append)
        const activeList = isSearching ? searchResultsAnimes : allCatalogAnimes;
        activeList.sort(compareCatalogAnimes);
        filtered = getFilteredCatalogAnimes();
        _cachedFilteredCatalog = filtered;

        if (filtered.length === 0) {
            animeGrid.innerHTML = '<div style="color:var(--text-secondary); width:100%; grid-column: 1 / -1; text-align:center;">Nenhum anime encontrado com os filtros selecionados.</div>';
            return;
        }

        animeGrid.innerHTML = '';

        if (isSearching && filtered.length > 0) {
            const query = currentPath.substring(7);
            const summary = document.createElement('div');
            summary.style = 'grid-column: 1 / -1; color: var(--text-secondary); font-size: 0.9em; margin-bottom: 10px;';
            summary.textContent = `Mostrando ${filtered.length} resultados filtrados para "${query}"`;
            animeGrid.appendChild(summary);
        }
    }

    const startIdx = Math.max(0, appendFromIndex);
    const limit = Math.min(filtered.length, catalogRenderLimit);
    if (startIdx >= limit) return;

    const cardsToEnrich = [];
    const frag = document.createDocumentFragment();

    for (let i = startIdx; i < limit; i++) {
        const anime = filtered[i];
        const card = document.createElement('div');
        card.className = 'anime-card';
        card.dataset.name = anime.name;
        card.dataset.path = anime.path;

        const starIcon = getCatalogCardStarHtml(anime);

        if (anime.jikan) {
            const coverUrl = anime.jikan.images?.webp?.image_url || anime.jikan.images?.jpg?.image_url || anime.jikan.images?.webp?.large_image_url || anime.jikan.images?.jpg?.large_image_url || 'https://i.imgur.com/3Kvz1Z5.png';
            const score = anime.jikan.score || '';
            const year = anime.jikan.year || '';
            const typeLabel = anime.jikan.type || '';
            const episodes = anime.jikan.episodes || '';
            const epsText = episodes ? (episodes === 1 ? '1 ep' : `${episodes} eps`) : typeLabel;
            const epsBadge = epsText ? `<div class="anime-card-tag">${escapeHtml(epsText)}</div>` : '';
            const scoreBadge = score ? `<div class="anime-card-score-pill"><i class="fa-solid fa-star"></i> ${escapeHtml(score)}</div>` : '';

            const displayName = anime.jikan.title || anime.name;
            const safeName = escapeHtml(displayName);
            const metaLeft = [year || '', typeLabel || ''].filter(Boolean).join(' · ') || (anime.jikan.status || '');
            card.innerHTML = `
                <div class="anime-card-img-wrapper">
                    <img src="${escapeHtml(coverUrl)}" alt="${safeName}" class="anime-card-img" loading="lazy" decoding="async" onerror="this.src='https://i.imgur.com/3Kvz1Z5.png'">
                    ${scoreBadge}
                    ${epsBadge}
                    ${starIcon}
                </div>
                <div class="anime-card-info">
                    <div class="anime-card-title" title="${safeName}">${safeName}</div>
                    <div class="anime-card-meta">
                        <span>${escapeHtml(metaLeft)}</span>
                    </div>
                </div>
            `;
        } else {
            const safeName = escapeHtml(anime.name);
            card.innerHTML = `
                <div class="anime-card-img-wrapper">
                    <img src="https://i.imgur.com/3Kvz1Z5.png" alt="${safeName}" class="anime-card-img" loading="lazy" decoding="async" style="opacity: 0.45;">
                    ${starIcon}
                </div>
                <div class="anime-card-info">
                    <div class="anime-card-title" title="${safeName}">${safeName}</div>
                    <div class="anime-card-meta">
                        <span>${escapeHtml(anime.path.split('/').pop())}</span>
                    </div>
                </div>
            `;
            cardsToEnrich.push(anime);
        }

        bindCatalogCardStarListener(card, anime);

        card.addEventListener('click', () => {
            activeCatalogAnime = anime;
            const fullPath = `${anime.path}/${anime.name}`;
            loadDirectory(fullPath);
        });

        frag.appendChild(card);
    }

    animeGrid.appendChild(frag);

    if (cardsToEnrich.length > 0) {
        enrichCatalogCards(cardsToEnrich);
    }
}

async function enrichCatalogCards(animes) {
    const limit = Math.min(animes.length, 12);
    const toFetch = animes.slice(0, limit);
    
    for (let i = 0; i < toFetch.length; i += 4) {
        const chunk = toFetch.slice(i, i + 4);
        await Promise.all(chunk.map(async (anime) => {
            try {
                const url = `/api/metadata?name=${encodeURIComponent(anime.name)}&path=${encodeURIComponent(anime.path)}`;
                const res = await fetch(url);
                if (res.status === 200) {
                    const data = await res.json();
                    if (data && data.data && data.data[0]) {
                        const matchedJikan = data.data[0];
                        anime.jikan = matchedJikan;
                        
                        const card = document.querySelector(`.anime-card[data-name="${CSS.escape(anime.name)}"][data-path="${CSS.escape(anime.path)}"]`);
                        if (card) {
                            const coverUrl = matchedJikan.images?.webp?.large_image_url || matchedJikan.images?.jpg?.large_image_url || matchedJikan.images?.webp?.image_url || matchedJikan.images?.jpg?.image_url || 'https://i.imgur.com/3Kvz1Z5.png';
                            const score = matchedJikan.score || '';
                            const year = matchedJikan.year || '';
                            const typeLabel = matchedJikan.type || '';
                            const episodes = matchedJikan.episodes || '';
                            const epsText = episodes ? (episodes === 1 ? '1 ep' : `${episodes} eps`) : typeLabel;
                            const epsBadge = epsText ? `<div class="anime-card-tag">${escapeHtml(epsText)}</div>` : '';
                            const scoreBadge = score ? `<div class="anime-card-score-pill"><i class="fa-solid fa-star"></i> ${escapeHtml(score)}</div>` : '';

                            const imgWrapper = card.querySelector('.anime-card-img-wrapper');
                            const info = card.querySelector('.anime-card-info');

                            if (imgWrapper) {
                                const displayName = matchedJikan.title || anime.name;
                                const safeName = escapeHtml(displayName);
                                const starIcon = getCatalogCardStarHtml(anime);
                                imgWrapper.innerHTML = `
                                    <img src="${escapeHtml(coverUrl)}" alt="${safeName}" class="anime-card-img" loading="lazy" decoding="async" onerror="this.src='https://i.imgur.com/3Kvz1Z5.png'">
                                    ${scoreBadge}
                                    ${epsBadge}
                                    ${starIcon}
                                `;
                                bindCatalogCardStarListener(card, anime);
                            }

                            if (info) {
                                const displayName = matchedJikan.title || anime.name;
                                const safeName = escapeHtml(displayName);
                                const metaLeft = [year || '', typeLabel || ''].filter(Boolean).join(' · ') || (matchedJikan.status || '');
                                info.innerHTML = `
                                    <div class="anime-card-title" title="${safeName}">${safeName}</div>
                                    <div class="anime-card-meta">
                                        <span>${escapeHtml(metaLeft)}</span>
                                    </div>
                                `;
                            }
                        }
                    }
                }
            } catch (e) {
                console.error('[Catalog Enrich] Error:', e);
            }
        }));
    }
}

// Add passive RAF-throttled scroll listener for zero-jank incremental infinite scroll
const scrollContainer = document.querySelector('.directory-content-scroll');
if (scrollContainer) {
    let scrollTicking = false;
    scrollContainer.addEventListener('scroll', () => {
        if (scrollTicking) return;
        scrollTicking = true;
        requestAnimationFrame(() => {
            scrollTicking = false;
            const isSearching = currentPath.startsWith('search:');
            if ((catalogModeEnabled && currentPath === '/') || isSearching) {
                if (scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 450) {
                    const filteredLength = _cachedFilteredCatalog.length;
                    if (catalogRenderLimit < filteredLength) {
                        const prevLimit = catalogRenderLimit;
                        catalogRenderLimit += 60;
                        renderCatalogViewItems(prevLimit);
                    }
                }
            }
        });
    }, { passive: true });
}


// ═══════════════════════════════════════════════════════════════════════════════
// ANIGUI WEB LINUX v4.0 — CBZ READER, PLAYLISTS, CLOUD SEARCH, MPV/VLC & UX
// ═══════════════════════════════════════════════════════════════════════════════

(function initAniGuiV4Linux() {
    const MEDIA_EXT = /\.(mkv|mp4|avi|ts|webm|m4v|mov|flv|wmv|ogm|ogv|mp3|flac|ogg|opus|m4a|wav|aac|alac)$/i;
    const CBZ_EXT = /\.cbz$/i;

    const transferPanel = document.getElementById('transfer-panel');
    const btnToggleTransfers = document.getElementById('btn-toggle-transfers');
    const btnCloseTransfers = document.getElementById('btn-close-transfers');
    const transfersBadge = document.getElementById('transfers-badge');
    const transferEmptyState = document.getElementById('transfer-empty-state');

    const btnModeCatalog = document.getElementById('btn-mode-catalog');
    const btnModeBrowser = document.getElementById('btn-mode-browser');
    const btnModePlaylists = document.getElementById('btn-mode-playlists');
    const topbarHomeBtn = document.getElementById('topbar-home-btn');
    const detailPlayBtn = document.getElementById('detail-play-btn');

    const btnSearchScope = document.getElementById('btn-search-scope');
    const btnSearchClear = document.getElementById('btn-search-clear');
    const searchInput = document.getElementById('anitsu-search');
    const btnSearchSubmit = document.getElementById('btn-anitsu-search');
    const cloudSearchView = document.getElementById('cloud-search-view');
    const playlistsView = document.getElementById('playlists-view');
    const playlistsSidebarList = document.getElementById('playlists-sidebar-list');
    const playlistsDetail = document.getElementById('playlists-detail');
    const btnNewPlaylist = document.getElementById('btn-new-playlist');

    const btnOpenDownloads = document.getElementById('btn-open-downloads');
    const btnOpenDownloadsMenu = document.getElementById('btn-open-downloads-menu');
    const btnPickDownloadDir = document.getElementById('btn-pick-download-dir');
    const btnPickMpvPath = document.getElementById('btn-pick-mpv-path');
    const btnPickVlcPath = document.getElementById('btn-pick-vlc-path');
    const mpvStatusPill = document.getElementById('settings-mpv-status');
    const footerMpvPill = document.getElementById('footer-mpv-pill');
    const footerDiskFree = document.getElementById('footer-disk-free');
    const footerDiskFreeText = document.getElementById('footer-disk-free-text');
    const swatchOmarchy = document.getElementById('swatch-omarchy');

    const btnPlayerMpv = document.getElementById('btn-player-mpv');
    const btnPlayerVlc = document.getElementById('btn-player-vlc');
    const vlcPathField = document.getElementById('vlc-path-field');
    const inputVlcPath = document.getElementById('settings-vlc-path');

    const ctxMenuEl = document.getElementById('context-menu');
    const ctxReadCbz = document.getElementById('ctx-read-cbz');
    const ctxPlayFromHere = document.getElementById('ctx-play-from-here');
    const ctxAddPlaylist = document.getElementById('ctx-add-playlist');

    // State
    let searchScope = 'catalog'; // 'catalog' | 'cloud'
    let cachedPlaylists = [];
    let selectedPlaylistId = null;
    let pendingPlaylistItem = null;
    let lastSystemInfo = null;

    // ── 1. Extra Views Helper & 3-way Mode Switcher ─────────────────────────
    function hideExtraViews() {
        if (cloudSearchView) cloudSearchView.classList.add('hidden');
        if (playlistsView) playlistsView.classList.add('hidden');
    }
    window.__hideExtraViews = hideExtraViews;

    let currentActiveMode = null;

    function syncModeSwitcher(activeMode) {
        currentActiveMode = activeMode;
        if (btnModeCatalog) btnModeCatalog.classList.toggle('active', activeMode === 'catalog');
        if (btnModeBrowser) btnModeBrowser.classList.toggle('active', activeMode === 'browser');
        if (btnModePlaylists) btnModePlaylists.classList.toggle('active', activeMode === 'playlists');
    }
    window.__syncModeSwitcher = syncModeSwitcher;

    async function switchBrowseMode(targetMode, triggerEl = null) {
        if (triggerEl && typeof triggerEl.blur === 'function') triggerEl.blur();
        if (currentActiveMode === targetMode && currentPath === '/' && cloudSearchView?.classList.contains('hidden')) {
            return;
        }

        syncModeSwitcher(targetMode);

        // Let the browser paint the tab switch cleanly before heavy DOM/grid work
        requestAnimationFrame(async () => {
            if (currentActiveMode !== targetMode) return;

            if (targetMode === 'playlists') {
                if (cloudSearchView) cloudSearchView.classList.add('hidden');
                if (animeDetailsHeader) animeDetailsHeader.classList.add('hidden');
                if (catalogFilterBar) catalogFilterBar.classList.add('hidden');
                const animeGridEl = document.getElementById('anime-grid');
                if (animeGridEl) animeGridEl.classList.add('hidden');
                const tableEl = document.getElementById('explorer-table');
                if (tableEl) tableEl.classList.add('hidden');
                const gridEl = document.getElementById('file-grid-container');
                if (gridEl) gridEl.classList.add('hidden');
                const sidebar = document.getElementById('directory-tree-sidebar');
                if (sidebar) sidebar.classList.add('hidden');
                if (playlistsView) playlistsView.classList.remove('hidden');
                await loadPlaylistsUI();
                return;
            }

            hideExtraViews();
            const isCatalog = targetMode === 'catalog';
            catalogModeEnabled = isCatalog;
            if (inputSettingsCatalogMode) inputSettingsCatalogMode.checked = isCatalog;

            fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ catalogMode: isCatalog })
            }).catch(() => {});

            if (isCatalog) {
                workspace.classList.add('catalog-mode-active');
                pathHistory = ['/'];
                historyIndex = 0;
                loadCatalogView();
            } else {
                workspace.classList.remove('catalog-mode-active');
                if (catalogFilterBar) catalogFilterBar.classList.add('hidden');
                const animeGridEl = document.getElementById('anime-grid');
                if (animeGridEl) animeGridEl.classList.add('hidden');
                const tableEl = document.getElementById('explorer-table');
                if (tableEl) tableEl.classList.remove('hidden');
                const sidebar = document.getElementById('directory-tree-sidebar');
                if (sidebar) sidebar.classList.remove('hidden');
                initializeDirectoryTree();
                loadDirectory('/');
            }
        });
    }

    if (btnModeCatalog) btnModeCatalog.addEventListener('click', (e) => switchBrowseMode('catalog', e.currentTarget));
    if (btnModeBrowser) btnModeBrowser.addEventListener('click', (e) => switchBrowseMode('browser', e.currentTarget));
    if (btnModePlaylists) btnModePlaylists.addEventListener('click', (e) => switchBrowseMode('playlists', e.currentTarget));

    if (topbarHomeBtn) {
        topbarHomeBtn.addEventListener('click', () => {
            switchBrowseMode(catalogModeEnabled ? 'catalog' : 'browser');
        });
    }

    // ── 2. Dual Search (Catálogo AniAPI ↔ Busca Direta na Nuvem /api/search) ──
    function syncSearchScopeUI() {
        if (!btnSearchScope) return;
        const isCloud = searchScope === 'cloud';
        btnSearchScope.classList.toggle('scope-cloud', isCloud);
        btnSearchScope.innerHTML = isCloud
            ? '<i class="fa-solid fa-cloud"></i> <span>Nuvem</span>'
            : '<i class="fa-solid fa-film"></i> <span>Catálogo</span>';
        if (searchInput) {
            searchInput.placeholder = isCloud ? 'Buscar na nuvem...' : 'Buscar animes...';
        }
    }

    async function performCloudSearch(query) {
        const q = (query || '').trim();
        if (!q || !cloudSearchView) return;

        if (playlistsView) playlistsView.classList.add('hidden');
        if (animeDetailsHeader) animeDetailsHeader.classList.add('hidden');
        if (catalogFilterBar) catalogFilterBar.classList.add('hidden');
        document.getElementById('anime-grid')?.classList.add('hidden');
        document.getElementById('explorer-table')?.classList.add('hidden');
        document.getElementById('file-grid-container')?.classList.add('hidden');
        cloudSearchView.classList.remove('hidden');
        cloudSearchView.innerHTML = `<div class="transfer-empty-state"><i class="fa-solid fa-spinner fa-spin"></i><p>Buscando "${escapeHtml(q)}" na nuvem...</p></div>`;

        try {
            const res = await fetch(`/api/cloud-search?q=${encodeURIComponent(q)}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

            const results = Array.isArray(data.results) ? data.results : (Array.isArray(data) ? data : []);
            if (results.length === 0) {
                cloudSearchView.innerHTML = `<div class="transfer-empty-state"><i class="fa-solid fa-magnifying-glass"></i><p>Nenhum resultado na nuvem para "${escapeHtml(q)}"</p><span>Tente outro termo ou alterne para busca no Catálogo.</span></div>`;
                return;
            }

            cloudSearchView.innerHTML = `
                <div class="cloud-search-header">
                    <span><i class="fa-solid fa-cloud"></i> <strong>${results.length}</strong> resultado(s) na Nuvem para "<strong>${escapeHtml(q)}</strong>"</span>
                    <button type="button" class="btn-footer-action" id="btn-cloud-search-back"><i class="fa-solid fa-arrow-left"></i> Voltar</button>
                </div>
            `;

            document.getElementById('btn-cloud-search-back')?.addEventListener('click', () => {
                hideExtraViews();
                if (catalogModeEnabled) loadCatalogView();
                else loadDirectory(currentPath.startsWith('search:') ? '/' : currentPath);
            });

            for (const item of results) {
                const rawPath = item.path || item.full_path || (item.parent ? `${item.parent}/${item.name}` : `/${item.name}`);
                const normalizedPath = ensureLeadingSlash(rawPath);
                const name = item.name || pathBasename(normalizedPath);
                const isDir = item.is_directory !== undefined ? item.is_directory : !/\.[a-z0-9]{2,5}$/i.test(name);
                const isCbz = !isDir && CBZ_EXT.test(name);
                const isMedia = !isDir && MEDIA_EXT.test(name);

                const icon = isDir ? 'fa-folder' : (isCbz ? 'fa-book-open' : (isMedia ? 'fa-play' : 'fa-file'));
                const card = document.createElement('div');
                card.className = 'cloud-result-card';
                card.innerHTML = `
                    <div class="cloud-result-main">
                        <div class="cloud-result-icon"><i class="fa-solid ${icon}"></i></div>
                        <div style="min-width:0;">
                            <div class="cloud-result-name">${escapeHtml(name)}</div>
                            <div class="cloud-result-path">${escapeHtml(normalizedPath)}</div>
                        </div>
                    </div>
                    <div class="flex gap-5">
                        ${isCbz ? '<button type="button" class="btn-action text-primary btn-cr-read"><i class="fa-solid fa-book-open"></i> Ler</button>' : ''}
                        ${isMedia ? '<button type="button" class="btn-action text-success btn-cr-play"><i class="fa-solid fa-play"></i> Tocar</button>' : ''}
                        <button type="button" class="btn-action btn-cr-open"><i class="fa-solid fa-arrow-right"></i> Abrir</button>
                    </div>
                `;

                const openItem = () => {
                    if (isDir) {
                        hideExtraViews();
                        const sidebar = document.getElementById('directory-tree-sidebar');
                        if (sidebar) sidebar.classList.remove('hidden');
                        document.getElementById('explorer-table')?.classList.remove('hidden');
                        loadDirectory(normalizedPath);
                    } else if (isCbz) {
                        window.openCbzReader(normalizedPath);
                    } else if (isMedia) {
                        startStream(normalizedPath, 'file');
                    } else {
                        const parentDir = normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) || '/';
                        hideExtraViews();
                        loadDirectory(parentDir);
                    }
                };

                card.addEventListener('click', openItem);
                card.querySelector('.btn-cr-read')?.addEventListener('click', (e) => { e.stopPropagation(); window.openCbzReader(normalizedPath); });
                card.querySelector('.btn-cr-play')?.addEventListener('click', (e) => { e.stopPropagation(); startStream(normalizedPath, 'file'); });
                card.querySelector('.btn-cr-open')?.addEventListener('click', (e) => { e.stopPropagation(); openItem(); });

                cloudSearchView.appendChild(card);
            }
        } catch (e) {
            cloudSearchView.innerHTML = `<div class="transfer-empty-state"><i class="fa-solid fa-triangle-exclamation"></i><p>Erro na busca na nuvem</p><span>${escapeHtml(e.message)}</span></div>`;
        }
    }

    if (btnSearchScope) {
        btnSearchScope.addEventListener('click', () => {
            searchScope = searchScope === 'catalog' ? 'cloud' : 'catalog';
            syncSearchScopeUI();
            if (searchInput && searchInput.value.trim()) {
                if (searchScope === 'cloud') performCloudSearch(searchInput.value);
                else performSearch(searchInput.value);
            }
        });
    }

    // Intercept search submit/Enter when in 'cloud' scope (capture phase so we handle it before default catalog handler)
    if (btnSearchSubmit) {
        btnSearchSubmit.addEventListener('click', (e) => {
            if (searchScope === 'cloud' && searchInput?.value.trim()) {
                e.stopImmediatePropagation();
                performCloudSearch(searchInput.value);
            }
        }, true);
    }

    if (searchInput) {
        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && searchScope === 'cloud' && searchInput.value.trim()) {
                e.stopImmediatePropagation();
                performCloudSearch(searchInput.value);
            }
        }, true);
    }

    if (searchInput && btnSearchClear) {
        const syncClearBtn = () => btnSearchClear.classList.toggle('hidden', !searchInput.value.trim());
        searchInput.addEventListener('input', syncClearBtn);
        btnSearchClear.addEventListener('click', () => {
            searchInput.value = '';
            syncClearBtn();
            hideExtraViews();
            if (currentPath.startsWith('search:') || !cloudSearchView?.classList.contains('hidden')) {
                if (catalogModeEnabled) loadCatalogView();
                else loadDirectory('/');
            }
            searchInput.focus();
        });
    }

    // ── 3. Built-in Manga / Comic (.cbz) Reader ─────────────────────────────
    const cbzModal = document.getElementById('cbz-reader-modal');
    const cbzTitle = document.getElementById('cbz-title');
    const cbzIndicator = document.getElementById('cbz-page-indicator');
    const cbzLoading = document.getElementById('cbz-loading');
    const cbzPagesContainer = document.getElementById('cbz-pages-container');
    const cbzSlider = document.getElementById('cbz-slider');
    const cbzBottombar = document.getElementById('cbz-bottombar');
    const cbzZoomLabel = document.getElementById('cbz-zoom-label');
    const cbzStage = document.getElementById('cbz-reader-stage');

    const cbzState = {
        open: false,
        path: '',
        totalPages: 0,
        currentPage: 0,
        mode: 'single', // 'single' | 'double' | 'webtoon'
        zoom: 100
    };

    function pageUrl(idx) {
        return `/api/cbz/page?path=${encodeURIComponent(cbzState.path)}&index=${idx}`;
    }

    function renderCbzPages() {
        if (!cbzPagesContainer || cbzState.totalPages === 0) return;
        cbzPagesContainer.innerHTML = '';
        cbzPagesContainer.classList.toggle('mode-webtoon', cbzState.mode === 'webtoon');
        if (cbzBottombar) cbzBottombar.classList.toggle('hidden', cbzState.mode === 'webtoon');

        const zoomScale = cbzState.zoom / 100;

        if (cbzState.mode === 'webtoon') {
            if (cbzIndicator) cbzIndicator.textContent = `${cbzState.totalPages} páginas (Webtoon)`;
            for (let i = 0; i < cbzState.totalPages; i++) {
                const img = document.createElement('img');
                img.className = 'cbz-page-img';
                img.src = pageUrl(i);
                img.loading = 'lazy';
                img.alt = `Página ${i + 1}`;
                img.style.width = `min(${Math.round(920 * zoomScale)}px, 96vw)`;
                cbzPagesContainer.appendChild(img);
            }
            return;
        }

        const step = cbzState.mode === 'double' ? 2 : 1;
        const endIdx = Math.min(cbzState.totalPages - 1, cbzState.currentPage + step - 1);
        if (cbzIndicator) {
            cbzIndicator.textContent = step === 2 && endIdx > cbzState.currentPage
                ? `Páginas ${cbzState.currentPage + 1}–${endIdx + 1} / ${cbzState.totalPages}`
                : `Página ${cbzState.currentPage + 1} / ${cbzState.totalPages}`;
        }
        if (cbzSlider) {
            cbzSlider.max = String(Math.max(0, cbzState.totalPages - 1));
            cbzSlider.value = String(cbzState.currentPage);
        }

        for (let i = cbzState.currentPage; i <= endIdx; i++) {
            const img = document.createElement('img');
            img.className = 'cbz-page-img';
            img.src = pageUrl(i);
            img.alt = `Página ${i + 1}`;
            img.style.maxHeight = `${Math.round((window.innerHeight - 140) * zoomScale)}px`;
            img.addEventListener('click', (e) => {
                const rect = img.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                if (clickX < rect.width * 0.32) cbzNavigate(-1);
                else cbzNavigate(1);
            });
            cbzPagesContainer.appendChild(img);
        }

        // Preload next page for instant flips
        if (endIdx + 1 < cbzState.totalPages) {
            const pre = new Image();
            pre.src = pageUrl(endIdx + 1);
        }

        if (cbzStage) cbzStage.scrollTop = 0;
    }

    function cbzNavigate(delta) {
        if (!cbzState.open || cbzState.mode === 'webtoon') return;
        const step = cbzState.mode === 'double' ? 2 : 1;
        const next = Math.max(0, Math.min(cbzState.totalPages - 1, cbzState.currentPage + delta * step));
        if (next !== cbzState.currentPage) {
            cbzState.currentPage = next;
            renderCbzPages();
        }
    }

    function closeCbzReader() {
        cbzState.open = false;
        if (cbzModal) cbzModal.classList.add('hidden');
        if (cbzPagesContainer) cbzPagesContainer.innerHTML = '';
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }

    window.openCbzReader = async function(remotePath) {
        if (!cbzModal) return;
        cbzState.open = true;
        cbzState.path = remotePath;
        cbzState.currentPage = 0;
        cbzState.totalPages = 0;
        cbzState.zoom = 100;
        if (cbzZoomLabel) cbzZoomLabel.textContent = '100%';
        if (cbzTitle) cbzTitle.textContent = pathBasename(remotePath);
        if (cbzIndicator) cbzIndicator.textContent = 'Baixando capítulo...';
        if (cbzPagesContainer) cbzPagesContainer.innerHTML = '';
        if (cbzLoading) cbzLoading.classList.remove('hidden');
        cbzModal.classList.remove('hidden');

        try {
            const res = await fetch(`/api/cbz/info?path=${encodeURIComponent(remotePath)}`);
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Falha ao abrir CBZ.');
            cbzState.totalPages = data.totalPages;
            if (cbzLoading) cbzLoading.classList.add('hidden');
            renderCbzPages();
        } catch (e) {
            if (cbzLoading) cbzLoading.classList.add('hidden');
            showToast('Erro ao abrir mangá: ' + e.message, 'error');
            closeCbzReader();
        }
    };

    document.getElementById('cbz-btn-close')?.addEventListener('click', closeCbzReader);
    document.getElementById('cbz-prev')?.addEventListener('click', () => cbzNavigate(-1));
    document.getElementById('cbz-next')?.addEventListener('click', () => cbzNavigate(1));
    if (cbzSlider) {
        cbzSlider.addEventListener('input', () => {
            cbzState.currentPage = parseInt(cbzSlider.value, 10) || 0;
            renderCbzPages();
        });
    }
    document.querySelectorAll('.cbz-mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            cbzState.mode = btn.dataset.cbzMode || 'single';
            document.querySelectorAll('.cbz-mode-btn').forEach(b => b.classList.toggle('active', b === btn));
            renderCbzPages();
        });
    });
    document.getElementById('cbz-zoom-in')?.addEventListener('click', () => {
        cbzState.zoom = Math.min(200, cbzState.zoom + 15);
        if (cbzZoomLabel) cbzZoomLabel.textContent = `${cbzState.zoom}%`;
        renderCbzPages();
    });
    document.getElementById('cbz-zoom-out')?.addEventListener('click', () => {
        cbzState.zoom = Math.max(55, cbzState.zoom - 15);
        if (cbzZoomLabel) cbzZoomLabel.textContent = `${cbzState.zoom}%`;
        renderCbzPages();
    });
    document.getElementById('cbz-fullscreen')?.addEventListener('click', () => {
        if (!document.fullscreenElement) cbzModal?.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
    });

    // ── 4. Custom Playlists Manager ─────────────────────────────────────────
    async function fetchPlaylists() {
        const res = await fetch('/api/playlists');
        const data = await res.json();
        cachedPlaylists = Array.isArray(data.playlists) ? data.playlists : [];
        return cachedPlaylists;
    }

    function renderPlaylistsSidebar() {
        if (!playlistsSidebarList) return;
        if (cachedPlaylists.length === 0) {
            playlistsSidebarList.innerHTML = '<div style="color:var(--text-muted); font-size:0.84rem; padding:12px;">Nenhuma playlist criada ainda.</div>';
            return;
        }
        playlistsSidebarList.innerHTML = '';
        for (const pl of cachedPlaylists) {
            const item = document.createElement('div');
            item.className = `playlist-nav-item ${pl.id === selectedPlaylistId ? 'active' : ''}`;
            item.innerHTML = `
                <span class="playlist-nav-title">${escapeHtml(pl.name)}</span>
                <span class="playlist-nav-count">${pl.items.length}</span>
            `;
            item.addEventListener('click', () => {
                selectedPlaylistId = pl.id;
                renderPlaylistsSidebar();
                renderPlaylistDetail(pl);
            });
            playlistsSidebarList.appendChild(item);
        }
    }

    function renderPlaylistDetail(pl) {
        if (!playlistsDetail) return;
        if (!pl) {
            playlistsDetail.innerHTML = `
                <div class="transfer-empty-state">
                    <i class="fa-solid fa-music"></i>
                    <p>Selecione ou crie uma playlist</p>
                    <span>Clique com o botão direito em qualquer vídeo ou áudio para adicioná-lo aqui.</span>
                </div>`;
            return;
        }

        playlistsDetail.innerHTML = `
            <div class="playlist-detail-header">
                <div>
                    <h2>${escapeHtml(pl.name)}</h2>
                    <span class="text-secondary" style="font-size:0.84rem;">${pl.items.length} item(ns)</span>
                </div>
                <div class="playlist-detail-actions">
                    <button type="button" class="btn-detail-play" id="btn-pl-play"><i class="fa-solid fa-play"></i> Reproduzir</button>
                    <button type="button" class="btn-pick-folder" id="btn-pl-shuffle"><i class="fa-solid fa-shuffle"></i> Aleatório</button>
                    <button type="button" class="btn-pick-folder text-danger" id="btn-pl-delete"><i class="fa-solid fa-trash"></i> Excluir</button>
                </div>
            </div>
            <div id="playlist-tracks-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        `;

        const playPlaylist = async (shuffle = false, startIndex = 0) => {
            if (pl.items.length === 0) return showToast('Esta playlist está vazia.', 'error');
            const res = await fetch('/api/stream-playlist', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ playlistId: pl.id, shuffle, startIndex })
            });
            const data = await res.json();
            if (!data.success) showToast(data.error || 'Erro ao reproduzir playlist.', 'error');
        };

        document.getElementById('btn-pl-play')?.addEventListener('click', () => playPlaylist(false, 0));
        document.getElementById('btn-pl-shuffle')?.addEventListener('click', () => playPlaylist(true, 0));
        document.getElementById('btn-pl-delete')?.addEventListener('click', async () => {
            await fetch(`/api/playlists/${encodeURIComponent(pl.id)}`, { method: 'DELETE' });
            selectedPlaylistId = null;
            await loadPlaylistsUI();
            showToast('Playlist removida.');
        });

        const tracksEl = document.getElementById('playlist-tracks-list');
        if (pl.items.length === 0) {
            tracksEl.innerHTML = '<div class="transfer-empty-state"><i class="fa-solid fa-list-ul"></i><p>Playlist vazia</p><span>Use o menu de contexto (botão direito) em vídeos ou músicas para adicionar.</span></div>';
            return;
        }

        pl.items.forEach((track, idx) => {
            const row = document.createElement('div');
            row.className = 'playlist-track-row';
            row.innerHTML = `
                <div class="playlist-track-left">
                    <span class="playlist-track-num">${idx + 1}</span>
                    <i class="fa-solid fa-play" style="color:var(--accent-primary); font-size:0.75rem;"></i>
                    <span class="playlist-track-name" title="${escapeHtml(track.path)}">${escapeHtml(track.name || pathBasename(track.path))}</span>
                </div>
                <button type="button" class="btn-icon btn-pl-rm" title="Remover"><i class="fa-solid fa-xmark"></i></button>
            `;
            row.querySelector('.playlist-track-left').addEventListener('click', () => playPlaylist(false, idx));
            row.querySelector('.btn-pl-rm').addEventListener('click', async () => {
                const res = await fetch(`/api/playlists/${encodeURIComponent(pl.id)}/items`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: track.path })
                });
                const updated = await res.json();
                if (updated.success) {
                    await fetchPlaylists();
                    renderPlaylistsSidebar();
                    renderPlaylistDetail(updated.playlist);
                }
            });
            tracksEl.appendChild(row);
        });
    }

    async function loadPlaylistsUI() {
        await fetchPlaylists();
        if (!selectedPlaylistId && cachedPlaylists.length > 0) {
            selectedPlaylistId = cachedPlaylists[0].id;
        }
        renderPlaylistsSidebar();
        const current = cachedPlaylists.find(p => p.id === selectedPlaylistId) || null;
        renderPlaylistDetail(current);
    }

    if (btnNewPlaylist) {
        btnNewPlaylist.addEventListener('click', async () => {
            const name = prompt('Nome da nova playlist:');
            if (!name || !name.trim()) return;
            const res = await fetch('/api/playlists', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: name.trim() })
            });
            const data = await res.json();
            if (data.success && data.playlist) {
                selectedPlaylistId = data.playlist.id;
                await loadPlaylistsUI();
                showToast(`Playlist "${data.playlist.name}" criada!`);
            }
        });
    }

    // Add to Playlist Modal
    const addPlModal = document.getElementById('add-playlist-modal');
    const addPlItemName = document.getElementById('add-playlist-item-name');
    const addPlList = document.getElementById('add-playlist-list');
    const quickNewPlInput = document.getElementById('quick-new-playlist-name');

    async function openAddToPlaylistModal(itemPath) {
        pendingPlaylistItem = { path: itemPath, name: pathBasename(itemPath), type: 'file' };
        if (addPlItemName) addPlItemName.textContent = pendingPlaylistItem.name;
        await fetchPlaylists();
        if (addPlList) {
            addPlList.innerHTML = '';
            if (cachedPlaylists.length === 0) {
                addPlList.innerHTML = '<div style="color:var(--text-muted); font-size:0.84rem; padding:6px 0;">Crie uma playlist abaixo para adicionar este arquivo.</div>';
            } else {
                for (const pl of cachedPlaylists) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'add-playlist-choice';
                    btn.innerHTML = `<span>${escapeHtml(pl.name)}</span><span class="playlist-nav-count">${pl.items.length} itens</span>`;
                    btn.addEventListener('click', async () => {
                        const res = await fetch(`/api/playlists/${encodeURIComponent(pl.id)}/items`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ item: pendingPlaylistItem })
                        });
                        const data = await res.json();
                        if (data.success) {
                            showToast(`Adicionado a "${pl.name}"!`);
                            addPlModal?.classList.add('hidden');
                        }
                    });
                    addPlList.appendChild(btn);
                }
            }
        }
        addPlModal?.classList.remove('hidden');
    }

    document.getElementById('btn-quick-create-playlist')?.addEventListener('click', async () => {
        const name = quickNewPlInput?.value.trim();
        if (!name || !pendingPlaylistItem) return;
        const res = await fetch('/api/playlists', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        const data = await res.json();
        if (data.success && data.playlist) {
            await fetch(`/api/playlists/${encodeURIComponent(data.playlist.id)}/items`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ item: pendingPlaylistItem })
            });
            quickNewPlInput.value = '';
            addPlModal?.classList.add('hidden');
            showToast(`Playlist "${data.playlist.name}" criada com o arquivo!`);
        }
    });

    document.getElementById('btn-add-playlist-close')?.addEventListener('click', () => addPlModal?.classList.add('hidden'));
    addPlModal?.addEventListener('click', (e) => { if (e.target === addPlModal) addPlModal.classList.add('hidden'); });

    // ── 5. Hero Play Button & Context Menu Extras ───────────────────────────
    if (detailPlayBtn) {
        detailPlayBtn.addEventListener('click', () => {
            if (currentPath && currentPath !== '/' && !currentPath.startsWith('search:')) {
                startStream(currentPath, 'directory');
            }
        });
    }

    if (ctxMenuEl) {
        const ctxObserver = new MutationObserver(() => {
            if (ctxMenuEl.classList.contains('hidden')) return;
            const single = selectedItems.length === 1 ? selectedItems[0] : null;
            const isCbz = single && single.type === 'file' && CBZ_EXT.test(single.path || '');
            const isMedia = single && single.type === 'file' && MEDIA_EXT.test(single.path || '');
            if (ctxReadCbz) ctxReadCbz.classList.toggle('hidden', !isCbz);
            if (ctxPlayFromHere) ctxPlayFromHere.classList.toggle('hidden', !isMedia);
            if (ctxAddPlaylist) ctxAddPlaylist.classList.toggle('hidden', !isMedia);
        });
        ctxObserver.observe(ctxMenuEl, { attributes: true, attributeFilter: ['class'] });

        ctxReadCbz?.addEventListener('click', () => {
            ctxMenuEl.classList.add('hidden');
            const single = selectedItems[0];
            if (single) window.openCbzReader(single.path);
        });

        ctxPlayFromHere?.addEventListener('click', async () => {
            ctxMenuEl.classList.add('hidden');
            const single = selectedItems[0];
            if (!single) return;
            const res = await fetch('/api/stream-folder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ remotePath: currentPath, startFile: single.path })
            });
            const data = await res.json();
            if (!data.success) showToast(data.error || 'Falha ao iniciar playlist.', 'error');
        });

        ctxAddPlaylist?.addEventListener('click', () => {
            ctxMenuEl.classList.add('hidden');
            const single = selectedItems[0];
            if (single) openAddToPlaylistModal(single.path);
        });
    }

    // ── 6. Collapsible Transfers Drawer + Live Badge ────────────────────────
    function setTransfersOpen(open) {
        if (!transferPanel) return;
        transferPanel.classList.toggle('collapsed', !open);
        if (btnToggleTransfers) btnToggleTransfers.classList.toggle('active', open);
        try { localStorage.setItem('anigui_transfers_open', open ? '1' : '0'); } catch {}
    }

    function updateTransferDrawerState() {
        const tfList = document.getElementById('transfer-list');
        if (!tfList) return;
        const items = tfList.querySelectorAll('.transfer-item');
        const activeItems = tfList.querySelectorAll('.transfer-item.state-active, .transfer-item.state-queued, .transfer-item.state-paused');
        if (transferEmptyState) transferEmptyState.classList.toggle('hidden', items.length > 0);
        if (transfersBadge) {
            const count = activeItems.length;
            transfersBadge.textContent = count > 99 ? '99+' : String(count);
            transfersBadge.classList.toggle('hidden', count === 0);
        }
    }

    btnToggleTransfers?.addEventListener('click', () => setTransfersOpen(transferPanel?.classList.contains('collapsed')));
    btnCloseTransfers?.addEventListener('click', () => setTransfersOpen(false));
    try { if (localStorage.getItem('anigui_transfers_open') === '1') setTransfersOpen(true); } catch {}

    const tfListEl = document.getElementById('transfer-list');
    if (tfListEl) {
        const obs = new MutationObserver(() => updateTransferDrawerState());
        obs.observe(tfListEl, { childList: true, attributes: true, subtree: true, attributeFilter: ['class'] });
    }

    socket.on('transfer_status', (data) => {
        if (data && !data.parentId && (data.state === 'active' || data.state === 'queued')) setTransfersOpen(true);
        setTimeout(updateTransferDrawerState, 30);
    });
    socket.on('initial_transfers', (list) => {
        if (Array.isArray(list) && list.some(t => !t.parentId && (t.state === 'active' || t.state === 'queued'))) setTransfersOpen(true);
        setTimeout(updateTransferDrawerState, 50);
    });

    // ── 7. Player Selector (MPV / VLC), Theme Swatches & Linux System Info ──
    function selectPlayerUI(player) {
        const isVlc = player === 'vlc';
        btnPlayerMpv?.classList.toggle('active', !isVlc);
        btnPlayerVlc?.classList.toggle('active', isVlc);
        vlcPathField?.classList.toggle('hidden', !isVlc);
        if (detailPlayBtn) {
            detailPlayBtn.innerHTML = `<i class="fa-solid fa-play"></i> Assistir no ${isVlc ? 'VLC' : 'MPV'}`;
        }
        updatePlayerStatusPill(isVlc ? 'vlc' : 'mpv');
    }

    function updatePlayerStatusPill(selectedPlayer) {
        if (!mpvStatusPill || !lastSystemInfo) return;
        const pInfo = selectedPlayer === 'vlc' ? lastSystemInfo.vlc : lastSystemInfo.mpv;
        const label = selectedPlayer === 'vlc' ? 'VLC' : 'MPV';
        if (pInfo && pInfo.found) {
            mpvStatusPill.className = 'mpv-status-pill ok';
            mpvStatusPill.textContent = pInfo.version ? `✓ ${label} ${pInfo.version}` : `✓ ${label} detectado`;
            mpvStatusPill.title = pInfo.path || '';
        } else {
            mpvStatusPill.className = 'mpv-status-pill missing';
            mpvStatusPill.textContent = `✗ ${label} não encontrado`;
        }
    }

    window.__syncPlayerSettings = function(settingsData) {
        if (inputVlcPath && settingsData.vlcPath) inputVlcPath.value = settingsData.vlcPath;
        selectPlayerUI(settingsData.player || 'mpv');
    };

    btnPlayerMpv?.addEventListener('click', () => selectPlayerUI('mpv'));
    btnPlayerVlc?.addEventListener('click', () => selectPlayerUI('vlc'));

    document.querySelectorAll('#theme-swatches .theme-swatch').forEach(btn => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.themeValue;
            if (!val) return;
            if (inputSettingsTheme) inputSettingsTheme.value = val;
            applyTheme(val);
        });
    });

    async function refreshSystemInfo() {
        try {
            const res = await fetch('/api/system/info');
            const info = await res.json();
            lastSystemInfo = info;

            const activeP = document.querySelector('.player-choice-btn.active')?.dataset.player || info.player || 'mpv';
            updatePlayerStatusPill(activeP);

            if (footerMpvPill && info.mpv?.found) {
                footerMpvPill.innerHTML = `<i class="fa-solid fa-circle-check"></i> MPV ${escapeHtml(info.mpv.version || 'OK')}`;
                footerMpvPill.title = `MPV nativo: ${info.mpv.path}`;
                footerMpvPill.classList.remove('hidden');
            }

            if (footerDiskFree && footerDiskFreeText && typeof info.diskFreeBytes === 'number') {
                footerDiskFreeText.textContent = `Livre: ${formatBytes(info.diskFreeBytes)}`;
                footerDiskFree.classList.remove('hidden');
            }

            if (btnPickDownloadDir) btnPickDownloadDir.classList.toggle('hidden', !info.folderPicker);
            if (btnPickMpvPath) btnPickMpvPath.classList.toggle('hidden', !info.folderPicker);
            if (btnPickVlcPath) btnPickVlcPath.classList.toggle('hidden', !info.folderPicker);
            if (swatchOmarchy) swatchOmarchy.classList.toggle('hidden', !info.hasOmarchyTheme);
        } catch {}
    }

    async function handleOpenDownloads() {
        try {
            const res = await fetch('/api/open-downloads', { method: 'POST' });
            const data = await res.json();
            if (!data.success) showToast(data.error || 'Não foi possível abrir a pasta de downloads.', 'error');
        } catch (e) {
            showToast('Erro ao abrir pasta: ' + e.message, 'error');
        }
    }

    btnOpenDownloads?.addEventListener('click', handleOpenDownloads);
    btnOpenDownloadsMenu?.addEventListener('click', () => {
        document.getElementById('user-profile-dropdown')?.classList.remove('open');
        handleOpenDownloads();
    });

    btnPickDownloadDir?.addEventListener('click', async () => {
        try {
            const res = await fetch('/api/system/pick-folder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ initialDir: inputSettingsDownloadDir?.value || undefined })
            });
            const data = await res.json();
            if (data.success && data.path && inputSettingsDownloadDir) {
                inputSettingsDownloadDir.value = data.path;
            }
        } catch (e) {
            showToast('Erro ao abrir seletor de pastas: ' + e.message, 'error');
        }
    });

    async function pickBinaryForInput(inputEl, title) {
        try {
            const res = await fetch('/api/system/pick-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ initialPath: inputEl?.value || '/usr/bin', title })
            });
            const ct = res.headers.get('content-type') || '';
            if (!ct.includes('application/json')) {
                showToast('Reinicie o AniGUI para ativar o seletor de arquivos.', 'error');
                return;
            }
            const data = await res.json();
            if (data.success && data.path && inputEl) {
                inputEl.value = data.path;
            } else if (!data.success && data.error) {
                showToast(data.error, 'error');
            }
        } catch (e) {
            showToast('Erro ao abrir seletor de arquivos: ' + e.message, 'error');
        }
    }

    btnPickMpvPath?.addEventListener('click', () => pickBinaryForInput(inputSettingsMpvPath, 'Selecionar executável do MPV — AniGUI'));
    btnPickVlcPath?.addEventListener('click', () => pickBinaryForInput(inputVlcPath, 'Selecionar executável do VLC — AniGUI'));

    btnSettings?.addEventListener('click', () => {
        refreshSystemInfo();
        applyTheme(inputSettingsTheme ? inputSettingsTheme.value : 'default');
    });

    // ── 8. Global Keyboard Shortcuts ────────────────────────────────────────
    document.addEventListener('keydown', (e) => {
        // CBZ Reader controls take priority when open
        if (cbzState.open) {
            if (e.key === 'Escape') { e.preventDefault(); closeCbzReader(); return; }
            if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); cbzNavigate(1); return; }
            if (e.key === 'ArrowLeft') { e.preventDefault(); cbzNavigate(-1); return; }
            return;
        }

        const tag = (document.activeElement?.tagName || '').toLowerCase();
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            if (searchInput && !searchInput.disabled) { searchInput.focus(); searchInput.select(); }
            return;
        }
        if (e.key === '/' && !isTyping && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if (searchInput && !searchInput.disabled) { e.preventDefault(); searchInput.focus(); searchInput.select(); }
            return;
        }
        if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); document.getElementById('btn-back')?.click(); return; }
        if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); document.getElementById('btn-forward')?.click(); return; }
        if (!isTyping && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 't') {
            setTransfersOpen(transferPanel?.classList.contains('collapsed'));
            return;
        }
        if (e.key === 'Escape') {
            addPlModal?.classList.add('hidden');
            if (document.activeElement === searchInput) searchInput.blur();
        }
    });

    syncModeSwitcher(catalogModeEnabled ? 'catalog' : 'browser');
    syncSearchScopeUI();
    refreshSystemInfo();
    updateTransferDrawerState();
})();


// ═══════════════════════════════════════════════════════════════════════════════
// CUSTOM STYLED SELECT POPOVERS (replaces raw browser <select> menus)
// ═══════════════════════════════════════════════════════════════════════════════

(function initCustomSelectPopovers() {
    const popover = document.createElement('div');
    popover.id = 'custom-select-popover';
    popover.className = 'cs-popover hidden';
    popover.setAttribute('role', 'listbox');
    document.body.appendChild(popover);

    let activeSelect = null;
    let activeTrigger = null;

    function closePopover() {
        popover.classList.add('hidden');
        popover.innerHTML = '';
        if (activeTrigger) activeTrigger.classList.remove('cs-open');
        activeSelect = null;
        activeTrigger = null;
    }

    function updateTriggerLabel(select, trigger) {
        const selectedOpt = select.options[select.selectedIndex];
        const label = selectedOpt ? selectedOpt.textContent : '';
        const labelEl = trigger.querySelector('.cs-trigger-label');
        if (labelEl) labelEl.textContent = label;
        const hasFilterValue = select.value !== '' && select.id !== 'catalog-select-sort-by';
        trigger.classList.toggle('cs-has-value', hasFilterValue);
    }

    function openPopover(select, trigger) {
        if (activeSelect === select && !popover.classList.contains('hidden')) {
            closePopover();
            return;
        }
        closePopover();
        activeSelect = select;
        activeTrigger = trigger;
        trigger.classList.add('cs-open');

        const options = Array.from(select.options).map(o => ({ value: o.value, text: o.textContent }));
        const showSearch = options.length > 8;

        popover.innerHTML = '';

        let searchInput = null;
        if (showSearch) {
            const box = document.createElement('div');
            box.className = 'cs-search-box';
            box.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i><input type="text" class="cs-search-input" placeholder="Filtrar opções..." spellcheck="false">';
            searchInput = box.querySelector('input');
            popover.appendChild(box);
        }

        const listEl = document.createElement('div');
        listEl.className = 'cs-options-list';
        popover.appendChild(listEl);

        function renderOptions(filterTerm = '') {
            listEl.innerHTML = '';
            const q = filterTerm.trim().toLowerCase();
            const matched = q ? options.filter(o => o.text.toLowerCase().includes(q)) : options;

            if (matched.length === 0) {
                listEl.innerHTML = '<div class="cs-empty">Nenhuma opção encontrada</div>';
                return;
            }

            const frag = document.createDocumentFragment();
            for (const opt of matched) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `cs-option ${opt.value === select.value ? 'cs-selected' : ''}`;
                btn.setAttribute('role', 'option');
                btn.innerHTML = `<span>${escapeHtml(opt.text)}</span><i class="fa-solid fa-check cs-option-check"></i>`;
                btn.addEventListener('click', () => {
                    if (select.value !== opt.value) {
                        select.value = opt.value;
                        select.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    updateTriggerLabel(select, trigger);
                    closePopover();
                });
                frag.appendChild(btn);
            }
            listEl.appendChild(frag);
        }

        renderOptions('');
        if (searchInput) {
            searchInput.addEventListener('input', () => renderOptions(searchInput.value));
        }

        // Measure and position cleanly within viewport
        popover.classList.remove('hidden');
        const rect = trigger.getBoundingClientRect();
        const popW = Math.max(rect.width, 215);
        popover.style.width = `${Math.min(popW, 290)}px`;

        const popH = popover.offsetHeight || 260;
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const top = spaceBelow >= Math.min(popH, 180)
            ? rect.bottom + 6
            : Math.max(10, rect.top - popH - 6);
        const left = Math.min(window.innerWidth - popover.offsetWidth - 12, Math.max(10, rect.left));

        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;

        // Scroll currently selected option into view
        const selEl = listEl.querySelector('.cs-selected');
        if (selEl) selEl.scrollIntoView({ block: 'nearest' });

        if (searchInput) {
            requestAnimationFrame(() => searchInput.focus());
        }
    }

    function enhanceSelectsIn(root) {
        if (!root) return;
        root.querySelectorAll('.catalog-select-container').forEach(container => {
            if (container.classList.contains('cs-enhanced')) return;
            const select = container.querySelector('select.catalog-select-style');
            if (!select) return;

            container.classList.add('cs-enhanced');
            const origIcon = container.querySelector('i');
            const iconClass = origIcon ? origIcon.className : '';

            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'cs-trigger';
            trigger.innerHTML = `
                ${iconClass ? `<i class="${escapeHtml(iconClass)} cs-trigger-icon"></i>` : ''}
                <span class="cs-trigger-label"></span>
                <i class="fa-solid fa-chevron-down cs-trigger-chevron"></i>
            `;
            updateTriggerLabel(select, trigger);

            trigger.addEventListener('click', (e) => {
                e.stopPropagation();
                openPopover(select, trigger);
            });

            select.addEventListener('change', () => updateTriggerLabel(select, trigger));
            container.appendChild(trigger);
        });
    }

    // Observe #catalog-filter-bar so every time filters re-render, selects upgrade automatically
    const filterBar = document.getElementById('catalog-filter-bar');
    if (filterBar) {
        enhanceSelectsIn(filterBar);
        const observer = new MutationObserver(() => enhanceSelectsIn(filterBar));
        observer.observe(filterBar, { childList: true, subtree: true });
    }

    // Close popover on outside click, Escape, scroll, or resize
    document.addEventListener('click', (e) => {
        if (!popover.classList.contains('hidden') && !popover.contains(e.target) && (!activeTrigger || !activeTrigger.contains(e.target))) {
            closePopover();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !popover.classList.contains('hidden')) {
            e.stopPropagation();
            closePopover();
        }
    }, true);

    window.addEventListener('resize', closePopover, { passive: true });
    document.querySelector('.directory-content-scroll')?.addEventListener('scroll', () => {
        if (!popover.classList.contains('hidden')) closePopover();
    }, { passive: true });
})();
