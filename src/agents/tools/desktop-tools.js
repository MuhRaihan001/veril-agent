'use strict';

/**
 * Windows Desktop & Application Control Tools for Veril Autonomous.
 * Zero extra dependencies — uses PowerShell with Base64 EncodedCommand
 * (preventing shell-injection) and native Win32 / Shell / SendKeys APIs.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const IS_WINDOWS = process.platform === 'win32';
const PS_TIMEOUT_MS = 15000;

const APP_ALIASES = {
    chrome: 'chrome.exe',
    'google chrome': 'chrome.exe',
    edge: 'msedge.exe',
    'microsoft edge': 'msedge.exe',
    firefox: 'firefox.exe',
    vscode: 'code',
    'vs code': 'code',
    code: 'code',
    notepad: 'notepad.exe',
    calculator: 'calc.exe',
    calc: 'calc.exe',
    kalkulator: 'calc.exe',
    explorer: 'explorer.exe',
    'file explorer': 'explorer.exe',
    cmd: 'cmd.exe',
    powershell: 'powershell.exe',
    terminal: 'wt.exe',
    'windows terminal': 'wt.exe',
    paint: 'mspaint.exe',
    mspaint: 'mspaint.exe',
    settings: 'ms-settings:',
    taskmgr: 'taskmgr.exe',
    'task manager': 'taskmgr.exe',
    word: 'winword.exe',
    excel: 'excel.exe',
    powerpoint: 'powerpnt.exe',
    spotify: 'spotify:',
    discord: 'discord',
    whatsapp: 'whatsapp:',
    telegram: 'telegram',
    vlc: 'vlc.exe',
    obs: 'obs64.exe',
    steam: 'steam://open/main',
};

const PROTECTED_PROCESSES = new Set([
    'system', 'idle', 'smss', 'csrss', 'wininit', 'services', 'lsass',
    'svchost', 'dwm', 'winlogon', 'explorer', 'taskmgr', 'node',
]);

function assertWindows() {
    if (!IS_WINDOWS) {
        throw new Error(`Desktop automation tools currently require Windows (detected: ${process.platform}).`);
    }
}

function psString(val) {
    return `'${String(val ?? '').replace(/'/g, "''")}'`;
}

function runPowerShell(script, timeoutMs = PS_TIMEOUT_MS) {
    assertWindows();
    const encoded = Buffer.from(String(script), 'utf16le').toString('base64');
    return new Promise((resolve, reject) => {
        execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
            { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
            (err, stdout, stderr) => {
                if (err) {
                    const msg = String(stderr || err.message || 'PowerShell execution failed').trim();
                    return reject(new Error(msg));
                }
                resolve(String(stdout || '').trim());
            }
        );
    });
}

function escapeSendKeysText(text) {
    return String(text || '').replace(/([+^%~(){}[\]])/g, '{$1}');
}

async function listInstalledApps(query = '', limit = 30) {
    const q = String(query || '').trim();
    const max = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const script = `
$q = ${psString(q)}
$apps = Get-StartApps | Sort-Object Name
if ($q -ne '') {
  $apps = $apps | Where-Object { $_.Name -like "*$q*" -or $_.AppID -like "*$q*" }
}
$apps | Select-Object -First ${max} Name, AppID | ConvertTo-Json -Compress
`;
    const out = await runPowerShell(script);
    if (!out) return { count: 0, apps: [] };
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return { count: list.length, apps: list };
}

async function openApp(app, args = '', cwd = '') {
    assertWindows();
    const raw = String(app || '').trim();
    if (!raw) throw new Error('app is required.');

    const lower = raw.toLowerCase();
    const aliased = APP_ALIASES[lower] || raw;
    const argsStr = String(args || '').trim();
    const cwdStr = String(cwd || '').trim();

    // 1. Direct existing path (file, .exe, .lnk, or directory)
    const looksLikePath = /[\\/]/.test(aliased) || /^[a-zA-Z]:/.test(aliased);
    if (looksLikePath && fs.existsSync(aliased)) {
        const resolved = path.resolve(aliased);
        const script = `
$p = @{ FilePath = ${psString(resolved)} }
${argsStr ? `$p.ArgumentList = ${psString(argsStr)}` : ''}
${cwdStr ? `$p.WorkingDirectory = ${psString(cwdStr)}` : ''}
Start-Process @p
`;
        await runPowerShell(script);
        return { ok: true, app: raw, resolved, method: 'path', message: `Opened ${resolved}` };
    }

    // 2. URI protocol (e.g. ms-settings:, spotify:, whatsapp:, steam://...)
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(aliased) && !/^[a-zA-Z]:\\/.test(aliased)) {
        await runPowerShell(`Start-Process ${psString(aliased)}`);
        return { ok: true, app: raw, resolved: aliased, method: 'protocol', message: `Opened ${aliased}` };
    }

    // 3. Try Start-Process directly (PATH / App Paths), fallback to Get-StartApps UWP/Start Menu launch
    const script = `
$target = ${psString(aliased)}
$orig = ${psString(raw)}
$argStr = ${psString(argsStr)}
$wd = ${psString(cwdStr)}
try {
  $p = @{ FilePath = $target; ErrorAction = 'Stop' }
  if ($argStr -ne '') { $p.ArgumentList = $argStr }
  if ($wd -ne '') { $p.WorkingDirectory = $wd }
  Start-Process @p
  Write-Output "DIRECT::$target"
} catch {
  $match = Get-StartApps | Where-Object { $_.Name -ieq $orig } | Select-Object -First 1
  if (-not $match) {
    $match = Get-StartApps | Where-Object { $_.Name -like "*$orig*" } | Select-Object -First 1
  }
  if ($match) {
    Start-Process ("shell:AppsFolder\\" + $match.AppID)
    Write-Output ("STARTAPP::" + $match.Name + "::" + $match.AppID)
  } else {
    throw "Could not find or launch application '$orig'."
  }
}
`;
    const out = await runPowerShell(script);
    if (out.startsWith('STARTAPP::')) {
        const [, name, appId] = out.split('::');
        return { ok: true, app: raw, resolved: name, appId, method: 'start-apps', message: `Opened ${name}` };
    }
    return { ok: true, app: raw, resolved: aliased, method: 'direct', message: `Opened ${aliased}` };
}

async function openUrl(url, browser = '') {
    assertWindows();
    const parsed = new URL(String(url || '').trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http:// and https:// URLs are allowed.');
    }
    const b = String(browser || '').trim().toLowerCase();
    const browserExe = b ? (APP_ALIASES[b] || b) : '';
    const script = browserExe
        ? `Start-Process -FilePath ${psString(browserExe)} -ArgumentList ${psString(parsed.toString())}`
        : `Start-Process ${psString(parsed.toString())}`;
    await runPowerShell(script);
    return { ok: true, url: parsed.toString(), browser: browserExe || 'default' };
}

async function listOpenWindows() {
    const script = `
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } |
  Select-Object Id, ProcessName, MainWindowTitle |
  Sort-Object ProcessName |
  ConvertTo-Json -Compress
`;
    const out = await runPowerShell(script);
    if (!out) return { count: 0, windows: [] };
    const parsed = JSON.parse(out);
    const windows = Array.isArray(parsed) ? parsed : [parsed];
    return { count: windows.length, windows };
}

async function focusWindow(query) {
    const q = String(query || '').trim();
    if (!q) throw new Error('query (process name or window title) is required.');
    const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$q = ${psString(q)}
$proc = Get-Process | Where-Object {
  $_.MainWindowHandle -ne 0 -and ($_.ProcessName -ieq $q -or $_.ProcessName -like "*$q*" -or $_.MainWindowTitle -like "*$q*")
} | Select-Object -First 1
if (-not $proc) { throw "No open window matching '$q'." }
[WinFocus]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
[WinFocus]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
$proc | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress
`;
    const out = await runPowerShell(script);
    return { ok: true, focused: out ? JSON.parse(out) : { query: q } };
}

async function closeApp(target, force = false) {
    const t = String(target || '').trim();
    if (!t) throw new Error('target (process name or PID) is required.');
    const cleanName = t.toLowerCase().replace(/\.exe$/i, '');
    if (PROTECTED_PROCESSES.has(cleanName)) {
        throw new Error(`Refusing to close protected system/runtime process: ${t}`);
    }

    const isPid = /^\d+$/.test(t);
    const script = isPid
        ? `
$p = Get-Process -Id ${Number(t)} -ErrorAction Stop
if (${force ? '$true' : '$false'}) { Stop-Process -Id $p.Id -Force } else { if (-not $p.CloseMainWindow()) { Stop-Process -Id $p.Id } }
Write-Output ($p.ProcessName + ':' + $p.Id)
`
        : `
$name = ${psString(cleanName)}
$procs = Get-Process -Name $name -ErrorAction Stop
$closed = @()
foreach ($p in $procs) {
  if (${force ? '$true' : '$false'}) { Stop-Process -Id $p.Id -Force }
  else { if (-not $p.CloseMainWindow()) { Stop-Process -Id $p.Id } }
  $closed += ($p.ProcessName + ':' + $p.Id)
}
Write-Output ($closed -join ',')
`;
    const out = await runPowerShell(script);
    return { ok: true, target: t, force: Boolean(force), closed: out ? out.split(',') : [] };
}

async function sendKeys({ text = '', keys = '', windowTitle = '', pressEnter = false, delayMs = 250 } = {}) {
    if (!text && !keys) throw new Error('Either text or keys is required.');
    const wait = Math.min(Math.max(Number(delayMs) || 250, 50), 5000);
    const payload = keys
        ? String(keys)
        : (escapeSendKeysText(text) + (pressEnter ? '{ENTER}' : ''));

    const script = `
Add-Type -AssemblyName System.Windows.Forms
$win = ${psString(windowTitle)}
if ($win -ne '') {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocusKeys {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
  $proc = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and ($_.ProcessName -ieq $win -or $_.ProcessName -like "*$win*" -or $_.MainWindowTitle -like "*$win*")
  } | Select-Object -First 1
  if (-not $proc) { throw "No open window matching '$win'." }
  [WinFocusKeys]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
  [WinFocusKeys]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
}
Start-Sleep -Milliseconds ${wait}
[System.Windows.Forms.SendKeys]::SendWait(${psString(payload)})
`;
    await runPowerShell(script);
    return { ok: true, windowTitle: windowTitle || 'active', sent: keys ? `[keys] ${keys}` : `[text] ${text.slice(0, 80)}${pressEnter ? ' + ENTER' : ''}` };
}

const MEDIA_VK = {
    mute: 0xAD,
    volume_down: 0xAE,
    volume_up: 0xAF,
    next_track: 0xB0,
    prev_track: 0xB1,
    stop: 0xB2,
    play_pause: 0xB3,
};

async function controlMedia(action, steps = 1) {
    const key = String(action || '').trim().toLowerCase();
    const vk = MEDIA_VK[key];
    if (!vk) {
        throw new Error(`Unsupported media action "${action}". Allowed: ${Object.keys(MEDIA_VK).join(', ')}`);
    }
    const count = Math.min(Math.max(Number(steps) || 1, 1), 25);
    const script = `
Add-Type @"
using System.Runtime.InteropServices;
public class MediaCtrl {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);
}
"@
for ($i = 0; $i -lt ${count}; $i++) {
  [MediaCtrl]::keybd_event(${vk}, 0, 0, 0)
  [MediaCtrl]::keybd_event(${vk}, 0, 2, 0)
  Start-Sleep -Milliseconds 40
}
`;
    await runPowerShell(script);
    return { ok: true, action: key, steps: count };
}

function registerDesktopTools(registry) {
    registry.register({
        name: 'desktop_open_app',
        description: 'Open a desktop application, Windows Store/Start Menu app, local folder, or file on the user\'s Windows PC (e.g., Chrome, Spotify, VS Code, Notepad, Calculator, Discord, WhatsApp, Explorer, or any file/folder path).',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                app: { type: 'string', description: 'App name, alias (e.g. "chrome", "spotify", "notepad", "vscode", "calc", "whatsapp", "discord"), or full file/folder path' },
                args: { type: 'string', description: 'Optional command-line arguments (e.g. folder path for VS Code or file path for Notepad)' },
                cwd: { type: 'string', description: 'Optional working directory' },
            },
            required: ['app'],
        },
        handler: async ({ app, args = '', cwd = '' }) => openApp(app, args, cwd),
    });

    registry.register({
        name: 'desktop_open_url',
        description: 'Open a website URL in the user\'s default browser (or a specified browser like chrome, edge, firefox).',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                url: { type: 'string', description: 'Full http:// or https:// URL to open' },
                browser: { type: 'string', description: 'Optional browser alias (chrome, edge, firefox); defaults to system default browser' },
            },
            required: ['url'],
        },
        handler: async ({ url, browser = '' }) => openUrl(url, browser),
    });

    registry.register({
        name: 'desktop_list_windows',
        description: 'List currently open desktop application windows (PID, process name, and window title) on the user\'s PC.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => listOpenWindows(),
    });

    registry.register({
        name: 'desktop_list_installed_apps',
        description: 'Search installed Windows applications from the Start Menu so you can find exact app names before opening them.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional search keyword (e.g. "spotify", "whatsapp", "figma")' },
                limit: { type: 'number', description: 'Max apps to return (default 30)' },
            },
        },
        handler: async ({ query = '', limit = 30 } = {}) => listInstalledApps(query, limit),
    });

    registry.register({
        name: 'desktop_focus_window',
        description: 'Bring an open desktop application window to the front/foreground by process name or partial window title.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Process name or part of the window title (e.g. "chrome", "notepad", "Spotify")' },
            },
            required: ['query'],
        },
        handler: async ({ query }) => focusWindow(query),
    });

    registry.register({
        name: 'desktop_close_app',
        description: 'Close a running desktop application by process name or PID (protects critical Windows system processes).',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                target: { type: 'string', description: 'Process name (e.g. "notepad", "chrome") or numeric PID' },
                force: { type: 'boolean', description: 'Force terminate if graceful close does not work (default false)' },
            },
            required: ['target'],
        },
        handler: async ({ target, force = false }) => closeApp(target, force),
    });

    registry.register({
        name: 'desktop_send_keys',
        description: 'Type literal text or send keyboard shortcuts (SendKeys syntax like ^s, ^c, ^v, {ENTER}, %{F4}) to the active window or a targeted open window.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Literal text to type (special characters are auto-escaped safely)' },
                keys: { type: 'string', description: 'Raw SendKeys shortcut (e.g. "^s" for Ctrl+S, "^l" for Ctrl+L, "{ENTER}")' },
                windowTitle: { type: 'string', description: 'Optional process name or partial window title to focus before typing' },
                pressEnter: { type: 'boolean', description: 'Press Enter after typing literal text (default false)' },
                delayMs: { type: 'number', description: 'Delay in ms before sending keys (default 250)' },
            },
        },
        handler: async (args) => sendKeys(args),
    });

    registry.register({
        name: 'desktop_media_and_volume',
        description: 'Control system volume or media playback on the user\'s PC (mute, volume_up, volume_down, play_pause, next_track, prev_track, stop).',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', description: 'One of: mute, volume_up, volume_down, play_pause, next_track, prev_track, stop' },
                steps: { type: 'number', description: 'Number of times to repeat (useful for volume_up/volume_down, default 1, max 25)' },
            },
            required: ['action'],
        },
        handler: async ({ action, steps = 1 }) => controlMedia(action, steps),
    });
}

module.exports = {
    registerDesktopTools,
    openApp,
    openUrl,
    listOpenWindows,
    listInstalledApps,
    focusWindow,
    closeApp,
    sendKeys,
    controlMedia,
};
