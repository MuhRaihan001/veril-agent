'use strict';

const fs = require('fs');
const path = require('path');

function registerWriteFileTool(registry) {
    registry.register({
        name: 'write_file',
        description: 'Write or append text content to a local file. For modifying existing files, prefer `edit_file`.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Path to write to' },
                content: { type: 'string', description: 'Text content to write' },
                append: { type: 'boolean', description: 'Append instead of overwrite (default false)' },
            },
            required: ['filePath', 'content'],
        },
        handler: ({ filePath, content, append = false }) => {
            const resolved = path.resolve(filePath);
            fs.mkdirSync(path.dirname(resolved), { recursive: true });
            if (append) {
                fs.appendFileSync(resolved, String(content), 'utf8');
            } else {
                fs.writeFileSync(resolved, String(content), 'utf8');
            }
            return { path: resolved, bytes: Buffer.byteLength(String(content), 'utf8'), append };
        },
    });
}

module.exports = { registerWriteFileTool };
