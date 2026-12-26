'use strict';

const fs = require('fs');
const path = require('path');
const { isDocumentFile, extractDocumentFromFile } = require('../../utils/document-parser');
const { callWithFailover } = require('../../utils/failover');

const MAX_OUTPUT_CHARS = 12000;
const IMAGE_MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};

function truncate(str, max = MAX_OUTPUT_CHARS) {
    const s = String(str ?? '');
    return s.length > max ? s.slice(0, max) + `\n... [truncated ${s.length - max} chars]` : s;
}

function registerReadFileTools(registry) {
    registry.register({
        name: 'read_file',
        description: 'Read contents of a local file. Automatically extracts text/tables from PDF (.pdf), Word (.docx), Excel (.xlsx/.xls/.ods), and PowerPoint (.pptx), as well as plain text/code files (supports optional 1-indexed startLine and endLine).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute or relative path to the file' },
                startLine: { type: 'number', description: 'Optional 1-indexed starting line number (inclusive)' },
                endLine: { type: 'number', description: 'Optional 1-indexed ending line number (inclusive)' },
            },
            required: ['filePath'],
        },
        handler: async ({ filePath, startLine, endLine }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
            const stat = fs.statSync(resolved);
            if (stat.isDirectory()) throw new Error(`Path is a directory, not a file: ${resolved}`);

            if (IMAGE_MIME_BY_EXT[path.extname(resolved).toLowerCase()]) {
                return {
                    path: resolved,
                    isImage: true,
                    hint: 'This is an image file. Call `inspect_image({ filePath, question })` to view and analyze it visually.',
                };
            }

            if (isDocumentFile(resolved)) {
                const doc = await extractDocumentFromFile(resolved);
                const lines = String(doc.text || '').split(/\r?\n/);
                const totalLines = lines.length;
                if (startLine !== undefined || endLine !== undefined) {
                    const start = Math.max(1, Math.floor(Number(startLine) || 1));
                    const end = Math.min(totalLines, Math.floor(Number(endLine) || totalLines));
                    if (start > end) throw new Error(`Invalid line range: startLine (${start}) > endLine (${end})`);
                    return { path: resolved, format: doc.format, meta: doc.meta, totalLines, startLine: start, endLine: end, content: truncate(lines.slice(start - 1, end).join('\n')) };
                }
                return { path: resolved, format: doc.format, meta: doc.meta, totalLines, content: truncate(doc.text) };
            }

            const raw = fs.readFileSync(resolved, 'utf8');
            const lines = raw.split(/\r?\n/);
            const totalLines = lines.length;
            if (startLine !== undefined || endLine !== undefined) {
                const start = Math.max(1, Math.floor(Number(startLine) || 1));
                const end = Math.min(totalLines, Math.floor(Number(endLine) || totalLines));
                if (start > end) throw new Error(`Invalid line range: startLine (${start}) > endLine (${end})`);
                const slice = lines.slice(start - 1, end).join('\n');
                return { path: resolved, totalLines, startLine: start, endLine: end, content: truncate(slice) };
            }
            return { path: resolved, totalLines, content: truncate(raw) };
        },
    });

    registry.register({
        name: 'inspect_image',
        description: 'Inspect and analyze a local image file (.png, .jpg, .jpeg, .webp, .gif) using the active vision-capable AI model. Use this whenever the user asks to read, describe, OCR, or debug an image or screenshot on disk.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute or relative path to the local image file' },
                question: { type: 'string', description: 'Optional specific question or instruction about the image' },
            },
            required: ['filePath'],
        },
        handler: async ({ filePath, question }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`Image file not found: ${resolved}`);
            const stat = fs.statSync(resolved);
            if (stat.isDirectory()) throw new Error(`Path is a directory, not an image file: ${resolved}`);
            const maxBytes = 10 * 1024 * 1024;
            if (stat.size > maxBytes) throw new Error(`Image too large (${Math.round(stat.size / 1024 / 1024)} MB, max 10 MB).`);

            const ext = path.extname(resolved).toLowerCase();
            const mimeType = IMAGE_MIME_BY_EXT[ext];
            if (!mimeType) throw new Error(`Unsupported image format "${ext}". Supported: .png, .jpg, .jpeg, .webp, .gif`);

            const dataBase64 = fs.readFileSync(resolved).toString('base64');
            const prompt = String(question || '').trim()
                || 'Describe this image clearly and accurately. Transcribe any visible text, error messages, UI elements, or numbers.';

            const { result: analysis, provider, modelname } = await callWithFailover(({ model, modelname: mn }) =>
                model.generateResponse([
                    {
                        role: 'user',
                        content: prompt,
                        attachments: [{ name: path.basename(resolved), mimeType, dataBase64 }],
                    },
                ], mn)
            );

            return {
                path: resolved,
                mimeType,
                bytes: stat.size,
                provider,
                model: modelname,
                analysis: truncate(analysis),
            };
        },
    });
}

module.exports = { registerReadFileTools };
