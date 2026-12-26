'use strict';

const fs = require('fs');
const path = require('path');

function registerEditFileTool(registry) {
    registry.register({
        name: 'edit_file',
        description: 'Apply a targeted search-and-replace edit to an existing local file without rewriting the whole file.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Path to the existing file to edit' },
                target: { type: 'string', description: 'Exact existing text snippet to replace (must match whitespace)' },
                replacement: { type: 'string', description: 'Replacement text (use empty string to delete target)' },
                replaceAll: { type: 'boolean', description: 'Replace every occurrence if true; otherwise requires target to be unique (default false)' },
            },
            required: ['filePath', 'target', 'replacement'],
        },
        handler: ({ filePath, target, replacement, replaceAll = false }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
            if (!target || typeof target !== 'string') throw new Error('target must be a non-empty string.');
            const raw = fs.readFileSync(resolved, 'utf8');
            const occurrences = raw.split(target).length - 1;
            if (occurrences === 0) {
                throw new Error(`Target snippet not found in ${resolved}. Ensure exact whitespace and indentation match.`);
            }
            if (!replaceAll && occurrences > 1) {
                throw new Error(`Target snippet matched ${occurrences} times in ${resolved}. Include more surrounding context or set replaceAll=true.`);
            }
            const next = replaceAll ? raw.split(target).join(String(replacement ?? '')) : raw.replace(target, String(replacement ?? ''));
            fs.writeFileSync(resolved, next, 'utf8');
            return {
                path: resolved,
                replacements: replaceAll ? occurrences : 1,
                bytes: Buffer.byteLength(next, 'utf8'),
            };
        },
    });
}

module.exports = { registerEditFileTool };
