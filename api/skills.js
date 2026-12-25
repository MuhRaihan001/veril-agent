'use strict';

const express = require('express');
const { listSkillsWithState, toggleSkill, skillService } = require('../src/agents/utils/load-skills');

const router = express.Router();

router.get('/', async (req, res) => {
    res.json(await listSkillsWithState());
});

router.get('/metrics', (req, res) => {
    res.json(skillService.getMetricsSummary());
});

router.post('/toggle', (req, res) => {
    const { name, enabled } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name is required' });
    try {
        const active = toggleSkill(name, typeof enabled === 'boolean' ? enabled : null);
        res.json({ name, active });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/', (req, res) => {
    try {
        const created = skillService.createSkill(req.body || {});
        res.status(201).json({ ok: true, skill: created });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/import', (req, res) => {
    try {
        const { sourcePath } = req.body || {};
        if (!sourcePath) return res.status(400).json({ error: 'sourcePath is required' });
        const result = skillService.importSkill(sourcePath);
        res.status(201).json({ ok: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/:name', (req, res) => {
    try {
        const raw = skillService.getRawSkillContent(req.params.name);
        const validation = skillService.validateSkill(req.params.name);
        const info = skillService.listSkills().find(s => s.name === validation.name);
        res.json({ ok: true, skill: info, validation, content: raw.content });
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

router.put('/:name', (req, res) => {
    try {
        const { content } = req.body || {};
        if (typeof content !== 'string') return res.status(400).json({ error: 'content is required' });
        const updated = skillService.updateSkillContent(req.params.name, content);
        res.json({ ok: true, skill: updated });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/:name/validate', (req, res) => {
    res.json(skillService.validateSkill(req.params.name));
});

router.get('/:name/resource', (req, res) => {
    try {
        const rel = req.query.path;
        if (!rel) return res.status(400).json({ error: 'path query param is required' });
        res.json(skillService.readSkillResource(req.params.name, String(rel), { allowDisabled: true }));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/:name', (req, res) => {
    try {
        skillService.deleteSkill(req.params.name);
        res.json({ ok: true });
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

module.exports = router;
