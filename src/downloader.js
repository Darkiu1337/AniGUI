const path = require('path');
const fs = require('fs-extra');
const axios = require('axios');
const state = require('./state');
const { sanitizeFilename, formatBytes, stripLeadingSlash } = require('./utils');
const { anitsuHeaders, getOrRenewCookieShared } = require('./auth');

// ─── Queue Management ───────────────────────────────────────────────────────────

/**
 * Adds a single file to the download queue.
 */
function enqueueFile(remotePath, localPath, transferId, parts, expectedSize = 0, parentId = null) {
    const isPaused = state.isQueuePaused;
    state.io.emit('transfer_status', {
        id: transferId,
        type: 'download',
        filename: path.basename(remotePath),
        status: isPaused ? 'Pausado na Fila' : 'Na Fila',
        progress: 0,
        state: isPaused ? 'paused' : 'queued',
        parentId: parentId
    });

    return new Promise((resolve, reject) => {
        state.downloadQueue.push({
            type: 'file',
            remotePath,
            localPath,
            transferId,
            parts,
            expectedSize,
            parentId,
            resolve,
            reject,
            state: isPaused ? 'paused' : 'queued'
        });
        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });

        if (!state.isQueuePaused) {
            processQueue();
        }
    });
}

/**
 * Adds a folder (all its contents) to the download queue.
 */
function enqueueFolder(remotePath) {
    const folderName = path.basename(remotePath);
    const safeFolderName = sanitizeFilename(folderName) || 'downloaded_folder';
    const baseLocalPath = path.join(state.userDownloadDir, safeFolderName);
    const isPaused = state.isQueuePaused;

    state.io.emit('transfer_status', {
        id: folderName,
        type: 'download',
        filename: folderName,
        status: isPaused ? 'Pausado na Fila' : 'Na Fila',
        progress: 0,
        state: isPaused ? 'paused' : 'queued',
        isFolder: true
    });

    return new Promise((resolve, reject) => {
        state.downloadQueue.push({
            type: 'folder',
            remotePath,
            baseLocalPath,
            folderName,
            transferId: folderName,
            resolve,
            reject,
            state: isPaused ? 'paused' : 'queued'
        });
        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });

        if (!state.isQueuePaused) {
            processQueue();
        }
    });
}

/**
 * Processes the download queue: starts active tasks up to the concurrency limit.
 */
async function processQueue() {
    if (state.isQueuePaused) return;

    while (state.activeDownloadsCount < state.downloadConcurrency) {
        const taskIndex = state.downloadQueue.findIndex(t => t.state === 'queued');
        if (taskIndex === -1) {
            break;
        }

        const task = state.downloadQueue[taskIndex];
        task.state = 'active';
        state.activeDownloadsCount++;

        state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });

        (async () => {
            try {
                if (task.type === 'file') {
                    await downloadFile(task.remotePath, task.localPath, task.transferId, task.parts, task.parentId, task.expectedSize || task.size);
                    if (task.resolve) task.resolve();
                } else if (task.type === 'folder') {
                    await processFolder(task);
                    if (task.resolve) task.resolve();
                }
            } catch (e) {
                if (e.message === 'Download cancelled by user' || (e.isAxiosError && e.__CANCEL__)) {
                    console.log('Task cancelled by user.');
                } else {
                    console.error('Task failed:', e);
                }
                if (task.reject) task.reject(e);
            } finally {
                state.activeDownloadsCount--;
                const idx = state.downloadQueue.indexOf(task);
                if (idx !== -1) {
                    if (task.state === 'paused' || task.state === 'queued') {
                        // Keep in queue, do not remove
                    } else {
                        state.downloadQueue.splice(idx, 1);
                    }
                }
                state.io.emit('queue_update', { count: state.downloadQueue.length, paused: state.isQueuePaused });
                const hasPending = state.downloadQueue.some(t => t.state === 'queued');
                if (!hasPending && state.activeDownloadsCount === 0 && state.pendingGatherings === 0) {
                    state.isQueuePaused = true;
                    state.io.emit('queue_update', { count: state.downloadQueue.length, paused: true });
                }
                processQueue();
            }
        })();
    }
}

// ─── Folder Processing ──────────────────────────────────────────────────────────

async function processFolder(task) {
    const { remotePath, baseLocalPath, folderName, transferId } = task;
    state.pendingGatherings++;
    const controller = new AbortController();
    try {
        if (typeof require('events').setMaxListeners === 'function') {
            try { require('events').setMaxListeners(100, controller.signal); } catch (e) {}
        }
        state.activeControllers[transferId] = { controller, parentId: null, isPaused: false };

        await fs.ensureDir(baseLocalPath);

        let filesFoundCount = 0;
        let lastEmitTime = 0;

        const gatherItems = async (dirPath) => {
            let items = [];
            if (state.currentAuthMode === 'anitsu') {
                const anitsuPath = stripLeadingSlash(dirPath);
                const MAX_RETRIES = 3;
                let files = [];
                for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
                    try {
                        const response = await axios.get(`${state.NUVEM_URL}/api/files?path=${encodeURIComponent(anitsuPath)}`, {
                            headers: anitsuHeaders(),
                            signal: controller.signal,
                            timeout: 15000
                        });
                        files = response.data.files || [];
                        break;
                    } catch (err) {
                        if (controller.signal.aborted) throw err;
                        const status = err.response?.status;
                        const isRetryable = status === 503 || status === 429 || status === 502 || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'ERR_BAD_RESPONSE';
                        if (isRetryable && attempt < MAX_RETRIES) {
                            const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000);
                            console.warn(`[Gather] ${anitsuPath}: ${status || err.code} — retry ${attempt}/${MAX_RETRIES} in ${delay}ms`);
                            await new Promise(r => setTimeout(r, delay));
                            continue;
                        }
                        throw err;
                    }
                }

                for (const file of files) {
                    const fullPath = dirPath === '/' ? `/${file.name}` : `${dirPath}/${file.name}`.replace(/\/\//g, '/');
                    if (file.is_directory) {
                        await new Promise(r => setTimeout(r, 300));
                        const subItems = await gatherItems(fullPath);
                        items = items.concat(subItems);
                    } else {
                        items.push({ filename: fullPath, size: file.size || 0 });
                        filesFoundCount++;
                        const now = Date.now();
                        if (now - lastEmitTime > 500) {
                            lastEmitTime = now;
                            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: `Coletando arquivos... (${filesFoundCount} encontrados) (aguarde)`, state: 'active', isFolder: true });
                        }
                    }
                }
            } else {
                const contents = await state.webdavClient.getDirectoryContents(dirPath, { signal: controller.signal });
                for (const item of contents) {
                    if (item.type === 'directory') {
                        await new Promise(r => setTimeout(r, 300));
                        const subItems = await gatherItems(item.filename);
                        items = items.concat(subItems);
                    } else {
                        items.push(item);
                        filesFoundCount++;
                        const now = Date.now();
                        if (now - lastEmitTime > 500) {
                            lastEmitTime = now;
                            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: `Coletando arquivos... (${filesFoundCount} encontrados) (aguarde)`, state: 'active', isFolder: true });
                        }
                    }
                }
            }
            return items;
        };

        state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Coletando arquivos... (0 encontrados) (aguarde)', state: 'active', isFolder: true });

        const allFiles = await gatherItems(remotePath);

        state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: `Coletando arquivos... (${allFiles.length} encontrados) (aguarde)`, state: 'active', isFolder: true });

        if (allFiles.length === 0) {
            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Concluído (Vazio)', progress: 100, state: 'completed', isFolder: true });
            return;
        }

        const filesToQueue = [];
        let skippedCount = 0;
        let skippedSize = 0;
        for (const file of allFiles) {
            const relPathRaw = file.filename.substring(remotePath.length).replace(/^[\/\\]/, '');
            const relParts = relPathRaw.split(/[\/\\]/).map(p => sanitizeFilename(p) || 'unnamed');
            const localFilePath = path.join(baseLocalPath, ...relParts);

            const remoteSize = file.size || 0;
            if (remoteSize > 0) {
                try {
                    const localStat = await fs.stat(localFilePath);
                    if (localStat.size === remoteSize) {
                        skippedCount++;
                        skippedSize += remoteSize;
                        continue;
                    }
                } catch (e) {}
            }

            const fileTransferId = `sub-${file.filename}`;

            filesToQueue.push({
                type: 'file',
                remotePath: file.filename,
                localPath: localFilePath,
                transferId: fileTransferId,
                parts: state.defaultDownloadThreads,
                parentId: transferId,
                size: remoteSize,
                state: 'queued'
            });
        }

        const totalFiles = filesToQueue.length + skippedCount;
        const totalSize = filesToQueue.reduce((acc, f) => acc + f.size, 0) + skippedSize;

        state.folderTrackers[transferId] = {
            folderName: folderName,
            totalFiles: totalFiles,
            filesDone: skippedCount,
            totalSize: totalSize,
            downloadedSize: skippedSize,
            startTime: Date.now(),
            lastTime: Date.now(),
            lastSize: skippedSize
        };

        let statusMsg = `${skippedCount}/${totalFiles} arquivos`;
        if (filesToQueue.length > 0) statusMsg += ` (na fila: ${filesToQueue.length})`;

        if (filesToQueue.length === 0) {
            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Concluído (Todos já existem)', progress: 100, state: 'completed', isFolder: true });
            delete state.folderTrackers[transferId];
        } else {
            const initialProgress = totalSize > 0 ? Math.round((skippedSize / totalSize) * 100) : 0;
            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: statusMsg, progress: initialProgress, state: 'queued', isFolder: true });
        }

        if (filesToQueue.length > 0) {
            if (state.downloadQueue.length > 1) {
                state.downloadQueue = state.downloadQueue.slice(0, 1).concat(filesToQueue, state.downloadQueue.slice(1));
            } else if (state.downloadQueue.length === 1) {
                state.downloadQueue = [state.downloadQueue[0]].concat(filesToQueue);
            } else {
                state.downloadQueue = filesToQueue;
            }
        }

    } catch (error) {
        const isPaused = state.activeControllers[transferId]?.isPaused === true;
        if (axios.isCancel(error) || error.message === 'Download cancelled by user' || controller.signal.aborted) {
            if (isPaused) {
                task.state = 'paused';
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Pausado', state: 'paused', isFolder: true });
            } else {
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Cancelado', state: 'failed', isFolder: true });
            }
        } else {
            console.error('Folder download error:', error);
            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: folderName, status: 'Falhou: ' + error.message, state: 'failed', isFolder: true });
        }
    } finally {
        delete state.activeControllers[transferId];
        state.pendingGatherings--;
    }
}

// ─── Single File Download ───────────────────────────────────────────────────────

async function downloadFile(remotePath, localPath, transferId, parts = 4, parentId = null, expectedSize = 0) {
    const filename = path.basename(remotePath);
    state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Inicializando', progress: 0, state: 'active', parentId: parentId });

    await fs.ensureDir(path.dirname(localPath));

    const partsJsonPath = localPath + '.parts.json';
    const partPath = localPath + '.part';
    let fd;
    let ranges = [];
    let totalSize = expectedSize || 0;

    try {
        const controller = new AbortController();
        if (typeof require('events').setMaxListeners === 'function') {
            try { require('events').setMaxListeners(100, controller.signal); } catch (e) {}
        }
        state.activeControllers[transferId] = { controller, parentId, isPaused: false };

        let localStat = null;
        try { localStat = await fs.stat(localPath); } catch (e) {}

        if (localStat && localStat.size > 0 && totalSize > 0 && localStat.size === totalSize) {
            state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Já existe ✓', progress: 100, state: 'completed', parentId: parentId });
            _updateFolderProgress(parentId, 0, true);
            delete state.activeControllers[transferId];
            return;
        }

        if (state.currentAuthMode === 'webdav') {
            const stats = await state.webdavClient.stat(remotePath);
            totalSize = stats.size;
        } else if (totalSize === 0) {
            try {
                const anitsuPath = stripLeadingSlash(remotePath);
                const headRes = await axios.head(`${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`, {
                    headers: anitsuHeaders(),
                    signal: controller.signal
                });
                if (headRes.headers['content-length']) {
                    totalSize = parseInt(headRes.headers['content-length']);
                }
            } catch (e) {
                if (axios.isCancel(e)) throw e;
            }

            if (totalSize === 0) {
                try {
                    const anitsuPath = stripLeadingSlash(remotePath);
                    const rangeRes = await axios.get(`${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`, {
                        headers: { ...anitsuHeaders(), Range: 'bytes=0-0' },
                        signal: controller.signal,
                        responseType: 'stream'
                    });
                    rangeRes.data.destroy();
                    const cr = rangeRes.headers['content-range'];
                    if (cr) {
                        const match = cr.match(/\/(\d+)$/);
                        if (match) totalSize = parseInt(match[1]);
                    }
                    if (!totalSize && rangeRes.headers['content-length']) {
                        totalSize = parseInt(rangeRes.headers['content-length']);
                    }
                } catch (e) {
                    if (axios.isCancel(e)) throw e;
                }
            }
        }

        if (localStat && localStat.size > 0) {
            if (totalSize > 0 && localStat.size === totalSize) {
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Já existe ✓', progress: 100, state: 'completed', parentId: parentId });
                _updateFolderProgress(parentId, 0, true);
                delete state.activeControllers[transferId];
                return;
            }
            if (totalSize === 0) {
                console.warn(`[FileCheck] ${filename}: arquivo local existe (${localStat.size} bytes) mas tamanho remoto desconhecido — pulando.`);
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Já existe ✓', progress: 100, state: 'completed', parentId: parentId });
                _updateFolderProgress(parentId, 0, true);
                delete state.activeControllers[transferId];
                return;
            }
        }

        let actualParts = totalSize > 0 ? parts : 1;
        ranges = [];
        let partsLoaded = false;

        if (totalSize > 0 && await fs.pathExists(partsJsonPath) && await fs.pathExists(partPath)) {
            try {
                const savedState = await fs.readJson(partsJsonPath);
                if (savedState && savedState.totalSize === totalSize && Array.isArray(savedState.ranges) && savedState.ranges.length > 0) {
                    ranges = savedState.ranges;
                    actualParts = savedState.actualParts || ranges.length;
                    partsLoaded = true;
                    console.log(`[Resume] Restoring ${ranges.length} ranges for ${filename}.`);
                }
            } catch (e) {
                console.warn(`[Resume] Failed to load parts metadata for ${filename}:`, e.message);
            }
        }

        if (!partsLoaded) {
            if (totalSize > 0) {
                const minChunkSize = 4 * 1024 * 1024;
                const maxAllowedThreadCount = Math.max(1, Math.ceil(totalSize / minChunkSize));
                actualParts = Math.min(actualParts, maxAllowedThreadCount);
            }

            const chunkSize = totalSize > 0 ? Math.ceil(totalSize / actualParts) : 0;
            ranges = [];
            for (let i = 0; i < actualParts; i++) {
                if (totalSize > 0) {
                    const start = i * chunkSize;
                    const end = i === actualParts - 1 ? totalSize - 1 : start + chunkSize - 1;
                    ranges.push({ start, end, downloaded: 0 });
                } else {
                    ranges.push({ start: 0, end: 0, downloaded: 0 });
                }
            }
        }

        let lastTime = Date.now();
        let lastSize = ranges.reduce((acc, r) => acc + (r.downloaded || 0), 0);
        let lastProgressTime = Date.now();

        let downloadUrl = '';
        let authHeader = '';
        if (state.currentAuthMode === 'webdav' && state.clientConfig) {
            const encodedPath = remotePath.split('/').map(encodeURIComponent).join('/');
            downloadUrl = state.clientConfig.url.endsWith('/') ? `${state.clientConfig.url}${encodedPath.replace(/^\//, '')}` : `${state.clientConfig.url}${encodedPath}`;
            authHeader = 'Basic ' + Buffer.from(state.clientConfig.username + ':' + state.clientConfig.password).toString('base64');
        }

        if (await fs.pathExists(partPath)) {
            fd = await fs.open(partPath, 'r+');
        } else {
            fd = await fs.open(partPath, 'w');
            if (totalSize > 0) {
                await fs.ftruncate(fd, totalSize);
            }
        }

        const downloadPart = async (range, partIndex) => {
            if (totalSize > 0 && range.downloaded >= (range.end - range.start + 1)) {
                return;
            }

            for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                    const initialDownloaded = range.downloaded || 0;
                    let partDownloaded = 0;

                    const anitsuPath = stripLeadingSlash(remotePath);
                    const reqUrl = state.currentAuthMode === 'anitsu'
                        ? `${state.NUVEM_URL}/api/download?path=${encodeURIComponent(anitsuPath)}`
                        : downloadUrl;

                    const reqHeaders = {};
                    if (state.currentAuthMode === 'webdav') {
                        reqHeaders['Authorization'] = authHeader;
                    } else {
                        Object.assign(reqHeaders, anitsuHeaders());
                    }
                    if (totalSize > 0) {
                        const requestStart = range.start + initialDownloaded;
                        reqHeaders['Range'] = `bytes=${requestStart}-${range.end}`;
                    }

                    const response = await axios({
                        url: reqUrl,
                        method: 'GET',
                        headers: reqHeaders,
                        responseType: 'stream',
                        httpAgent: state.httpAgent,
                        httpsAgent: state.httpsAgent,
                        signal: controller.signal
                    });

                    return await new Promise(async (resolve, reject) => {
                        let streamFinished = false;
                        const onAbort = () => {
                            if (!streamFinished) reject(new axios.Cancel('Download cancelled by user'));
                        };
                        controller.signal.addEventListener('abort', onAbort);

                        try {
                            let position = range.start + initialDownloaded;
                            for await (const chunk of response.data) {
                                if (totalSize === 0 && response.headers['content-length'] && state.currentAuthMode === 'anitsu') {
                                    totalSize = parseInt(response.headers['content-length']);
                                }

                                await fs.write(fd, chunk, 0, chunk.length, position);
                                position += chunk.length;
                                partDownloaded += chunk.length;
                                range.downloaded = initialDownloaded + partDownloaded;
                                lastProgressTime = Date.now();

                                const currentTotalDownloaded = ranges.reduce((acc, r) => acc + (r.downloaded || 0), 0);
                                const now = Date.now();
                                if (now - lastTime > 500) {
                                    const diffTime = (now - lastTime) / 1000;
                                    const diffSize = Math.max(0, currentTotalDownloaded - lastSize);
                                    const speedObj = diffSize / diffTime;

                                    const speed = formatBytes(speedObj) + '/s';
                                    const percent = totalSize > 0 ? Math.round((currentTotalDownloaded / totalSize) * 100) : 0;
                                    const etaSeconds = (speedObj > 0 && totalSize > 0) ? (totalSize - currentTotalDownloaded) / speedObj : 0;

                                    state.io.emit('transfer_status', {
                                        id: transferId,
                                        type: 'download',
                                        filename: filename,
                                        status: totalSize > 0 ? `Transferring (${actualParts} threads)` : `Transferring... ${formatBytes(currentTotalDownloaded)}`,
                                        progress: percent,
                                        speed: speed,
                                        eta: Math.round(etaSeconds) + 's',
                                        state: 'active',
                                        parentId: parentId
                                    });

                                    if (totalSize > 0) {
                                        await fs.writeJson(partsJsonPath, {
                                            actualParts,
                                            totalSize,
                                            ranges
                                        }, { spaces: 2 }).catch(() => {});
                                    }

                                    _updateFolderProgressThrottled(parentId, diffSize);

                                    lastTime = now;
                                    lastSize = currentTotalDownloaded;
                                }
                            }
                            streamFinished = true;
                            controller.signal.removeEventListener('abort', onAbort);
                            resolve();
                        } catch (err) {
                            streamFinished = true;
                            controller.signal.removeEventListener('abort', onAbort);
                            reject(err);
                        }
                    });
                } catch (err) {
                    if (axios.isCancel(err) || err.message === 'Download cancelled by user' || controller.signal.aborted) {
                        throw err;
                    }
                    if (attempt === 3) throw err;

                    const status = err.response?.status;
                    if (status === 401 && state.currentAuthMode === 'anitsu') {
                        console.warn(`Thread ${partIndex}: 401 Unauthorized detected. Attempting automatic cookie renewal...`);
                        const renewed = await getOrRenewCookieShared();
                        if (renewed) {
                            console.log(`Thread ${partIndex}: Cookie renewed successfully. Retrying immediately.`);
                            await new Promise(r => setTimeout(r, 500));
                        } else {
                            console.error(`Thread ${partIndex}: Cookie renewal failed. Retrying in 5 seconds...`);
                            await new Promise(r => setTimeout(r, 5000));
                        }
                    } else if (status === 503 || status === 502 || status === 429) {
                        const delay = 2000 * attempt;
                        console.log(`Thread ${partIndex}: ${status} — retry ${attempt + 1} in ${delay}ms`);
                        await new Promise(r => setTimeout(r, delay));
                    } else {
                        console.log(`Thread ${partIndex} failed (status: ${status || err.code || err.message}), retrying attempt ${attempt + 1}...`);
                    }
                }
            }
        };

        const stuckCheckInterval = setInterval(() => {
            const now = Date.now();
            const timeSinceLastProgress = now - lastProgressTime;
            if (timeSinceLastProgress > 30000) {
                console.warn(`[Watcher] Download for ${filename} stuck for ${Math.round(timeSinceLastProgress / 1000)}s. Triggering auto-restart.`);
                if (state.activeControllers[transferId]) {
                    state.activeControllers[transferId].isPaused = true;
                    state.activeControllers[transferId].isAutoRestarting = true;
                    state.activeControllers[transferId].controller.abort();
                }
                clearInterval(stuckCheckInterval);
            }
        }, 10000);

        try {
            await Promise.all(ranges.map((range, idx) => downloadPart(range, idx)));
        } finally {
            clearInterval(stuckCheckInterval);
        }
        await fs.close(fd);
        fd = null;
        await fs.rename(partPath, localPath);
        try { await fs.unlink(partsJsonPath); } catch (e) {}

        state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Concluído', progress: 100, speed: '0 B/s', eta: '0s', state: 'completed', parentId: parentId });

        _updateFolderProgress(parentId, 0, true);

    } catch (error) {
        if (fd) {
            try { await fs.close(fd); } catch (e) {}
        }

        const isPaused = state.activeControllers[transferId]?.isPaused === true;
        const isAutoRestarting = state.activeControllers[transferId]?.isAutoRestarting === true;
        delete state.activeControllers[transferId];

        if (isAutoRestarting) {
            const currentTotalDownloaded = ranges.reduce((acc, r) => acc + (r.downloaded || 0), 0);
            const percent = totalSize > 0 ? Math.round((currentTotalDownloaded / totalSize) * 100) : 0;
            const task = state.downloadQueue.find(t => t.transferId === transferId);
            if (task) {
                task.state = 'queued';
            }
            state.io.emit('transfer_status', {
                id: transferId,
                type: 'download',
                filename: filename,
                status: 'Reiniciando (Conexão inativa)...',
                progress: percent,
                state: 'queued',
                parentId: parentId
            });
        } else if (isPaused) {
            const currentTotalDownloaded = ranges.reduce((acc, r) => acc + (r.downloaded || 0), 0);
            const percent = totalSize > 0 ? Math.round((currentTotalDownloaded / totalSize) * 100) : 0;
            const task = state.downloadQueue.find(t => t.transferId === transferId);
            if (task) {
                task.state = 'paused';
            }
            state.io.emit('transfer_status', {
                id: transferId,
                type: 'download',
                filename: filename,
                status: 'Pausado',
                progress: percent,
                state: 'paused',
                parentId: parentId
            });
        } else {
            try { await fs.unlink(partPath); } catch (e) {}
            try { await fs.unlink(partsJsonPath); } catch (e) {}

            if (axios.isCancel(error) || error.message === 'Download cancelled by user') {
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Cancelado', state: 'failed', parentId: parentId });
            } else {
                console.error('Download error:', error);
                state.io.emit('transfer_status', { id: transferId, type: 'download', filename: filename, status: 'Falhou: ' + error.message, state: 'failed', parentId: parentId });
            }
        }
        throw error;
    }
}

// ─── Folder Progress Helpers ────────────────────────────────────────────────────

function _updateFolderProgress(parentId, diffSize, isDone = false) {
    if (!parentId || !state.folderTrackers[parentId]) return;
    const folder = state.folderTrackers[parentId];

    if (isDone) {
        folder.filesDone++;
        if (folder.filesDone >= folder.totalFiles) {
            state.io.emit('transfer_status', {
                id: parentId, type: 'download', filename: folder.folderName,
                status: 'Concluído', progress: 100, speed: '0 B/s', eta: '0s',
                state: 'completed', isFolder: true
            });
            delete state.folderTrackers[parentId];
        } else {
            state.io.emit('transfer_status', {
                id: parentId, type: 'download', filename: folder.folderName,
                status: `${folder.filesDone}/${folder.totalFiles} arquivos`,
                state: 'active', isFolder: true
            });
        }
    }
}

function _updateFolderProgressThrottled(parentId, diffSize) {
    if (!parentId || !state.folderTrackers[parentId]) return;
    const folder = state.folderTrackers[parentId];
    folder.downloadedSize += diffSize;

    const nowFolder = Date.now();
    if (nowFolder - folder.lastTime > 500) {
        const fDiffTime = (nowFolder - folder.lastTime) / 1000;
        const fDiffSize = Math.max(0, folder.downloadedSize - folder.lastSize);
        const fSpeedObj = fDiffSize / fDiffTime;
        const fSpeed = formatBytes(fSpeedObj) + '/s';
        let fPercent = 0;
        if (folder.totalSize > 0) {
            fPercent = Math.round((folder.downloadedSize / folder.totalSize) * 100);
        }
        const fEtaSecs = fSpeedObj > 0 && folder.totalSize > 0 ? (folder.totalSize - folder.downloadedSize) / fSpeedObj : 0;

        state.io.emit('transfer_status', {
            id: parentId, type: 'download', filename: folder.folderName,
            status: `${folder.filesDone}/${folder.totalFiles} arquivos`,
            progress: fPercent, speed: fSpeed, eta: Math.round(fEtaSecs) + 's',
            state: 'active', isFolder: true
        });

        folder.lastTime = nowFolder;
        folder.lastSize = folder.downloadedSize;
    }
}

// ─── Cleanup ────────────────────────────────────────────────────────────────────

async function cleanIncompleteDownloads(dir) {
    try {
        if (!await fs.pathExists(dir)) return;
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await cleanIncompleteDownloads(fullPath);
            } else if (entry.isFile()) {
                if (entry.name.endsWith('.parts.json') || entry.name.endsWith('.part')) {
                    if (await fs.pathExists(fullPath)) {
                        try {
                            await fs.unlink(fullPath);
                            console.log(`[Limpeza] Removido arquivo temporário: ${fullPath}`);
                        } catch (err) {
                            console.error(`[Limpeza] Erro ao limpar ${fullPath}:`, err);
                        }
                    }
                }
            }
        }
    } catch (e) {
        console.error('[Limpeza] Erro ao escanear diretório:', e);
    }
}

module.exports = { enqueueFile, enqueueFolder, processQueue, cleanIncompleteDownloads };
