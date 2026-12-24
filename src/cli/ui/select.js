'use strict';

const { stripAnsi } = require('./utils');
const { c, termWidth, rule } = require('./theme');

function wrapSimple(text, maxWidth) {
    if (!text) return [];
    const result = [];
    for (const raw of String(text).split('\n')) {
        if (stripAnsi(raw).length <= maxWidth) { result.push(raw); continue; }
        const words = raw.split(' ');
        let line = '';
        for (const w of words) {
            if ((line + (line ? ' ' : '') + w).length > maxWidth) {
                if (line) result.push(line);
                line = w;
            } else {
                line = line ? line + ' ' + w : w;
            }
        }
        if (line) result.push(line);
    }
    return result;
}

/**
 * Clean, terminal-native interactive keyboard selector.
 * Preserves exact readline / TTY raw-mode handoff semantics to avoid double-echo on Windows.
 */
function showSelect({ title, message, detail, detailBody, choices, rl }) {
    return new Promise((resolve) => {
        if (rl) rl.pause();

        if (process.stdin.isTTY) {
            process.stdin.setRawMode(false);
        }
        process.stdin.pause();

        setImmediate(() => {
            if (process.stdin.isTTY) {
                process.stdin.setRawMode(true);
            }
            process.stdin.resume();
            process.stdin.on('data', onKey);
            render();
        });

        let selectedIndex = 0;
        const W = Math.min(termWidth(), 82);

        function buildLines() {
            const lines = [];
            if (title) {
                lines.push('  ' + c.text.bold(stripAnsi(title)));
            }
            if (message) {
                for (const l of wrapSimple(message, W - 4)) {
                    lines.push('  ' + c.muted(l));
                }
            }
            if (detail && detailBody) {
                lines.push('  ' + c.border('· ' + detail + ': ') + c.muted(String(detailBody).replace(/\s+/g, ' ').slice(0, W - 18)));
            }
            lines.push('  ' + rule(W - 2));

            choices.forEach((choice, i) => {
                const isSelected = i === selectedIndex;
                const clean = String(choice);
                const num = c.muted(`${String(i + 1).padStart(2)} `);
                if (isSelected) {
                    lines.push('  ' + c.accent('› ') + num + c.accent.bold(stripAnsi(clean)));
                } else {
                    lines.push('    ' + num + c.secondary(clean));
                }
            });

            lines.push('  ' + rule(W - 2));
            lines.push('  ' + c.muted('↑↓ navigate  ·  enter select  ·  1-9 jump  ·  esc cancel'));
            return lines;
        }

        let rendered = false;
        let lineCount = 0;

        function render() {
            if (rendered) {
                process.stdout.write(`\x1B[${lineCount}A`);
            }
            const lines = buildLines();
            lineCount = lines.length;
            const out = lines.map(l => `\x1B[2K${l}`).join('\n') + '\n';
            process.stdout.write(out);
            rendered = true;
        }

        function done(result) {
            process.stdin.removeListener('data', onKey);
            if (process.stdin.isTTY) {
                process.stdin.setRawMode(false);
            }
            process.stdin.pause();
            setImmediate(() => {
                if (rl) rl.resume();
                resolve(result);
            });
        }

        function onKey(buf) {
            const key = buf.toString();

            if (key === '\x1B[A' || key === 'k') {
                selectedIndex = (selectedIndex - 1 + choices.length) % choices.length;
                render();
                return;
            }
            if (key === '\x1B[B' || key === 'j') {
                selectedIndex = (selectedIndex + 1) % choices.length;
                render();
                return;
            }
            if (key === '\r' || key === '\n') {
                done({ index: selectedIndex, value: choices[selectedIndex] });
                return;
            }
            if (key === '\x1B' || key === 'q' || key === '\x03') {
                done(null);
                return;
            }
            const num = parseInt(key, 10);
            if (!isNaN(num) && num >= 1 && num <= choices.length) {
                selectedIndex = num - 1;
                render();
                setTimeout(() => done({ index: selectedIndex, value: choices[selectedIndex] }), 80);
            }
        }
    });
}

module.exports = { showSelect };
