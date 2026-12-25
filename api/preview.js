'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');

const router = express.Router();

router.get('/resolve', (req, res) => {
    const rawPath = String(req.query.path || '').trim();
    if (!rawPath) return res.status(400).json({ error: 'path query param is required' });

    const resolved = path.resolve(process.cwd(), rawPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        return res.status(404).json({ error: `File not found: ${rawPath}` });
    }
    const ext = path.extname(resolved).toLowerCase();
    if (ext !== '.html' && ext !== '.htm') {
        return res.status(400).json({ error: 'Only .html / .htm files can be previewed.' });
    }

    const dir = path.dirname(resolved);
    const name = path.basename(resolved);
    const dirToken = Buffer.from(dir, 'utf8').toString('base64url');
    const content = fs.readFileSync(resolved, 'utf8');

    res.setHeader('Cache-Control', 'no-store');
    res.json({
        ok: true,
        path: resolved,
        name,
        dir,
        dirToken,
        previewUrl: `/api/preview/dir/${dirToken}/${encodeURIComponent(name)}`,
        content,
    });
});

router.use('/dir/:dirToken', (req, res) => {
    try {
        const baseDir = path.resolve(Buffer.from(req.params.dirToken, 'base64url').toString('utf8'));
        if (!fs.existsSync(baseDir) || !fs.statSync(baseDir).isDirectory()) {
            return res.status(404).send('Preview directory not found');
        }
        const rel = decodeURIComponent(req.path || '/').replace(/^\/+/, '');
        if (!rel) return res.status(400).send('File name is required');

        const fullPath = path.resolve(baseDir, rel);
        if (fullPath !== baseDir && !fullPath.startsWith(baseDir + path.sep)) {
            return res.status(403).send('Forbidden');
        }
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
            return res.status(404).send('Asset not found');
        }
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(fullPath);
    } catch (err) {
        return res.status(400).send(err.message);
    }
});

module.exports = router;
