'use strict';

/**
 * Clean, real-time structured terminal logger for the HAN Autonomous Daemon.
 * Always prints timestamped events with color-coded subsystem tags so you can
 * monitor email polling, AI triage decisions, Discord/Telegram delivery, tool
 * executions, autonomous tasks, OAuth, and HTTP API calls live.
 */
const chalk = require('chalk');

const TAG_COLORS = {
    DAEMON: chalk.hex('#2DD4BF'),
    EMAIL:  chalk.hex('#38BDF8'),
    NOTIF:  chalk.hex('#A78BFA'),
    TOOL:   chalk.hex('#FBBF24'),
    TASK:   chalk.hex('#34D399'),
    MCP:    chalk.hex('#60A5FA'),
    OAUTH:  chalk.hex('#F472B6'),
    HTTP:   chalk.hex('#727C8C'),
};

function ts() {
    return chalk.hex('#727C8C')(new Date().toLocaleTimeString('id-ID', { hour12: false }));
}

function fmtTag(tag) {
    const color = TAG_COLORS[tag] || chalk.white;
    return color(`[${String(tag).padEnd(6)}]`);
}

function log(tag, message, detail = null) {
    const extra = detail !== null && detail !== undefined
        ? ' ' + chalk.hex('#727C8C')(typeof detail === 'string' ? detail : JSON.stringify(detail))
        : '';
    console.log(`${ts()} ${fmtTag(tag)} ${message}${extra}`);
}

function ok(tag, message, detail = null) {
    log(tag, chalk.hex('#34D399')('✓ ') + message, detail);
}

function warn(tag, message, detail = null) {
    log(tag, chalk.hex('#FBBF24')('! ') + chalk.hex('#FBBF24')(message), detail);
}

function err(tag, message, detail = null) {
    log(tag, chalk.hex('#F87171')('✗ ') + chalk.hex('#F87171')(message), detail);
}

module.exports = { log, ok, warn, err };
