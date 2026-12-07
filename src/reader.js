const path = require('path');
const crypto = require('crypto');
const fs = require('fs-extra');
const axios = require('axios');
const AdmZip = require('adm-zip');
const state = require('./state');
const { stripLeadingSlash, naturalCompare } = require('./utils');
const { anitsuHeaders, getOrRenewCookieShared } = require('./auth');

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const MAX_CACHED_ARCHIVES = 8;

// In-memory index of opened CBZ archives: hash -> { localPath, pages: [{ entryName, name, mime }], lastUsed }
const archiveIndex = new Map();

function hashRemotePath(remotePath) {
    return crypto.createHash('sha1').update(String(remotePath)).digest('hex');
}

function getMimeType(filename) {
    const ext = path.extname(filename).toLowerCase();
    const map = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.avif': 'image/avif',
        '.bmp': 'image/bmp'
    };
    return map[ext] || 'application/octet-stream';
}

async function pruneOldCacheFiles() {
    try {
        await fs.ensureDir(state.CBZ_CACHE_DIR);
        const entries = await fs.readdir(state.CBZ_CACHE_DIR);
        const stats = await Promise.all(
            entries.filter(f => f.endsWith('.cbz')).map(async (f) => {
                const full = path.join(state.CBZ_CACHE_DIR, f);
                const st = await fs.stat(full).catch(() => null);
                return st ? { full, mtimeMs: st.mtimeMs } : null;
            })
        );
        const valid = stats.filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (const item of valid.slice(MAX_CACHED_ARCHIVES)) {
            await fs.remove(item.full).catch(() => {});
        }
    } catch { /* ignore */ }
}

async function ensureCbzCached(remotePath) {
    await fs.ensureDir(state.CBZ_CACHE_DIR);
    const key = hashRemotePath(remotePath);
    const localPath = path.join(state.CBZ_CACHE_DIR, `${key}.cbz`);

    if (archiveIndex.has(key) && await fs.pathExists(localPath)) {
        const cached = archiveIndex.get(key);
        cached.lastUsed = Date.now();
        return cached;
    }

    if (!await fs.pathExists(localPath)) {
        const anitsuPath = stripLeadingSlash(remotePath);
        const url = `${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`;
        const tmpPath = localPath + '.downloading';

        const fetchStream = async () => axios.get(url, {
            headers: anitsuHeaders(),
            responseType: 'stream',
            httpAgent: state.httpAgent,
            httpsAgent: state.httpsAgent,
            validateStatus: () => true
        });

        let response = await fetchStream();
        if (response.status === 401 || response.status === 403) {
            const renewed = await getOrRenewCookieShared();
            if (renewed) response = await fetchStream();
        }
        if (response.status !== 200) {
            throw new Error(`Falha ao baixar CBZ (HTTP ${response.status})`);
        }

        await new Promise((resolve, reject) => {
            const writer = fs.createWriteStream(tmpPath);
            response.data.pipe(writer);
            writer.on('finish', resolve);
            writer.on('error', reject);
            response.data.on('error', reject);
        });

        await fs.move(tmpPath, localPath, { overwrite: true });
        pruneOldCacheFiles();
    }

    const zip = new AdmZip(localPath);
    const pages = zip.getEntries()
        .filter(e => !e.isDirectory && !e.entryName.startsWith('__MACOSX/') && IMAGE_EXTENSIONS.test(e.entryName))
        .map(e => ({
            entryName: e.entryName,
            name: path.basename(e.entryName),
            mime: getMimeType(e.entryName)
        }))
        .sort((a, b) => naturalCompare(a.entryName, b.entryName));

    if (pages.length === 0) {
        throw new Error('Arquivo CBZ não contém imagens válidas.');
    }

    const record = { localPath, pages, lastUsed: Date.now() };
    archiveIndex.set(key, record);
    return record;
}

async function getCbzInfo(remotePath) {
    const record = await ensureCbzCached(remotePath);
    return {
        path: remotePath,
        name: path.basename(remotePath),
        totalPages: record.pages.length,
        pages: record.pages.map((p, idx) => ({ index: idx, name: p.name }))
    };
}

async function getCbzPageBuffer(remotePath, pageIndex) {
    const record = await ensureCbzCached(remotePath);
    const idx = parseInt(pageIndex, 10);
    if (isNaN(idx) || idx < 0 || idx >= record.pages.length) {
        throw new Error('Índice de página inválido.');
    }
    const page = record.pages[idx];
    const zip = new AdmZip(record.localPath);
    const entry = zip.getEntry(page.entryName);
    if (!entry) throw new Error('Página não encontrada no arquivo CBZ.');
    return { buffer: entry.getData(), mime: page.mime, name: page.name };
}

module.exports = { getCbzInfo, getCbzPageBuffer };
