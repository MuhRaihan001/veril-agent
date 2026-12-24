'use strict';

const chalk = require('chalk');
const { stripAnsi } = require('./utils');
const { c, termWidth } = require('./theme');

const MAX_VISIBLE = 5;

/**
 * Filter slash suggestions (skills + commands) by query after `/`.
 * @param {Array<{cmd:string, desc:string, kind:'skill'|'command', badge?:string}>} items
 * @param {string} query
 */
function filterSlashItems(items, query) {
    const q = String(query || '').toLowerCase();
    if (!q) return items;
    const starts = [];
    const contains = [];
    for (const item of items) {
        const name = item.cmd.replace(/^\//, '').toLowerCase();
        const desc = (item.desc || '').toLowerCase();
        if (name.startsWith(q)) starts.push(item);
        else if (name.includes(q) || desc.includes(q)) contains.push(item);
    }
    return [...starts, ...contains];
}

/**
 * Build ANSI lines for the slash-command dropdown box.
 */
function buildDropdownLines(matches, selectedIndex, query) {
    const cols = process.stdout.columns || 80;
    const rows = process.stdout.rows || 24;
    const maxVisible = Math.max(2, Math.min(MAX_VISIBLE, rows - 4));
    const W = Math.max(40, Math.min(cols - 4, 74));
    const innerW = W - 2; // accounts for leading 2-space indent
    const lines = [];

    const header = matches.length
        ? 'Skills & Commands  (↑↓ select · Tab/Enter insert · Esc close)'
        : `No matching skills or commands for "/${query}"`;
    lines.push('  ' + c.muted(header.slice(0, innerW)));

    if (matches.length) {
        let start = 0;
        if (matches.length > maxVisible) {
            start = Math.max(0, Math.min(selectedIndex - Math.floor(maxVisible / 2), matches.length - maxVisible));
        }
        const slice = matches.slice(start, start + maxVisible);

        for (let i = 0; i < slice.length; i++) {
            const realIdx = start + i;
            const item = slice[i];
            const isSel = realIdx === selectedIndex;

            const cmdRaw = item.cmd.length > 16 ? item.cmd.slice(0, 15) + '…' : item.cmd;
            const cmdCol = cmdRaw.padEnd(16);
            const badgeText = item.badge || (item.kind === 'skill' ? 'skill' : 'cmd');
            const badgeShort = badgeText.length > 14 ? badgeText.slice(0, 13) + '…' : badgeText;
            const badgeWidth = badgeShort.length + 2; // [badge]
            // innerW = pointer(2) + cmdCol(16) + space(1) + desc + space(1) + badgeWidth
            const descMax = Math.max(8, innerW - 20 - badgeWidth);
            const rawDesc = String(item.desc || '').replace(/\s+/g, ' ').trim();
            const descText = rawDesc.length > descMax ? rawDesc.slice(0, descMax - 1) + '…' : rawDesc;
            const padDesc = descText.padEnd(descMax);

            const pointer = isSel ? chalk.hex('#2DD4BF')('› ') : '  ';
            const cmdStyled = isSel
                ? chalk.hex('#2DD4BF').bold(cmdCol)
                : (item.kind === 'skill' ? chalk.hex('#60A5FA')(cmdCol) : chalk.hex('#94A3B8')(cmdCol));
            const descStyled = isSel ? chalk.hex('#F8FAFC')(padDesc) : chalk.hex('#94A3B8')(padDesc);
            const badgeStyled = item.kind === 'skill'
                ? (item.active ? chalk.hex('#34D399')(`[${badgeShort}]`) : chalk.hex('#A78BFA')(`[${badgeShort}]`))
                : chalk.hex('#64748B')(`[${badgeShort}]`);

            lines.push('  ' + pointer + cmdStyled + ' ' + descStyled + ' ' + badgeStyled);
        }

        if (matches.length > maxVisible) {
            lines.push('  ' + c.muted(`  … ${selectedIndex + 1}/${matches.length}`.slice(0, innerW)));
        }
    }

    return lines;
}

/**
 * Interactive single-line prompt with live `/` slash-command & skill autocomplete.
 * Falls back to standard readline when stdin is not a TTY.
 */
function readLineWithSlashAutocomplete({ rl, prefix, getSuggestions }) {
    if (!process.stdin.isTTY) {
        return new Promise((resolve) => {
            process.stdout.write('\n' + prefix);
            rl.resume();
            rl.once('line', (input) => {
                rl.pause();
                resolve(input);
            });
        });
    }

    return new Promise((resolve) => {
        if (rl) rl.pause();

        const prefixLen = stripAnsi(prefix).length;
        let buffer = '';
        let cursor = 0;
        let selectedIndex = 0;
        let dismissed = false;
        let allItems = null;
        let prevDropCount = 0;

        function getSlashQuery() {
            if (dismissed) return null;
            const m = buffer.match(/^\/([a-z0-9_-]*)$/i);
            return m ? m[1] : null;
        }

        function getMatches() {
            const q = getSlashQuery();
            if (q === null) return { open: false, query: '', matches: [] };
            if (!allItems) allItems = typeof getSuggestions === 'function' ? getSuggestions() : [];
            const matches = filterSlashItems(allItems, q);
            if (selectedIndex >= matches.length) selectedIndex = Math.max(0, matches.length - 1);
            return { open: true, query: q, matches };
        }

function formatPromptBuffer(buffer) {
    const m = String(buffer || '').match(/^(\/[a-z0-9_-]+)([\s\S]*)$/i);
    if (!m) return buffer;
    return chalk.hex('#3B82F6').bold(m[1]) + m[2];
}

        function render() {
            const { open, query, matches } = getMatches();
            let out = '';
            // Move back to the top of the previously rendered block (dropdown + prompt)
            if (prevDropCount > 0) {
                out += `\x1B[${prevDropCount}A`;
            }
            out += '\r\x1B[J';

            if (open) {
                const dropLines = buildDropdownLines(matches, selectedIndex, query);
                out += dropLines.join('\n') + '\n';
                prevDropCount = dropLines.length;
            } else {
                prevDropCount = 0;
            }

            out += prefix + formatPromptBuffer(buffer);
            const targetCol = prefixLen + cursor;
            out += '\r' + (targetCol > 0 ? `\x1B[${targetCol}C` : '');
            process.stdout.write(out);
        }

        function cleanup(clearPromptLine = true) {
            process.stdin.removeListener('data', onData);
            if (process.stdin.isTTY) process.stdin.setRawMode(false);
            process.stdin.pause();
            if (clearPromptLine) {
                let out = '';
                if (prevDropCount > 0) {
                    out += `\x1B[${prevDropCount}A`;
                    prevDropCount = 0;
                }
                out += '\r\x1B[J';
                process.stdout.write(out);
            }
        }

        function applySelection(submitIfCommand) {
            const { open, matches } = getMatches();
            if (!open || !matches.length) return false;
            const picked = matches[selectedIndex];
            if (!picked) return false;

            if (picked.kind === 'skill') {
                // Insert `/skill-name ` so user can type the prompt right after
                buffer = `${picked.cmd} `;
                cursor = buffer.length;
                dismissed = false;
                selectedIndex = 0;
                render();
                return true;
            }

            // CLI slash command
            if (submitIfCommand) {
                cleanup(true);
                resolve(picked.cmd);
                return true;
            }
            buffer = picked.cmd;
            cursor = buffer.length;
            dismissed = true;
            render();
            return true;
        }

        function onData(chunk) {
            const s = chunk.toString('utf8');

            // Ctrl+C -> graceful exit
            if (s === '\x03') {
                cleanup(true);
                resolve('/exit');
                return;
            }

            // Ctrl+U -> clear line
            if (s === '\x15') {
                buffer = '';
                cursor = 0;
                dismissed = false;
                selectedIndex = 0;
                render();
                return;
            }

            // Enter
            if (s === '\r' || s === '\n') {
                const { open, matches } = getMatches();
                if (open && matches.length) {
                    // If user typed an exact command (e.g. `/help`) or highlighted a command/skill
                    applySelection(true);
                    return;
                }
                const result = buffer;
                cleanup(true);
                resolve(result);
                return;
            }

            // Tab -> autocomplete highlighted item without submitting
            if (s === '\t') {
                const { open, matches } = getMatches();
                if (open && matches.length) {
                    applySelection(false);
                }
                return;
            }

            // Escape -> close dropdown
            if (s === '\x1B') {
                if (getSlashQuery() !== null) {
                    dismissed = true;
                    render();
                }
                return;
            }

            // Up Arrow
            if (s === '\x1B[A') {
                const { open, matches } = getMatches();
                if (open && matches.length) {
                    selectedIndex = (selectedIndex - 1 + matches.length) % matches.length;
                    render();
                }
                return;
            }

            // Down Arrow
            if (s === '\x1B[B') {
                const { open, matches } = getMatches();
                if (open && matches.length) {
                    selectedIndex = (selectedIndex + 1) % matches.length;
                    render();
                }
                return;
            }

            // Right Arrow
            if (s === '\x1B[C') {
                if (cursor < buffer.length) {
                    cursor++;
                    render();
                }
                return;
            }

            // Left Arrow
            if (s === '\x1B[D') {
                if (cursor > 0) {
                    cursor--;
                    render();
                }
                return;
            }

            // Home / End
            if (s === '\x1B[H' || s === '\x1B[1~') {
                cursor = 0;
                render();
                return;
            }
            if (s === '\x1B[F' || s === '\x1B[4~') {
                cursor = buffer.length;
                render();
                return;
            }

            // Backspace (DEL 0x7f or BS 0x08)
            if (s === '\x7f' || s === '\x08') {
                if (cursor > 0) {
                    buffer = buffer.slice(0, cursor - 1) + buffer.slice(cursor);
                    cursor--;
                    dismissed = false;
                    selectedIndex = 0;
                    render();
                }
                return;
            }

            // Delete key (\x1B[3~)
            if (s === '\x1B[3~') {
                if (cursor < buffer.length) {
                    buffer = buffer.slice(0, cursor) + buffer.slice(cursor + 1);
                    dismissed = false;
                    selectedIndex = 0;
                    render();
                }
                return;
            }

            // Ignore other unknown escape sequences
            if (s.startsWith('\x1B')) return;

            // Printable characters (including pasted text; strip newlines)
            const printable = s.replace(/[\r\n]/g, '');
            if (!printable) return;

            buffer = buffer.slice(0, cursor) + printable + buffer.slice(cursor);
            cursor += printable.length;
            dismissed = false;
            selectedIndex = 0;
            render();
        }

        process.stdout.write('\n');
        setImmediate(() => {
            if (process.stdin.isTTY) process.stdin.setRawMode(true);
            process.stdin.resume();
            process.stdin.on('data', onData);
            render();
        });
    });
}

module.exports = {
    readLineWithSlashAutocomplete,
    filterSlashItems,
    buildDropdownLines,
};
