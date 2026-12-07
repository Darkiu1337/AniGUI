const path = require('path');
const fs = require('fs-extra');
const axios = require('axios');
const state = require('./state');

const CATALOG_CACHE_PATH = path.join(state.APP_DIR, 'catalog_cache.json');
let localCatalogCache = null;

/**
 * Fetches the full anime catalog from AniAPI, using a 4-hour disk cache.
 * Emits `catalog_sync_progress` events via Socket.IO during fetch.
 * @param {boolean} forceRefresh - Skip cache and force re-fetch.
 */
async function getCatalogData(forceRefresh = false) {
    const CACHE_TTL = 4 * 60 * 60 * 1000; // 4 hours
    const now = Date.now();

    if (!forceRefresh && localCatalogCache && (now - localCatalogCache.timestamp < CACHE_TTL)) {
        return localCatalogCache.data;
    }

    if (!forceRefresh) {
        try {
            if (await fs.exists(CATALOG_CACHE_PATH)) {
                const cached = await fs.readJson(CATALOG_CACHE_PATH);
                if (cached && cached.timestamp && (now - cached.timestamp < CACHE_TTL)) {
                    localCatalogCache = cached;
                    return cached.data;
                }
            }
        } catch (e) {
            console.warn('[Catalog Cache] Error reading cache file:', e.message);
        }
    }

    console.log('[Catalog Cache] Cache expirado. Buscando catálogo em pedaços da AniAPI...');
    try {
        const PAGE_SIZE = 1000;
        let allAnimes = [];
        let totalCount = 0;

        console.log(`[Catalog Cache] Buscando página 1 (limite: ${PAGE_SIZE})...`);
        const firstRes = await axios.get(`${state.ANIAPI_BASE}/api/catalog?page=1&limit=${PAGE_SIZE}`);
        const firstData = firstRes.data;

        if (!firstData || !Array.isArray(firstData.animes)) {
            throw new Error('Resposta inválida da API na primeira página.');
        }

        allAnimes = firstData.animes;
        totalCount = firstData.total || allAnimes.length;
        const totalPages = Math.ceil(totalCount / PAGE_SIZE);

        console.log(`[Catalog Cache] Página 1/${totalPages} recebida (${allAnimes.length} itens). Total no banco: ${totalCount}`);
        state.io.emit('catalog_sync_progress', { page: 1, total: totalPages, progress: Math.round((1 / totalPages) * 100) });

        let completedPages = 1;

        const fetchPage = async (page) => {
            try {
                console.log(`[Catalog Cache] Buscando página ${page}/${totalPages} simultaneamente...`);
                const pageRes = await axios.get(`${state.ANIAPI_BASE}/api/catalog?page=${page}&limit=${PAGE_SIZE}`);
                completedPages++;
                state.io.emit('catalog_sync_progress', {
                    page: completedPages,
                    total: totalPages,
                    progress: Math.round((completedPages / totalPages) * 100)
                });

                if (pageRes.data && Array.isArray(pageRes.data.animes)) {
                    console.log(`[Catalog Cache] Página ${page}/${totalPages} recebida (+${pageRes.data.animes.length} itens)`);
                    return pageRes.data.animes;
                } else {
                    console.warn(`[Catalog Cache] Página ${page} não retornou dados.`);
                    return [];
                }
            } catch (err) {
                console.error(`[Catalog Cache] Erro ao buscar página ${page}:`, err.message);
                return [];
            }
        };

        const CONCURRENCY_LIMIT = 5;
        const remainingPages = [];
        for (let p = 2; p <= totalPages; p++) {
            remainingPages.push(p);
        }

        const pagesData = [];
        for (let i = 0; i < remainingPages.length; i += CONCURRENCY_LIMIT) {
            const batch = remainingPages.slice(i, i + CONCURRENCY_LIMIT);
            console.log(`[Catalog Cache] Iniciando lote de páginas: ${batch.join(', ')}`);
            const batchResults = await Promise.all(batch.map(page => fetchPage(page)));
            pagesData.push(...batchResults);
        }

        for (const pageAnimes of pagesData) {
            allAnimes = allAnimes.concat(pageAnimes);
        }

        allAnimes = allAnimes.map(anime => {
            if (anime.jikan && typeof anime.jikan === 'string') {
                try { anime.jikan = JSON.parse(anime.jikan); } catch (err) {}
            }
            return anime;
        });

        const finalData = { total: allAnimes.length, animes: allAnimes };

        localCatalogCache = { timestamp: now, data: finalData };

        await fs.writeJson(CATALOG_CACHE_PATH, localCatalogCache, { spaces: 2 }).catch(err => {
            console.warn('[Catalog Cache] Erro ao salvar cache em disco:', err.message);
        });

        console.log(`[Catalog Cache] ✅ Catálogo completo! ${allAnimes.length} itens compilados e salvos no cache.`);
        return finalData;

    } catch (e) {
        console.error('[Catalog Cache] Erro ao buscar catálogo da AniAPI:', e.message);
        try {
            if (await fs.exists(CATALOG_CACHE_PATH)) {
                console.log('[Catalog Cache] Usando cache expirado como fallback (AniAPI inacessível).');
                const cached = await fs.readJson(CATALOG_CACHE_PATH);
                return cached.data;
            }
        } catch (err) {}
        throw e;
    }
}

module.exports = { getCatalogData };
