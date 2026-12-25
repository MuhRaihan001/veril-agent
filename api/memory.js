'use strict';

const express = require('express');
const memory = require('../src/autonomous/memory');

const router = express.Router();

router.get('/', (req, res) => {
    const q = req.query.q || '';
    const limit = Math.min(Number(req.query.limit) || 40, 200);
    const opts = {
        category: req.query.category || null,
        confidence: req.query.confidence || null,
        projectId: req.query.projectId || null,
        includeArchived: req.query.includeArchived === '1',
        limit,
    };
    const memories = q
        ? memory.memoryEngine.retrieve({ query: q, ...opts }).map(r => ({ ...r.item, _score: r.score, _warnings: r.warnings }))
        : memory.memoryEngine.list(opts);
    res.json({ memories, stats: memory.memoryEngine.stats() });
});

router.get('/stats', (req, res) => {
    res.json(memory.memoryEngine.stats());
});

router.post('/', (req, res) => {
    try {
        const { key, content, category, tags, confidence, projectId, expirationPolicy } = req.body || {};
        if (!content) return res.status(400).json({ error: 'content is required' });
        const saved = memory.remember({
            key,
            content,
            category,
            tags,
            confidence,
            projectId,
            expirationPolicy,
            source: 'api',
        });
        res.status(201).json({ ok: true, memory: saved });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/consolidate', (req, res) => {
    const result = memory.memoryEngine.consolidate({ projectId: req.body?.projectId || null });
    res.json({ ok: true, ...result, stats: memory.memoryEngine.stats() });
});

router.post('/maintenance', (req, res) => {
    const result = memory.memoryEngine.runMaintenance();
    res.json({ ok: true, ...result, stats: memory.memoryEngine.stats() });
});

router.get('/:id', (req, res) => {
    const rec = memory.memoryEngine.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Memory not found' });
    res.json(rec);
});

router.patch('/:id', (req, res) => {
    try {
        const { content, category, confidence, tags, status, expirationPolicy, reason } = req.body || {};
        const updated = memory.memoryEngine.correct(
            req.params.id,
            { content, category, confidence, tags, status, expirationPolicy },
            { actor: 'web-ui', reason: reason || 'Updated via API' }
        );
        res.json({ ok: true, memory: updated });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.get('/:id/history', (req, res) => {
    const rec = memory.memoryEngine.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Memory not found' });
    res.json({ id: rec.id, version: rec.version, revisions: rec.revisions || [] });
});

router.post('/:id/archive', (req, res) => {
    try {
        const updated = memory.memoryEngine.archive(req.params.id, req.body?.reason || 'Archived via API', 'web-ui');
        res.json({ ok: true, memory: updated });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.delete('/:id', (req, res) => {
    const deleted = memory.forget(req.params.id, 'web-ui');
    if (!deleted) return res.status(404).json({ error: 'Memory not found' });
    res.json({ ok: true });
});

module.exports = router;
