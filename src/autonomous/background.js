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
        autoStartOnBoot: isAutoStartEnabled(),
        startupPath: getStartupScriptPath(),
        logFile: LOG_FILE,
        pidFile: PID_FILE,
    };
}

function startBackground({ port = Number(process.env.PORT) || 3000 } = {}) {
    const status = getBackgroundStatus();
    if (status.running) {
        return {
            ok: true,
            alreadyRunning: true,
            pid: status.pid,
            port: status.port,
            logFile: LOG_FILE,
        };
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });
    const outFd = fs.openSync(LOG_FILE, 'a');

    const child = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: ROOT,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', outFd, outFd],
        env: {
            ...process.env,
            PORT: String(port),
            VERIL_BACKGROUND: '1',
        },
    });

    child.unref();
    try { fs.closeSync(outFd); } catch { /* ignore */ }

    const record = {
        pid: child.pid,
        port,
        startedAt: new Date().toISOString(),
        cwd: ROOT,
    };
    writePidRecord(record);

    return {
        ok: true,
        alreadyRunning: false,
        pid: child.pid,
        port,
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

module.exports = {
    startBackground,
    stopBackground,
    getBackgroundStatus,
    isAutoStartEnabled,
    enableAutoStart,
    disableAutoStart,
    setAutoStart,
    tailLogs,
    PID_FILE,
    LOG_FILE,
};
