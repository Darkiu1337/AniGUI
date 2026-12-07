/**
 * All HTTP API calls to the backend, abstracted into typed functions.
 */

// ─── Auth ──────────────────────────────────────────────────────────────────────

export async function checkSession() {
    const res = await fetch('/api/check-session');
    return res.json();
}

export async function connect(payload) {
    const res = await fetch('/api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    return res.json();
}

export async function logout() {
    const res = await fetch('/api/logout', { method: 'POST' });
    return res.json();
}

export async function oauthStart() {
    const res = await fetch('/api/oauth-start', { method: 'POST' });
    return res.json();
}

export async function renewCookie() {
    const res = await fetch('/api/renew-cookie', { method: 'POST' });
    return res.json();
}

// ─── Explorer ──────────────────────────────────────────────────────────────────

export async function listDirectory(dirPath) {
    const res = await fetch(`/api/list?path=${encodeURIComponent(dirPath)}`);
    return res.json();
}

export async function folderSize(remotePath) {
    const res = await fetch('/api/folder-size', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath })
    });
    return res.json();
}

export async function createFolder(path) {
    const res = await fetch('/api/create-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path })
    });
    return res.json();
}

export async function deleteItems(paths) {
    const res = await fetch('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths })
    });
    return res.json();
}

export async function renameItem(oldPath, newPath) {
    const res = await fetch('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath, newPath })
    });
    return res.json();
}

// ─── Downloads ─────────────────────────────────────────────────────────────────

export async function startDownload(remotePath, size = 0) {
    const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath, size })
    });
    return res.json();
}

export async function startFolderDownload(remotePath) {
    const res = await fetch('/api/download-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath })
    });
    return res.json();
}

// ─── Queue ─────────────────────────────────────────────────────────────────────

export async function queueStart() {
    const res = await fetch('/api/queue/start', { method: 'POST' });
    return res.json();
}

export async function queuePause() {
    const res = await fetch('/api/queue/pause', { method: 'POST' });
    return res.json();
}

export async function queueTogglePause(id) {
    const res = await fetch('/api/queue/toggle-pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    });
    return res.json();
}

export async function queueCancel(id) {
    const res = await fetch('/api/queue/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    });
    return res.json();
}

export async function queueCancelAll() {
    const res = await fetch('/api/queue/cancel-all', { method: 'POST' });
    return res.json();
}

export async function queueClearCompleted() {
    const res = await fetch('/api/queue/clear-completed', { method: 'POST' });
    return res.json();
}

export async function queueClearSingle(id) {
    const res = await fetch('/api/queue/clear-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    });
    return res.json();
}

// ─── Catalog ───────────────────────────────────────────────────────────────────

export async function getCatalog(force = false) {
    const res = await fetch(`/api/catalog${force ? '?force=true' : ''}`);
    return res.json();
}

export async function searchCatalog(query) {
    const res = await fetch(`/api/catalog-search?q=${encodeURIComponent(query)}`);
    return res.json();
}

export async function getMetadata(name, path, force = false) {
    const params = new URLSearchParams({ name, path, force: force ? 'true' : 'false' });
    const res = await fetch(`/api/metadata?${params}`);
    return res.json();
}

// ─── Streaming ─────────────────────────────────────────────────────────────────

export async function stream(remotePath) {
    const res = await fetch('/api/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath })
    });
    return res.json();
}

export async function streamFolder(remotePath) {
    const res = await fetch('/api/stream-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remotePath })
    });
    return res.json();
}

export async function streamStop() {
    const res = await fetch('/api/stream-stop', { method: 'POST' });
    return res.json();
}

export async function streamStatus() {
    const res = await fetch('/api/stream-status');
    return res.json();
}

// ─── Settings ──────────────────────────────────────────────────────────────────

export async function getSettings() {
    const res = await fetch('/api/settings');
    return res.json();
}

export async function saveSettings(data) {
    const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    });
    return res.json();
}

// ─── Favorites ─────────────────────────────────────────────────────────────────

export async function getFavorites() {
    const res = await fetch('/api/favorites');
    return res.json();
}

export async function addFavorite(path, label) {
    const res = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, label })
    });
    return res.json();
}

export async function removeFavorite(path) {
    const res = await fetch('/api/favorites', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path })
    });
    return res.json();
}
