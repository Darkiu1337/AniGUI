/**
 * Frontend utility functions: HTML escaping, formatting, toast, and dynamic themes.
 */

export function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024, sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function formatDate(dateString) {
    return new Date(dateString).toLocaleString();
}

export function pathBasename(str) {
    return str.split('\\').pop().split('/').pop();
}

export function ensureLeadingSlash(p) {
    if (!p) return '/';
    return p.startsWith('/') ? p : '/' + p;
}

export function showToast(msg, type = 'success', duration = 4000) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    const icon = toast.querySelector('.toast-icon');
    const msgEl = toast.querySelector('.toast-msg');
    const bar = toast.querySelector('.toast-bar');

    icon.innerHTML = type === 'success'
        ? '<i class="fa-solid fa-circle-check"></i>'
        : '<i class="fa-solid fa-circle-xmark"></i>';
    msgEl.textContent = msg;

    toast.className = `toast-${type}`;
    bar.style.transition = 'none';
    bar.style.width = '100%';
    void toast.offsetWidth;
    toast.classList.add('show');

    requestAnimationFrame(() => {
        bar.style.transition = `width ${duration}ms linear`;
        bar.style.width = '0%';
    });

    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
        toast.classList.remove('show');
    }, duration);
}

function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16)
    };
}

function mixHex(hex1, hex2, weight) {
    const a = hexToRgb(hex1);
    const b = hexToRgb(hex2);
    const r = Math.round(a.r * (1 - weight) + b.r * weight);
    const g = Math.round(a.g * (1 - weight) + b.g * weight);
    const bl = Math.round(a.b * (1 - weight) + b.b * weight);
    return `#${[r, g, bl].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

const OMARCHY_VARS = [
    '--bg-primary', '--bg-secondary', '--bg-tertiary',
    '--accent-primary', '--accent-secondary', '--accent-gradient',
    '--accent-purple', '--accent-purple-hover',
    '--text-primary', '--text-secondary', '--text-muted',
    '--glass-bg', '--glass-border',
    '--danger', '--success', '--warning',
    '--icon-folder', '--icon-video', '--icon-subtitle', '--icon-generic'
];

function clearOmarchyVars() {
    const root = document.documentElement;
    OMARCHY_VARS.forEach(v => root.style.removeProperty(v));
}

async function applyOmarchyDynamicPalette() {
    try {
        const res = await fetch('/api/system/omarchy-theme');
        const data = await res.json();
        if (!data.available || !data.colors) return;

        const c = data.colors;
        const bg = c.background || '#0f1117';
        const fg = c.foreground || '#f3f4f6';
        const accent = c.accent || c.color4 || '#6366f1';
        const accent2 = c.color5 || c.color6 || accent;
        const green = c.color2 || '#10b981';
        const red = c.color1 || '#f43f5e';
        const yellow = c.color3 || '#f59e0b';
        const bg2 = mixHex(bg, fg, 0.05);
        const bg3 = mixHex(bg, fg, 0.10);
        const bgRgb = hexToRgb(bg2);
        const accRgb = hexToRgb(accent);

        const root = document.documentElement;
        root.style.setProperty('--bg-primary', bg);
        root.style.setProperty('--bg-secondary', bg2);
        root.style.setProperty('--bg-tertiary', bg3);
        root.style.setProperty('--accent-primary', accent);
        root.style.setProperty('--accent-secondary', accent2);
        root.style.setProperty('--accent-gradient', `linear-gradient(135deg, ${accent} 0%, ${accent2} 100%)`);
        root.style.setProperty('--accent-purple', accent);
        root.style.setProperty('--accent-purple-hover', accent2);
        root.style.setProperty('--text-primary', fg);
        root.style.setProperty('--text-secondary', mixHex(fg, bg, 0.34));
        root.style.setProperty('--text-muted', mixHex(fg, bg, 0.54));
        root.style.setProperty('--glass-bg', `rgba(${bgRgb.r}, ${bgRgb.g}, ${bgRgb.b}, 0.78)`);
        root.style.setProperty('--glass-border', `rgba(${accRgb.r}, ${accRgb.g}, ${accRgb.b}, 0.18)`);
        root.style.setProperty('--danger', red);
        root.style.setProperty('--success', green);
        root.style.setProperty('--warning', yellow);
        root.style.setProperty('--icon-folder', accent);
        root.style.setProperty('--icon-video', green);
        root.style.setProperty('--icon-subtitle', yellow);
        root.style.setProperty('--icon-generic', mixHex(fg, bg, 0.35));

        const omarchyDot = document.querySelector('.swatch-dot-omarchy');
        if (omarchyDot) omarchyDot.style.background = `linear-gradient(135deg, ${accent}, ${accent2})`;
    } catch {}
}

export function applyTheme(themeName) {
    clearOmarchyVars();
    if (themeName === 'omarchy') {
        document.documentElement.setAttribute('data-theme', 'omarchy');
        applyOmarchyDynamicPalette();
    } else if (themeName && themeName !== 'default') {
        document.documentElement.setAttribute('data-theme', themeName);
    } else {
        document.documentElement.removeAttribute('data-theme');
    }

    document.querySelectorAll('#theme-swatches .theme-swatch').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.themeValue === (themeName || 'default'));
    });
}
