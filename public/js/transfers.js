/**
 * Transfers UI — manages the download/upload progress panel cards.
 * All functions that handle inline onclick attributes are exposed on window.
 */
import { state } from './state.js';
import { formatBytes, pathBasename } from './utils.js';

// ─── Helpers ───────────────────────────────────────────────────────────────────

function translateStatus(status) {
    if (!status) return '';
    let s = status.trim();
    if (s === 'Paused in Queue') return 'Pausado na Fila';
    if (s === 'Paused') return 'Pausado';
    if (s === 'Queued') return 'Na Fila';
    if (s === 'Gathering files...') return 'Coletando arquivos...';
    if (s === 'Completed (Empty)') return 'Concluído (Vazio)';
    if (s === 'Already exists V') return 'Já existe ✓';
    if (s === 'Completed (All files skipped)') return 'Concluído (Arquivos ignorados)';
    if (s === 'Cancelled') return 'Cancelado';
    if (s.startsWith('Failed:')) return 'Falhou: ' + s.substring(7);
    if (s === 'Initializing') return 'Inicializando';
    if (s === 'Completed') return 'Concluído';
    if (s === 'Starting') return 'Iniciando';
    if (s === 'Wait') return 'Aguardando';
    if (s === 'Transferring') return 'Transferindo';
    if (s.startsWith('Transferring...')) return 'Transferindo...' + s.substring(15);
    const threadMatch = s.match(/^Transferring\s+\((\d+)\s+threads\)$/i);
    if (threadMatch) return `Transferindo (${threadMatch[1]} conexões)`;
    const filesMatch = s.match(/^(\d+)\/(\d+)\s+files$/i);
    if (filesMatch) return `${filesMatch[1]}/${filesMatch[2]} arquivos`;
    return status;
}

function formatETA(eta) {
    if (!eta || eta === '--') return '--';
    let cleanEta = eta.toString().trim();
    if (cleanEta.startsWith('ETA: ')) cleanEta = cleanEta.substring(5);
    let seconds = parseInt(cleanEta.replace(/[^\d]/g, ''), 10);
    if (isNaN(seconds)) return eta;
    if (seconds <= 0) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    let parts = [];
    if (h > 0) parts.push(`${h}h`);
    if (m > 0 || h > 0) parts.push(`${m}m`);
    parts.push(`${s}s`);
    return parts.join(' ');
}

// ─── Transfer Card ──────────────────────────────────────────────────────────────

export function createTransferCard(id, type, isFolder, parentId) {
    const transferList = document.getElementById('transfer-list');
    if (!transferList) return;

    if (state.activeTransfers[id]) return; // Already exists

    const div = document.createElement('div');

    if (parentId) {
        div.className = 'transfer-sub-item';
        div.id = `tf-${encodeURIComponent(id)}`;
        div.innerHTML = `<span class="tf-sub-name" title="${id}">${pathBasename(id)}</span> <span class="tf-sub-status" id="ts-${encodeURIComponent(id)}">Aguardando</span>`;

        let parentCard = state.activeTransfers[parentId];
        if (!parentCard) {
            createTransferCard(parentId, type, true);
            parentCard = state.activeTransfers[parentId];
        }

        if (parentCard) {
            let tooltip = parentCard.querySelector('.transfer-tooltip');
            if (!tooltip) {
                tooltip = document.createElement('div');
                tooltip.className = 'transfer-tooltip';
                parentCard.appendChild(tooltip);
                parentCard.addEventListener('mouseenter', () => tooltip.classList.add('visible'));
                parentCard.addEventListener('mouseleave', () => tooltip.classList.remove('visible'));
            }
            tooltip.prepend(div);
        }
        state.activeTransfers[id] = div;
        return;
    }

    div.className = 'transfer-item';
    div.id = `tf-${encodeURIComponent(id)}`;

    const iconClass = isFolder ? 'fa-folder' : (type === 'download' ? 'fa-arrow-down' : 'fa-arrow-up');
    const iconColor = isFolder ? '#ffd3b6' : (type === 'download' ? 'var(--accent-purple)' : '#a8e6cf');
    const icon = `<i class="fa-solid ${iconClass}" style="color:${iconColor}"></i>`;

    div.innerHTML = `
        <div class="transfer-header">
            <div class="transfer-filename" title="${id}">${icon} ${id}</div>
            <div class="transfer-header-right">
                <div class="transfer-status" id="ts-${encodeURIComponent(id)}">Aguardando</div>
            </div>
        </div>
        <div class="transfer-progress-bg">
            <div class="transfer-progress-bar" id="tp-${encodeURIComponent(id)}"></div>
        </div>
        <div class="transfer-details">
            <div class="transfer-controls">
                <button class="btn-tf-action action-pause" onclick="toggleTransferPause('${id.replace(/'/g, "\\'")}');" title="Pausar/Retomar"><i class="fa-solid fa-pause"></i></button>
                <button class="btn-tf-action action-cancel" onclick="cancelTransfer('${id.replace(/'/g, "\\'")}');" title="Cancelar Transferência"><i class="fa-solid fa-xmark"></i></button>
                <button class="btn-tf-action action-clear hidden" onclick="clearSingleTransfer('${id.replace(/'/g, "\\'")}');" title="Limpar da Lista"><i class="fa-solid fa-broom"></i></button>
            </div>
            <div class="transfer-stats">
                <span class="td-speed" id="tsp-${encodeURIComponent(id)}">0 B/s</span>
                <span class="td-eta" id="te-${encodeURIComponent(id)}">--</span>
            </div>
        </div>
    `;

    transferList.prepend(div);
    state.activeTransfers[id] = div;
}

export function handleTransferStatus(data) {
    const { id, status, progress, speed, eta, state: itemState, isFolder, parentId } = data;
    const safeId = encodeURIComponent(id);

    if (!state.activeTransfers[id]) {
        createTransferCard(id, data.type, isFolder, parentId);
    }

    const tStatus = document.getElementById(`ts-${safeId}`);
    const tBar = document.getElementById(`tp-${safeId}`);
    const tSpeed = document.getElementById(`tsp-${safeId}`);
    const tEta = document.getElementById(`te-${safeId}`);
    const card = document.getElementById(`tf-${safeId}`);

    if (tStatus) {
        if (parentId && status === 'Completed') tStatus.innerText = '✓';
        else tStatus.innerText = progress !== undefined ? `${translateStatus(status)} (${progress}%)` : translateStatus(status);
    }

    if (tBar && progress !== undefined) tBar.style.width = `${progress}%`;

    let displaySpeed = speed;
    let displayEta = eta;
    if (itemState === 'paused' || itemState === 'failed') {
        displaySpeed = '--';
        displayEta = '--';
    }

    if (tSpeed && displaySpeed !== undefined) tSpeed.innerText = displaySpeed;
    if (tEta && displayEta !== undefined) {
        if (displayEta === '--') {
            tEta.innerText = '--';
        } else {
            const formatted = formatETA(displayEta);
            tEta.innerText = formatted === '--' ? '--' : 'ETA: ' + formatted;
        }
    }

    if (card && itemState) {
        card.classList.remove('state-queued', 'state-active', 'state-paused', 'state-completed', 'state-failed');
        card.classList.add(`state-${itemState}`);
        if (parentId && itemState === 'completed') {
            card.style.opacity = '0.7';
        }
        const pauseBtn = card.querySelector('.action-pause');
        const cancelBtn = card.querySelector('.action-cancel');
        const clearBtn = card.querySelector('.action-clear');

        if (itemState === 'completed' || itemState === 'failed') {
            if (pauseBtn) pauseBtn.classList.add('hidden');
            if (cancelBtn) cancelBtn.classList.add('hidden');
            if (clearBtn) clearBtn.classList.remove('hidden');
        } else {
            if (pauseBtn) pauseBtn.classList.remove('hidden');
            if (cancelBtn) cancelBtn.classList.remove('hidden');
            if (clearBtn) clearBtn.classList.add('hidden');

            if (pauseBtn) {
                const icon = pauseBtn.querySelector('i');
                if (icon) {
                    if (itemState === 'paused') {
                        icon.className = 'fa-solid fa-play';
                        pauseBtn.title = 'Retomar Transferência';
                    } else {
                        icon.className = 'fa-solid fa-pause';
                        pauseBtn.title = 'Pausar Transferência';
                    }
                }
            }
        }
    }

    if (!parentId && status && (status === 'Completed' || status.startsWith('Failed') || status === 'Cancelado' || itemState === 'failed')) {
        if (tEta) tEta.innerText = '--';
        if (tSpeed) tSpeed.innerText = '--';
        setTimeout(() => {
            const mcard = document.getElementById(`tf-${safeId}`);
            if (mcard) mcard.style.opacity = '0.5';
        }, 3000);
    }
}

export async function clearCompletedTransfers() {
    const transferList = document.getElementById('transfer-list');
    if (!transferList) return;

    const cards = transferList.querySelectorAll('.transfer-item');
    cards.forEach(card => {
        if (card.classList.contains('state-completed') || card.classList.contains('state-failed')) {
            for (const [id, el] of Object.entries(state.activeTransfers)) {
                if (el === card) {
                    delete state.activeTransfers[id];
                    break;
                }
            }
            card.remove();
        }
    });

    try {
        await fetch('/api/queue/clear-completed', { method: 'POST' });
    } catch (e) {
        console.error('Falha ao limpar transferências no servidor:', e);
    }
}

// ─── Window-exposed Functions (for inline onclick handlers) ──────────────────

window.toggleTransferPause = function(id) {
    fetch('/api/queue/toggle-pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    }).catch(e => console.error('Failed to toggle pause:', e));
};

window.cancelTransfer = async function(id) {
    await fetch('/api/queue/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
    });
};

window.clearSingleTransfer = async function(id) {
    const card = document.getElementById(`tf-${encodeURIComponent(id)}`);
    if (card) card.remove();
    if (state.activeTransfers[id]) delete state.activeTransfers[id];

    try {
        await fetch('/api/queue/clear-single', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id })
        });
    } catch (e) {
        console.error('Falha ao limpar transferência:', e);
    }
};
