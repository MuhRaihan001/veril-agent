'use strict';

/**
 * Unified Document Text Extractor for Veril Agent.
 * Supports:
 *   - PDF (.pdf) via pdf-parse (compatible with both v1 function and v2 PDFParse class)
 *   - Word (.docx) via mammoth
 *   - Excel (.xlsx, .xls, .ods) via xlsx (SheetJS)
 *   - PowerPoint (.pptx) via adm-zip XML slide extraction
 */
const fs = require('fs');
const path = require('path');

const SUPPORTED_DOC_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.xls', '.ods', '.pptx']);

const DOC_MIME_MAP = {
    'application/pdf': '.pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.oasis.opendocument.spreadsheet': '.ods',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
};

const MAX_EXTRACTED_CHARS = 80000;

function detectExtension(filename = '', mimeType = '') {
    const ext = path.extname(String(filename || '')).toLowerCase();
    if (SUPPORTED_DOC_EXTENSIONS.has(ext)) return ext;
    const mapped = DOC_MIME_MAP[String(mimeType || '').toLowerCase().split(';')[0].trim()];
    return mapped || ext;
}

function isDocumentFile(filename = '', mimeType = '') {
    return SUPPORTED_DOC_EXTENSIONS.has(detectExtension(filename, mimeType));
}

function truncateText(text, max = MAX_EXTRACTED_CHARS) {
    const s = String(text || '').trim();
    if (s.length <= max) return s;
    return s.slice(0, max) + `\n\n... [truncated ${s.length - max} chars]`;
}

async function extractPdf(buffer) {
    const mod = require('pdf-parse');
    // pdf-parse v1 exports a function directly; v2 exports { PDFParse } class
    if (typeof mod === 'function') {
        const data = await mod(buffer);
        return {
            format: 'pdf',
            text: truncateText(data?.text || ''),
            meta: { pages: data?.numpages || null },
        };
    }
    if (typeof mod?.PDFParse === 'function') {
        const parser = new mod.PDFParse({ data: buffer });
        try {
            const res = await parser.getText();
            const text = typeof res === 'string'
                ? res
                : (res?.text || (Array.isArray(res?.pages) ? res.pages.map(p => p.text || '').join('\n\n') : ''));
            return {
                format: 'pdf',
                text: truncateText(text),
                meta: { pages: res?.total || res?.pages?.length || null },
            };
        } finally {
            if (typeof parser.destroy === 'function') {
                await parser.destroy().catch(() => {});
            }
        }
    }
    throw new Error('Unsupported pdf-parse module export.');
}

async function extractDocx(buffer) {
    const mammoth = require('mammoth');
    const res = await mammoth.extractRawText({ buffer });
    return {
        format: 'docx',
        text: truncateText(res?.value || ''),
        meta: { warnings: (res?.messages || []).length },
    };
}

function extractExcel(buffer) {
    const XLSX = require('xlsx');
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetNames = workbook.SheetNames || [];
    const parts = [];
    for (const name of sheetNames) {
        const sheet = workbook.Sheets[name];
        if (!sheet) continue;
        const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
        parts.push(`=== Sheet: ${name} ===\n${csv || '(empty sheet)'}`);
    }
    return {
        format: 'excel',
        text: truncateText(parts.join('\n\n')),
        meta: { sheets: sheetNames },
    };
}

function decodeXmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}

function extractPptx(buffer) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(buffer);
    const slideEntries = zip.getEntries()
        .filter(e => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
        .sort((a, b) => {
            const na = Number((a.entryName.match(/slide(\d+)\.xml/i) || [])[1] || 0);
            const nb = Number((b.entryName.match(/slide(\d+)\.xml/i) || [])[1] || 0);
            return na - nb;
        });

    const slides = [];
    for (let i = 0; i < slideEntries.length; i++) {
        const xml = slideEntries[i].getData().toString('utf8');
        const texts = [];
        const re = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
        let m;
        while ((m = re.exec(xml)) !== null) {
            const t = decodeXmlEntities(m[1]).trim();
            if (t) texts.push(t);
        }
        slides.push(`--- Slide ${i + 1} ---\n${texts.join(' ')}`);
    }

    return {
        format: 'pptx',
        text: truncateText(slides.join('\n\n')),
        meta: { slides: slideEntries.length },
    };
}

async function extractDocumentFromBuffer(buffer, { filename = '', mimeType = '' } = {}) {
    const ext = detectExtension(filename, mimeType);
    if (!Buffer.isBuffer(buffer)) {
        buffer = Buffer.from(buffer);
    }

    if (ext === '.pdf') return extractPdf(buffer);
    if (ext === '.docx') return extractDocx(buffer);
    if (ext === '.xlsx' || ext === '.xls' || ext === '.ods') return extractExcel(buffer);
    if (ext === '.pptx') return extractPptx(buffer);

    throw new Error(`Unsupported document format: ${ext || mimeType || 'unknown'}`);
}

async function extractDocumentFromFile(filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
    const buffer = fs.readFileSync(resolved);
    const extracted = await extractDocumentFromBuffer(buffer, { filename: resolved });
    return { path: resolved, ...extracted };
}

/**
 * Preprocess incoming chat attachments (from Web UI):
 * Extracts text from PDF, DOCX, XLSX, XLS, ODS, PPTX buffers so ALL providers
 * (Gemini, Claude, OpenAI) can read them reliably.
 * For scanned/image-only PDFs with empty extracted text, preserves `dataBase64`
 * so Gemini can still read them natively.
 */
async function preprocessAttachments(attachments = []) {
    if (!Array.isArray(attachments) || !attachments.length) return [];
    const out = [];
    for (const att of attachments.slice(0, 6)) {
        if (!att) continue;
        if (att.dataBase64 && isDocumentFile(att.name, att.mimeType)) {
            try {
                const buf = Buffer.from(att.dataBase64, 'base64');
                const extracted = await extractDocumentFromBuffer(buf, {
                    filename: att.name,
                    mimeType: att.mimeType,
                });
                const isPdf = detectExtension(att.name, att.mimeType) === '.pdf';
                if (extracted.text) {
                    const metaNote = extracted.meta?.pages
                        ? ` (${extracted.meta.pages} pages)`
                        : (extracted.meta?.sheets ? ` (sheets: ${extracted.meta.sheets.join(', ')})`
                            : (extracted.meta?.slides ? ` (${extracted.meta.slides} slides)` : ''));
                    out.push({
                        name: `${att.name || 'document'}${metaNote}`,
                        mimeType: 'text/plain',
                        textContent: extracted.text,
                    });
                } else if (isPdf) {
                    // Likely a scanned image PDF — keep base64 for native Gemini PDF vision
                    out.push(att);
                } else {
                    out.push({
                        name: att.name || 'document',
                        mimeType: 'text/plain',
                        textContent: '(Document contained no extractable text.)',
                    });
                }
            } catch (err) {
                out.push({
                    name: att.name || 'document',
                    mimeType: 'text/plain',
                    textContent: `[Failed to extract document "${att.name}": ${err.message}]`,
                });
            }
        } else {
            out.push(att);
        }
    }
    return out;
}

module.exports = {
    SUPPORTED_DOC_EXTENSIONS,
    isDocumentFile,
    extractDocumentFromBuffer,
    extractDocumentFromFile,
    preprocessAttachments,
};
