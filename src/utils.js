const { exec, execFile, execSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function sanitizeFilename(name) {
    if (!name) return name;
    return name
        .replace(/[<>?*|/\\]/g, '_')
        .replace(/:/g, '-')
        .replace(/"/g, "'")
        .replace(/[\s.]+$/, '')
        .replace(/^\s+/, '')
        .replace(/[\x00-\x1F\x7F]/g, '');
}

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024, sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function stripLeadingSlash(p) {
    if (!p || p === '/') return '';
    return p.startsWith('/') ? p.substring(1) : p;
}

function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function commandExists(cmd) {
    try {
        const finder = process.platform === 'win32' ? `where ${cmd}` : `which ${cmd}`;
        execSync(finder, { stdio: ['ignore', 'pipe', 'ignore'] });
        return true;
    } catch {
        return false;
    }
}

function openBrowser(url, { appMode = false } = {}) {
    const platform = process.platform;

    if (platform === 'linux') {
        if (appMode && commandExists('omarchy-launch-webapp')) {
            const child = spawn('omarchy-launch-webapp', [url], {
                detached: true,
                stdio: 'ignore'
            });
            child.on('error', (err) => console.error('[Browser] Failed to launch webapp:', err.message));
            child.unref();
            return;
        }

        const opener = commandExists('xdg-open')
            ? ['xdg-open', [url]]
            : (commandExists('gio') ? ['gio', ['open', url]] : (commandExists('kde-open') ? ['kde-open', [url]] : ['xdg-open', [url]]));
        const child = spawn(opener[0], opener[1], {
            detached: true,
            stdio: 'ignore'
        });
        child.on('error', (err) => console.error(`[Browser] Failed to open via ${opener[0]}:`, err.message));
        child.unref();
        return;
    }

    const safeUrl = url.replace(/"/g, '%22');
    if (platform === 'win32') {
        execFile('powershell', ['-NoProfile', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`], (err) => {
            if (err) {
                exec(`start "" "${safeUrl}"`, (err2) => {
                    if (err2) console.error('[Browser] Failed to open:', err2.message);
                });
            }
        });
    } else if (platform === 'darwin') {
        const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
        child.on('error', (err) => console.error('[Browser] Failed to open:', err.message));
        child.unref();
    }
}

function openPathInFileManager(targetPath) {
    return new Promise((resolve, reject) => {
        if (!targetPath || !fs.existsSync(targetPath)) {
            return reject(new Error('Diretório não encontrado.'));
        }
        const cmd = process.platform === 'linux'
            ? 'xdg-open'
            : (process.platform === 'darwin' ? 'open' : 'explorer');

        const child = spawn(cmd, [targetPath], { detached: true, stdio: 'ignore' });
        child.on('error', reject);
        child.unref();
        resolve(true);
    });
}

function detectFolderPicker() {
    if (process.platform === 'win32') return 'powershell';
    if (process.platform === 'darwin') return 'osascript';
    if (process.platform !== 'linux') return null;
    if (commandExists('zenity')) return 'zenity';
    if (commandExists('kdialog')) return 'kdialog';
    if (commandExists('yad')) return 'yad';
    if (commandExists('qarma')) return 'qarma';
    if (commandExists('python3')) {
        try {
            execSync('python3 -c "import tkinter"', { stdio: 'ignore', timeout: 1500 });
            return 'python3-tk';
        } catch {}
    }
    return null;
}

function runNativePicker({ mode = 'directory', initialPath = os.homedir(), title = 'Selecionar — AniGUI' } = {}) {
    return new Promise((resolve, reject) => {
        const picker = detectFolderPicker();
        if (!picker) {
            return reject(new Error('Nenhum seletor gráfico do sistema disponível. Digite o caminho manualmente.'));
        }

        let initDir = initialPath || os.homedir();
        try {
            if (fs.existsSync(initDir) && fs.statSync(initDir).isFile()) {
                initDir = path.dirname(initDir);
            }
            if (!fs.existsSync(initDir)) {
                if (process.platform === 'win32') {
                    initDir = mode === 'file' ? 'C:\\Program Files' : os.homedir();
                } else {
                    initDir = mode === 'file' && fs.existsSync('/usr/bin') ? '/usr/bin' : os.homedir();
                }
            }
        } catch {
            initDir = os.homedir();
        }
        const dirWithSlash = initDir.endsWith('/') ? initDir : initDir + '/';

        let cmd = picker;
        let args = [];

        if (picker === 'powershell') {
            cmd = 'powershell.exe';
            const psTitle = String(title).replace(/'/g, "''");
            const psInit = String(initDir).replace(/'/g, "''");
            const psPrefix = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true };';
            const script = mode === 'directory'
                ? `${psPrefix} $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${psTitle}'; $d.SelectedPath = '${psInit}'; if ($d.ShowDialog($top) -eq 'OK') { Write-Output $d.SelectedPath }`
                : `${psPrefix} $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = '${psTitle}'; $d.InitialDirectory = '${psInit}'; $d.Filter = 'Executáveis (*.exe)|*.exe|Todos os arquivos (*.*)|*.*'; if ($d.ShowDialog($top) -eq 'OK') { Write-Output $d.FileName }`;
            args = ['-NoProfile', '-STA', '-Command', script];
        } else if (picker === 'zenity' || picker === 'qarma') {
            args = ['--file-selection', `--title=${title}`, `--filename=${dirWithSlash}`];
            if (mode === 'directory') args.push('--directory');
        } else if (picker === 'yad') {
            args = ['--file', `--title=${title}`, `--filename=${dirWithSlash}`];
            if (mode === 'directory') args.push('--directory');
        } else if (picker === 'kdialog') {
            args = mode === 'directory'
                ? ['--getexistingdirectory', initDir, '--title', title]
                : ['--getopenfilename', initDir, '--title', title];
        } else if (picker === 'python3-tk') {
            cmd = 'python3';
            const pyFn = mode === 'directory' ? 'askdirectory' : 'askopenfilename';
            args = [
                '-c',
                `import tkinter as tk, sys; from tkinter import filedialog; r = tk.Tk(); r.withdraw(); p = filedialog.${pyFn}(initialdir=sys.argv[1], title=sys.argv[2]); print(p or '')`,
                initDir,
                title
            ];
        } else if (picker === 'osascript') {
            cmd = 'osascript';
            const verb = mode === 'directory' ? 'choose folder' : 'choose file';
            args = ['-e', `POSIX path of (${verb} with prompt "${title.replace(/"/g, '\\"')}")`];
        }

        execFile(cmd, args, { encoding: 'utf8' }, (err, stdout) => {
            if (err) {
                // Exit code 1 or 252 means user cancelled the dialog
                if (err.code === 1 || err.code === 252) return resolve(null);
                return reject(err);
            }
            const picked = (stdout || '').trim();
            resolve(picked || null);
        });
    });
}

function pickFolderNative(initialDir = os.homedir()) {
    return runNativePicker({
        mode: 'directory',
        initialPath: initialDir,
        title: 'Selecionar pasta de downloads — AniGUI'
    });
}

function pickFileNative(initialPath = (process.platform === 'win32' ? 'C:\\Program Files' : '/usr/bin'), title = 'Selecionar executável do player — AniGUI') {
    return runNativePicker({
        mode: 'file',
        initialPath,
        title
    });
}

function getDiskSpace(targetDir) {
    try {
        if (typeof fs.statfsSync !== 'function') return null;
        const stats = fs.statfsSync(targetDir);
        const freeBytes = Number(stats.bavail) * Number(stats.bsize);
        const totalBytes = Number(stats.blocks) * Number(stats.bsize);
        return { freeBytes, totalBytes };
    } catch {
        return null;
    }
}

function getOmarchyThemeColors() {
    if (process.platform !== 'linux') return null;
    const tomlPath = path.join(os.homedir(), '.config', 'omarchy', 'current', 'theme', 'colors.toml');
    try {
        if (!fs.existsSync(tomlPath)) return null;
        const content = fs.readFileSync(tomlPath, 'utf8');
        const colors = {};
        for (const rawLine of content.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const match = line.match(/^([a-zA-Z0-9_]+)\s*=\s*["'](#[0-9a-fA-F]{6})["']/);
            if (match) colors[match[1]] = match[2];
        }
        if (!colors.background || !colors.foreground) return null;
        return colors;
    } catch {
        return null;
    }
}

function pLimit(concurrency) {
    const queue = [];
    let activeCount = 0;
    const next = () => {
        if (queue.length === 0) return;
        if (activeCount >= concurrency) return;
        activeCount++;
        const { fn, resolve, reject } = queue.shift();
        fn().then(resolve, reject).finally(() => {
            activeCount--;
            next();
        });
        next();
    };
    return (fn) => new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
    });
}

module.exports = {
    sanitizeFilename,
    formatBytes,
    stripLeadingSlash,
    naturalCompare,
    commandExists,
    openBrowser,
    openPathInFileManager,
    detectFolderPicker,
    pickFolderNative,
    pickFileNative,
    getDiskSpace,
    getOmarchyThemeColors,
    pLimit
};
