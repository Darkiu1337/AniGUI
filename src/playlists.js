const crypto = require('crypto');
const path = require('path');
const fs = require('fs-extra');
const state = require('./state');

async function readStore() {
    try {
        if (await fs.pathExists(state.PLAYLISTS_PATH)) {
            const data = await fs.readJson(state.PLAYLISTS_PATH);
            if (Array.isArray(data.playlists)) return data;
        }
    } catch (e) {
        console.warn('[Playlists] Failed to read store:', e.message);
    }
    return { playlists: [] };
}

async function writeStore(store) {
    await fs.writeJson(state.PLAYLISTS_PATH, store, { spaces: 2 });
}

async function listPlaylists() {
    const store = await readStore();
    return store.playlists;
}

async function getPlaylist(id) {
    const store = await readStore();
    return store.playlists.find(p => p.id === id) || null;
}

async function createPlaylist(name) {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Nome da playlist é obrigatório.');
    const store = await readStore();
    const playlist = {
        id: 'pl_' + crypto.randomBytes(6).toString('hex'),
        name: clean,
        createdAt: new Date().toISOString(),
        items: []
    };
    store.playlists.unshift(playlist);
    await writeStore(store);
    return playlist;
}

async function renamePlaylist(id, name) {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Nome inválido.');
    const store = await readStore();
    const pl = store.playlists.find(p => p.id === id);
    if (!pl) throw new Error('Playlist não encontrada.');
    pl.name = clean;
    await writeStore(store);
    return pl;
}

async function deletePlaylist(id) {
    const store = await readStore();
    store.playlists = store.playlists.filter(p => p.id !== id);
    await writeStore(store);
    return store.playlists;
}

async function addItemsToPlaylist(id, items) {
    const store = await readStore();
    const pl = store.playlists.find(p => p.id === id);
    if (!pl) throw new Error('Playlist não encontrada.');
    const list = Array.isArray(items) ? items : [items];
    for (const item of list) {
        const itemPath = typeof item === 'string' ? item : item?.path;
        if (!itemPath) continue;
        if (!pl.items.some(existing => existing.path === itemPath)) {
            pl.items.push({
                path: itemPath,
                name: (typeof item === 'object' && item.name) ? item.name : path.basename(itemPath),
                type: (typeof item === 'object' && item.type) ? item.type : 'file'
            });
        }
    }
    await writeStore(store);
    return pl;
}

async function removeItemFromPlaylist(id, itemPath) {
    const store = await readStore();
    const pl = store.playlists.find(p => p.id === id);
    if (!pl) throw new Error('Playlist não encontrada.');
    pl.items = pl.items.filter(i => i.path !== itemPath);
    await writeStore(store);
    return pl;
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

module.exports = {
    listPlaylists,
    getPlaylist,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addItemsToPlaylist,
    removeItemFromPlaylist,
    shuffleArray
};
