'use strict';

/**
 * Clean, real-time structured terminal + ring-buffer + file logger for the Veril Autonomous Daemon.
 * Always prints timestamped events with color-coded subsystem tags and stores recent entries in
 * memory + `data/daemon-debug.log` so you can inspect email polling, AI triage decisions,
 * Discord/Telegram delivery, cron/heartbeat ticks, tool executions, and errors anytime.
 */
const fs = require('fs');
const path = require('path');
const chalk = require('chalk');

const LOG_FILE = path.join(__dirname, '../../data/daemon-debug.log');
const MAX_BUFFER = 300;
const MAX_FILE_BYTES = 250 * 1024; // 250 KB auto-trim

const TAG_COLORS = {
    DAEMON:    chalk.hex('#2DD4BF'),
    EMAIL:     chalk.hex('#38BDF8'),
    NOTIF:     chalk.hex('#A78BFA'),
    TOOL:      chalk.hex('#FBBF24'),
    TASK:      chalk.hex('#34D399'),
    MCP:       chalk.hex('#60A5FA'),
    OAUTH:     chalk.hex('#F472B6'),
    CRON:      chalk.hex('#FB923C'),
    HEARTBEAT: chalk.hex('#C084FC'),
    MEMORY:    chalk.hex('#2DD4BF'),
    SKILL:     chalk.hex('#60A5FA'),
    TELEGRAM:  chalk.hex('#38BDF8'),
    BRIEFING:  chalk.hex('#FBBF24'),
    FAILOVER:  chalk.hex('#F472B6'),
    API:       chalk.hex('#34D399'),
    HTTP:      chalk.hex('#727C8C'),
};

const buffer = [];
let seq = 0;

function isDebugEnabled() {
    const raw = process.env.VERIL_DEBUG;
    if (raw === undefined || raw === null || raw === '') return true;
    const v = String(raw).trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

function tsIso() {
    return new Date().toISOString();
}

function tsDisplay() {
    return new Date().toLocaleTimeString('id-ID', { hour12: false });
}

function fmtTag(tag) {
    const color = TAG_COLORS[tag] || chalk.white;
    return color(`[${String(tag).padEnd(6)}]`);
}

function appendToLogFile(entry) {
    try {
        fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_FILE_BYTES) {
            const raw = fs.readFileSync(LOG_FILE, 'utf8');
            const lines = raw.split('\n');
            fs.writeFileSync(LOG_FILE, lines.slice(-500).join('\n'), 'utf8');
        }
        const extra = entry.detail !== null && entry.detail !== undefined
            ? ' ' + (typeof entry.detail === 'string' ? entry.detail : JSON.stringify(entry.detail))
            : '';
        const line = `${entry.ts} [${entry.level.toUpperCase().padEnd(5)}] [${entry.tag.padEnd(6)}] ${entry.message}${extra}\n`;
        fs.appendFileSync(LOG_FILE, line, 'utf8');
    } catch { /* never crash daemon on log write failure */ }
}

function record(level, tag, message, detail = null) {
    const entry = {
        id: ++seq,
        ts: tsIso(),
        time: tsDisplay(),
        level,
        tag: String(tag || 'DAEMON').toUpperCase(),
        message: String(message ?? ''),
        detail: detail === undefined ? null : detail,
    };
    buffer.unshift(entry);
    if (buffer.length > MAX_BUFFER) buffer.pop();
    appendToLogFile(entry);
    return entry;
}

function log(tag, message, detail = null) {
    if (!isDebugEnabled()) return;
    record('info', tag, message, detail);
    const extra = detail !== null && detail !== undefined
        ? ' ' + chalk.hex('#727C8C')(typeof detail === 'string' ? detail : JSON.stringify(detail))
        : '';
    console.log(`${chalk.hex('#727C8C')(tsDisplay())} ${fmtTag(tag)} ${message}${extra}`);
}

function ok(tag, message, detail = null) {
    if (!isDebugEnabled()) return;
    record('ok', tag, message, detail);
    const extra = detail !== null && detail !== undefined
        ? ' ' + chalk.hex('#727C8C')(typeof detail === 'string' ? detail : JSON.stringify(detail))
        : '';
    console.log(`${chalk.hex('#727C8C')(tsDisplay())} ${fmtTag(tag)} ${chalk.hex('#34D399')('✓ ') + message}${extra}`);
}

function warn(tag, message, detail = null) {
    if (!isDebugEnabled()) return;
    record('warn', tag, message, detail);
    const extra = detail !== null && detail !== undefined
        ? ' ' + chalk.hex('#727C8C')(typeof detail === 'string' ? detail : JSON.stringify(detail))
        : '';
    console.log(`${chalk.hex('#727C8C')(tsDisplay())} ${fmtTag(tag)} ${chalk.hex('#FBBF24')('! ') + chalk.hex('#FBBF24')(message)}${extra}`);
}

function err(tag, message, detail = null) {
    record('err', tag, message, detail);
    const extra = detail !== null && detail !== undefined
        ? ' ' + chalk.hex('#727C8C')(typeof detail === 'string' ? detail : JSON.stringify(detail))
        : '';
    console.log(`${chalk.hex('#727C8C')(tsDisplay())} ${fmtTag(tag)} ${chalk.hex('#F87171')('✗ ') + chalk.hex('#F87171')(message)}${extra}`);
}

function getRecentLogs({ limit = 100, tag = null, level = null } = {}) {
    let items = buffer;
    if (tag) {
        const t = String(tag).toUpperCase();
        items = items.filter(e => e.tag === t);
    }
    if (level) {
        const lv = String(level).toLowerCase();
        items = items.filter(e => e.level === lv);
    }
    return items.slice(0, Math.min(Math.max(Number(limit) || 100, 1), MAX_BUFFER));
}

function clearLogs() {
    buffer.length = 0;
}

module.exports = { log, ok, warn, err, getRecentLogs, clearLogs, isDebugEnabled, LOG_FILE };
