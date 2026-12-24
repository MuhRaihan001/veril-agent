const chalk = require('chalk');
const fs    = require('fs');
const path  = require('path');

const configPath = path.join(__dirname, '../../../config.json');

function loadConfig() {
    try {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    } catch {
        return { 'current-models': 'unknown', 'current-provider': 'unknown' };
    }
}

const stripAnsi = s => s.replace(/\x1B\[[0-9;]*m/g, '');

function formatNumber(n) {
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
    if (n >= 1_000)     return (n / 1_000).toFixed(1)     + 'k';
    return String(n);
}

function wrapText(text, maxWidth) {
    const lines = [];
    for (const rawLine of text.split('\n')) {
        if (rawLine.length <= maxWidth) {
            lines.push(rawLine);
            continue;
        }
        const words = rawLine.split(' ');
        let current = '';
        for (const word of words) {
            if ((current + (current ? ' ' : '') + word).length > maxWidth) {
                if (current) lines.push(current);
                current = word.length > maxWidth ? word.slice(0, maxWidth) : word;
            } else {
                current = current ? current + ' ' + word : word;
            }
        }
        if (current) lines.push(current);
    }
    return lines;
}

function getProviderColor(provider) {
    return {
        claude: chalk.hex('#d97706'),
        openai: chalk.hex('#10a37f'),
        gemini: chalk.hex('#4285f4'),
    }[(provider || '').toLowerCase()] || chalk.white;
}

function printDivider() {
    const w = Math.max(52, Math.min((process.stdout.columns || 100) - 4, 88));
    console.log('  ' + chalk.hex('#2B323D')('─'.repeat(w)));
}

function getPromptPrefix({ temporary = false } = {}) {
    if (temporary) {
        return '  ' + chalk.hex('#A78BFA')('[incognito] › ');
    }
    return '  ' + chalk.hex('#2DD4BF')('› ');
}

function printError(message) {
    console.log();
    console.log('  ' + chalk.hex('#F87171').bold('✗ error') + '  ' + chalk.hex('#F87171')(message));
    console.log();
}

module.exports = {
    loadConfig,
    stripAnsi,
    formatNumber,
    wrapText,
    getProviderColor,
    printDivider,
    getPromptPrefix,
    printError,
};