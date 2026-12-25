'use strict';

const express = require('express');
const { projectIntelligence } = require('../src/projects');
const { taskQueue } = require('../src/autonomous/task-queue');
const { writeAudit } = require('../src/autonomous/policy');

const router = express.Router();

router.get('/', (req, res) => {
    const projects = projectIntelligence.registry.list({
        query: req.query.q || '',
        status: req.query.status || '',
    });
    res.json({ count: projects.length, projects });
});

router.post('/', (req, res) => {
    try {
        const { path: wsPath, name = '', description = '', analyze = true } = req.body || {};
        if (!wsPath || !String(wsPath).trim()) {
            return res.status(400).json({ error: 'path is required' });
        }
        const reg = projectIntelligence.registerProject(wsPath, { name, description, manual: true });
        let analysis = null;
        if (analyze) {
            analysis = projectIntelligence.analyzeProject(reg.project.id);
        }
        writeAudit({ event: 'project_registered', projectId: reg.project.id, path: reg.project.path });
        res.status(reg.created ? 201 : 200).json({
            ok: true,
            created: reg.created,
            moved: reg.moved,
            project: analysis ? analysis.project : reg.project,
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/:id', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    res.json(project);
});

router.patch('/:id', (req, res) => {
    try {
        const { name, description, status } = req.body || {};
        const project = projectIntelligence.registry.update(req.params.id, { name, description, status });
        res.json({ ok: true, project });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.delete('/:id', (req, res) => {
    const ok = projectIntelligence.registry.remove(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Project not found' });
    res.json({ ok: true });
});

router.post('/:id/analyze', (req, res) => {
    try {
        const result = projectIntelligence.analyzeProject(req.params.id);
        res.json({ ok: true, ...result });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.get('/:id/timeline', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const events = projectIntelligence.timeline.list({
        projectId: project.id,
        type: req.query.type || null,
        since: req.query.since || null,
        until: req.query.until || null,
        limit: Number(req.query.limit) || 50,
    });
    res.json({ projectId: project.id, count: events.length, events });
});

router.get('/:id/memory', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const entries = req.query.q
        ? projectIntelligence.memory.recall(project.id, req.query.q, { category: req.query.category || null, limit: Number(req.query.limit) || 30 })
        : projectIntelligence.memory.list(project.id, { category: req.query.category || null, includeInactive: req.query.all === '1', limit: Number(req.query.limit) || 50 });
    res.json({ projectId: project.id, count: entries.length, entries });
});

router.post('/:id/memory', (req, res) => {
    try {
        const project = projectIntelligence.registry.get(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const { category, topic, content, reasoning, alternatives, relatedFiles, confidence } = req.body || {};
        const resAdd = projectIntelligence.memory.add({
            projectId: project.id,
            category,
            topic,
            content,
            reasoning,
            alternatives,
            relatedFiles,
            source: 'web-ui',
            confidence: confidence || 'confirmed',
        });
        if (category === 'DECISION' && !resAdd.deduplicated) {
            projectIntelligence.timeline.record({
                projectId: project.id,
                type: 'DECISION_RECORDED',
                description: `Decision${topic ? ` [${topic}]` : ''}: ${String(content).slice(0, 180)}`,
                source: 'web-ui',
                verified: true,
            });
        }
        res.status(201).json({ ok: true, ...resAdd });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.patch('/:id/memory/:memId', (req, res) => {
    try {
        const entry = projectIntelligence.memory.update(req.params.memId, req.body || {});
        res.json({ ok: true, entry });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.delete('/:id/memory/:memId', (req, res) => {
    const ok = projectIntelligence.memory.remove(req.params.memId);
    if (!ok) return res.status(404).json({ error: 'Project memory not found' });
    res.json({ ok: true });
});

router.get('/:id/todos', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const todos = projectIntelligence.todos.list(project.id, {
        status: req.query.status || null,
        limit: Number(req.query.limit) || 100,
    });
    const tasks = taskQueue.list(50).filter(t => t.projectId === project.id);
    res.json({ projectId: project.id, todos, tasks });
});

router.post('/:id/todos', (req, res) => {
    try {
        const project = projectIntelligence.registry.get(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const result = projectIntelligence.todos.addManual({ projectId: project.id, ...(req.body || {}) });
        res.status(201).json({ ok: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/:id/todos/:todoId/status', (req, res) => {
    try {
        const { status, evidence = null } = req.body || {};
        const item = projectIntelligence.todos.updateStatus(req.params.todoId, status, { evidence });
        res.json({ ok: true, item });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

router.get('/:id/health', (req, res) => {
    try {
        const health = projectIntelligence.getHealth(req.params.id);
        res.json(health);
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

router.get('/:id/briefing', (req, res) => {
    try {
        const tasks = taskQueue.list(50).filter(t => t.projectId === req.params.id);
        const briefing = projectIntelligence.getBriefing(req.params.id, { tasks });
        res.json(briefing);
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

module.exports = router;
