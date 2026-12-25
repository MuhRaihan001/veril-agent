'use strict';

/**
 * Background Daemon & Windows Boot Auto-Start Manager for Veril.
 *
 * - Runs `server.js` as a detached, windowless background process (`windowsHide: true`,
 *   `detached: true`, `unref()`) so it survives closing the terminal and stays alive until
 *   stopped via `veril daemon stop` or Task Manager (End Task).
 * - Manages optional auto-start on Windows boot/login via a hidden VBScript launcher in
 *   the user's Windows Startup folder (zero Administrator privileges required).
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { loadConfig, saveConfig } = require('../agents/utils/config');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_ENTRY = path.join(ROOT, 'server.js');
const DATA_DIR = path.join(ROOT, 'data');
const PID_FILE = path.join(DATA_DIR, 'daemon.pid');
const LOG_FILE = path.join(DATA_DIR, 'daemon-debug.log');

function getStartupDir() {
    if (process.platform !== 'win32') return null;
    const appData = process.env.APPDATA;
    if (!appData) return null;
    return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

function getStartupScriptPath() {
    const dir = getStartupDir();
    return dir ? path.join(dir, 'VerilDaemon.vbs') : null;
}

function readPidRecord() {
    if (!fs.existsSync(PID_FILE)) return null;
    try {
        return JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
    } catch {
        return null;
    }
}

function writePidRecord(record) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, JSON.stringify(record, null, 2), 'utf8');
}

function removePidRecord() {
    try {
        if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
    } catch { /* ignore */ }
}

function isProcessAlive(pid) {
    if (!pid || typeof pid !== 'number' || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err && err.code === 'EPERM';
    }
}

function isAutoStartEnabled() {
    const vbsPath = getStartupScriptPath();
    if (!vbsPath) return false;
    return fs.existsSync(vbsPath);
}

function enableAutoStart() {
    if (process.platform !== 'win32') {
        throw new Error('Auto-start on boot is currently implemented for Windows only.');
    }
    const startupDir = getStartupDir();
    const vbsPath = getStartupScriptPath();
    if (!startupDir || !vbsPath) {
        throw new Error('Could not locate Windows Startup folder (%APPDATA%).');
    }
    fs.mkdirSync(startupDir, { recursive: true });

    const nodeExe = process.execPath.replace(/"/g, '""');
    const serverJs = SERVER_ENTRY.replace(/"/g, '""');
    const workDir = ROOT.replace(/"/g, '""');

    // Window style 0 = completely hidden (no console window flashes on boot)
    const vbs = [
        '\' Veril Autonomous Daemon — Auto-Start on Windows Boot',
        'Set sh = CreateObject("WScript.Shell")',
        `sh.CurrentDirectory = "${workDir}"`,
        `sh.Run """${nodeExe}"" ""${serverJs}""", 0, False`,
        '',
    ].join('\r\n');

    fs.writeFileSync(vbsPath, vbs, 'utf8');

    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            autoStartOnBoot: true,
        },
    });

    return { ok: true, enabled: true, startupPath: vbsPath };
}

function disableAutoStart() {
    const vbsPath = getStartupScriptPath();
    if (vbsPath && fs.existsSync(vbsPath)) {
        fs.unlinkSync(vbsPath);
    }

    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            autoStartOnBoot: false,
        },
    });

    return { ok: true, enabled: false, startupPath: vbsPath };
}

function setAutoStart(enabled) {
    return enabled ? enableAutoStart() : disableAutoStart();
}

function getBackgroundStatus() {
    const rec = readPidRecord();
    const running = Boolean(rec && isProcessAlive(rec.pid));
    if (rec && !running) {
        removePidRecord();
    }
    return {
        running,
        pid: running ? rec.pid : null,
        startedAt: running ? rec.startedAt : null,
        port: running ? rec.port : (Number(process.env.PORT) || 3000),
        debug: running ? (rec.debug !== false) : null,
        autoStartOnBoot: isAutoStartEnabled(),
        startupPath: getStartupScriptPath(),
        logFile: LOG_FILE,
        pidFile: PID_FILE,
    };
}

function startBackground({ port = Number(process.env.PORT) || 3000, debug = true } = {}) {
    const status = getBackgroundStatus();
    if (status.running) {
        return {
            ok: true,
            alreadyRunning: true,
            pid: status.pid,
            port: status.port,
            debug: status.debug,
            logFile: LOG_FILE,
        };
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });
    const debugEnabled = debug !== false;
    const outFd = debugEnabled ? fs.openSync(LOG_FILE, 'a') : null;

    const child = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: ROOT,
        detached: true,
        windowsHide: true,
        stdio: debugEnabled ? ['ignore', outFd, outFd] : 'ignore',
        env: {
            ...process.env,
            PORT: String(port),
            VERIL_BACKGROUND: '1',
            VERIL_DEBUG: debugEnabled ? '1' : '0',
        },
    });

    child.unref();
    if (outFd !== null) {
        try { fs.closeSync(outFd); } catch { /* ignore */ }
    }

    const record = {
        pid: child.pid,
        port,
        debug: debugEnabled,
        startedAt: new Date().toISOString(),
        cwd: ROOT,
    };
    writePidRecord(record);

    return {
        ok: true,
        alreadyRunning: false,
        pid: child.pid,
        port,
        debug: debugEnabled,
        logFile: LOG_FILE,
    };
}

function stopBackground() {
    const rec = readPidRecord();
    if (!rec || !isProcessAlive(rec.pid)) {
        removePidRecord();
        return { ok: true, wasRunning: false, pid: null };
    }

    const pid = rec.pid;
    try {
        process.kill(pid, 'SIGTERM');
    } catch {
        // Fallback for Windows if SIGTERM fails
        if (process.platform === 'win32') {
            spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        }
    }

    // Double-check on Windows and force terminate if still alive
    if (process.platform === 'win32' && isProcessAlive(pid)) {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    }

    removePidRecord();
    return { ok: true, wasRunning: true, pid };
}

function tailLogs(lines = 40) {
    if (!fs.existsSync(LOG_FILE)) return '';
    const content = fs.readFileSync(LOG_FILE, 'utf8');
    return content.split(/\r?\n/).slice(-lines).join('\n');
}

function getCliShortcutPath() {
    if (process.platform !== 'win32') return null;
    const appData = process.env.APPDATA;
    if (!appData) return null;
    return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Veril Chat.lnk');
}

function normalizeHotkey(raw) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return 'Ctrl+Alt+V';
    const parts = cleaned.split('+').map(p => p.trim()).filter(Boolean);
    if (parts.length < 2) {
        throw new Error('Hotkey must include at least one modifier and a key (e.g. Ctrl+Alt+V or Ctrl+Shift+V).');
    }
    return parts.map(p => {
        const low = p.toLowerCase();
        if (low === 'ctrl' || low === 'control') return 'Ctrl';
        if (low === 'alt') return 'Alt';
        if (low === 'shift') return 'Shift';
        return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
    }).join('+');
}

function getCliShortcutStatus() {
    const shortcutPath = getCliShortcutPath();
    const cfg = loadConfig();
    const installed = Boolean(shortcutPath && fs.existsSync(shortcutPath));
    return {
        installed,
        hotkey: installed ? (cfg.autonomous?.cliShortcutHotkey || 'Ctrl+Alt+V') : null,
        shortcutPath,
    };
}

function installCliShortcut(hotkeyInput = 'Ctrl+Alt+V') {
    if (process.platform !== 'win32') {
        throw new Error('Global CLI shortcut is currently supported on Windows only.');
    }
    const hotkey = normalizeHotkey(hotkeyInput);
    const shortcutPath = getCliShortcutPath();
    if (!shortcutPath) throw new Error('Could not locate Windows Start Menu Programs folder (%APPDATA%).');

    fs.mkdirSync(path.dirname(shortcutPath), { recursive: true });
    const cliEntry = path.join(ROOT, 'src', 'cli', 'index.js');

    // Prefer Windows Terminal (wt.exe) if installed for crisp UTF-8 rendering, else node.exe directly
    const wtCheck = spawnSync('where.exe', ['wt.exe'], { encoding: 'utf8', stdio: 'pipe', windowsHide: true });
    const hasWt = wtCheck.status === 0 && Boolean((wtCheck.stdout || '').trim());
    const targetPath = hasWt ? 'wt.exe' : process.execPath;
    const args = hasWt
        ? `-d "${ROOT}" --title "Veril Chat" "${process.execPath}" "${cliEntry}" chat --resume`
        : `"${cliEntry}" chat --resume`;

    const psEscape = s => String(s).replace(/'/g, "''");
    const psCmd = [
        '$ws = New-Object -ComObject WScript.Shell;',
        `$sc = $ws.CreateShortcut('${psEscape(shortcutPath)}');`,
        `$sc.TargetPath = '${psEscape(targetPath)}';`,
        `$sc.Arguments = '${psEscape(args)}';`,
        `$sc.WorkingDirectory = '${psEscape(ROOT)}';`,
        `$sc.Hotkey = '${psEscape(hotkey)}';`,
        '$sc.Description = \'Reopen Veril CLI Chat (resumes last session)\';',
        '$sc.Save();',
    ].join(' ');

    const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', psCmd], { encoding: 'utf8', windowsHide: true });
    if (res.status !== 0) {
        throw new Error(`Failed to create Windows shortcut: ${(res.stderr || res.stdout || '').trim()}`);
    }

    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            cliShortcutHotkey: hotkey,
        },
    });

    return { ok: true, installed: true, hotkey, shortcutPath, terminal: hasWt ? 'Windows Terminal (wt.exe)' : 'Node Console' };
}

function removeCliShortcut() {
    const shortcutPath = getCliShortcutPath();
    if (shortcutPath && fs.existsSync(shortcutPath)) {
        fs.unlinkSync(shortcutPath);
    }
    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            cliShortcutHotkey: '',
        },
    });
    return { ok: true, installed: false, shortcutPath };
}

function getWebShortcutPath() {
    if (process.platform !== 'win32') return null;
    const appData = process.env.APPDATA;
    if (!appData) return null;
    return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Veril Web.lnk');
}

function getWebLauncherVbsPath() {
    return path.join(DATA_DIR, 'open-web.vbs');
}

function getWebShortcutStatus() {
    const shortcutPath = getWebShortcutPath();
    const cfg = loadConfig();
    const installed = Boolean(shortcutPath && fs.existsSync(shortcutPath));
    return {
        installed,
        hotkey: installed ? (cfg.autonomous?.webShortcutHotkey || 'Ctrl+Alt+W') : null,
        shortcutPath,
    };
}

function installWebShortcut(hotkeyInput = 'Ctrl+Alt+W') {
    if (process.platform !== 'win32') {
        throw new Error('Global Web Daemon shortcut is currently supported on Windows only.');
    }
    const hotkey = normalizeHotkey(hotkeyInput);
    const shortcutPath = getWebShortcutPath();
    if (!shortcutPath) throw new Error('Could not locate Windows Start Menu Programs folder (%APPDATA%).');

    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(shortcutPath), { recursive: true });

    const cliEntry = path.join(ROOT, 'src', 'cli', 'index.js');
    const vbsPath = getWebLauncherVbsPath();
    const nodeExe = process.execPath.replace(/"/g, '""');
    const cliEsc = cliEntry.replace(/"/g, '""');
    const workDir = ROOT.replace(/"/g, '""');

    // Hidden VBS launcher so pressing the hotkey opens the browser with ZERO terminal flash
    const vbs = [
        '\' Veril Web Daemon — Hidden Browser Launcher',
        'Set sh = CreateObject("WScript.Shell")',
        `sh.CurrentDirectory = "${workDir}"`,
        `sh.Run """${nodeExe}"" ""${cliEsc}"" open", 0, False`,
        '',
    ].join('\r\n');
    fs.writeFileSync(vbsPath, vbs, 'utf8');

    const psEscape = s => String(s).replace(/'/g, "''");
    const psCmd = [
        '$ws = New-Object -ComObject WScript.Shell;',
        `$sc = $ws.CreateShortcut('${psEscape(shortcutPath)}');`,
        '$sc.TargetPath = \'wscript.exe\';',
        `$sc.Arguments = '"${psEscape(vbsPath)}"';`,
        `$sc.WorkingDirectory = '${psEscape(ROOT)}';`,
        `$sc.Hotkey = '${psEscape(hotkey)}';`,
        '$sc.Description = \'Open Veril Web Workspace (auto-starts daemon if needed)\';',
        '$sc.Save();',
    ].join(' ');

    const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', psCmd], { encoding: 'utf8', windowsHide: true });
    if (res.status !== 0) {
        throw new Error(`Failed to create Web shortcut: ${(res.stderr || res.stdout || '').trim()}`);
    }

    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            webShortcutHotkey: hotkey,
        },
    });

    return { ok: true, installed: true, hotkey, shortcutPath };
}

function removeWebShortcut() {
    const shortcutPath = getWebShortcutPath();
    const vbsPath = getWebLauncherVbsPath();
    if (shortcutPath && fs.existsSync(shortcutPath)) fs.unlinkSync(shortcutPath);
    if (vbsPath && fs.existsSync(vbsPath)) fs.unlinkSync(vbsPath);

    const cfg = loadConfig();
    saveConfig({
        autonomous: {
            ...(cfg.autonomous || {}),
            webShortcutHotkey: '',
        },
    });
    return { ok: true, installed: false, shortcutPath };
}

async function openWebDaemon({ port = Number(process.env.PORT) || 3000 } = {}) {
    const st = getBackgroundStatus();
    let startedNow = false;
    let activePort = st.running ? st.port : port;

    if (!st.running) {
        const res = startBackground({ port });
        activePort = res.port;
        startedNow = true;
    }

    const url = `http://localhost:${activePort}`;

    // Wait briefly for Express to start listening if we just launched the daemon
    if (startedNow) {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
            try {
                const r = await fetch(`${url}/api/status`);
                if (r.ok) break;
            } catch { /* retry */ }
            await new Promise(r => setTimeout(r, 250));
        }
    }

    if (process.platform === 'win32') {
        spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }

    return { ok: true, url, startedNow };
}

module.exports = {
    startBackground,
    stopBackground,
    getBackgroundStatus,
    isAutoStartEnabled,
    enableAutoStart,
    disableAutoStart,
    setAutoStart,
    tailLogs,
    installCliShortcut,
    removeCliShortcut,
    getCliShortcutStatus,
    installWebShortcut,
    removeWebShortcut,
    getWebShortcutStatus,
    openWebDaemon,
    PID_FILE,
    LOG_FILE,
};
