#!/usr/bin/env node

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadConfig, saveConfig, VALID_PROVIDERS } = require('./src/agents/utils/config');
const { getProvidersSummary, clearCooldown } = require('./src/agents/utils/failover');
const { listSkillsWithState, toggleSkill, skillService } = require('./src/agents/utils/load-skills');
const agent = require('./src/agents/agent');
const { daemon } = require('./src/autonomous/daemon');
const { taskQueue } = require('./src/autonomous/task-queue');
const scheduledStore = require('./src/autonomous/scheduled-store');
const { defaultRegistry } = require('./src/agents/tools/registry');
const { mcpManager, testServerConfig } = require('./src/mcp/manager');
const mcpStore = require('./src/mcp/config-store');
const { listProviders, getProvider, addCustomProvider, removeCustomProvider, discoverOAuthMetadata, oauthManager } = require('./src/mcp/providers');
const { renderCallbackHtml } = require('./src/mcp/oauth/callback-server');
const { OAuthError } = require('./src/mcp/oauth/errors');
const { listApprovals, getApproval, updateApproval, writeAudit } = require('./src/autonomous/policy');
const memory = require('./src/autonomous/memory');
const { notify, listNotifications } = require('./src/autonomous/notifier');
const { runEmailTriage, getEmailTriageConfig, getTriageHistory } = require('./src/autonomous/email-triage');
const { projectIntelligence } = require('./src/projects');
const { generateAllMorningBriefings, runMorningBriefing, getMorningBriefingConfig } = require('./src/projects/morning-briefing');
const { calendarClient } = require('./src/autonomous/calendar-client');
const { switchWorkspace } = require('./src/agents/tools/project-tools');
const bgDaemon = require('./src/autonomous/background');
const dbg = require('./src/autonomous/logger');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Real-time HTTP request debug logger (skips high-frequency UI polling endpoints)
const QUIET_GET_PATHS = new Set([
    '/api/metrics',
    '/api/status',
    '/api/approvals',
    '/api/mcp',
    '/api/skills',
    '/api/conversations',
    '/api/daemon/logs',
    '/api/daemon/background',
    '/api/config/providers',
]);
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        if (req.method === 'GET' && res.statusCode < 400 && (QUIET_GET_PATHS.has(req.path) || !req.path.startsWith('/api/'))) return;
        const ms = Date.now() - start;
        const line = `${req.method} ${req.path} → ${res.statusCode} (${ms}ms)`;
        if (res.statusCode >= 400) dbg.warn('HTTP', line);
        else dbg.log('HTTP', line);
    });
    next();
});

function getWorkspaceInfo() {
    const cwd = process.cwd();
    const home = os.homedir();
    const short = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
    return {
        path: cwd,
        short: short.replace(/\\/g, '/'),
        name: path.basename(cwd),
    };
}

// ---------- status ----------
app.get('/api/status', async (req, res) => {
    const cfg = loadConfig();
    const ready = await agent.isConfigured();
    res.json({
        provider: cfg['current-provider'] || null,
        model: cfg['current-models'] || null,
        ready,
        providers: VALID_PROVIDERS,
        workspace: getWorkspaceInfo(),
        autonomous: daemon.getStatus(),
    });
});

app.post('/api/workspace', (req, res) => {
    const { target } = req.body || {};
    if (!target || !String(target).trim()) {
        return res.status(400).json({ error: 'target is required' });
    }
    try {
        const result = switchWorkspace(String(target).trim());
        res.json({ ok: true, ...result, workspace: getWorkspaceInfo() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ---------- live HTML preview (serves generated HTML + sibling relative assets) ----------
app.get('/api/preview/resolve', (req, res) => {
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

app.use('/api/preview/dir/:dirToken', (req, res) => {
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

// ---------- live metrics (real, not simulated) ----------
app.get('/api/metrics', (req, res) => {
    const cpuPct = Math.min(100, Math.round((os.loadavg()[0] / os.cpus().length) * 100));
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMemMB = Math.round((totalMem - freeMem) / (1024 * 1024));
    const memPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

    const incognito = req.query.incognito === '1' || req.query.incognito === 'true';
    const stats = agent.getStats({ incognito });
    const ctxPct = Math.min(100, Math.round((stats.totalTokens / 8000) * 100));

    res.json({
        cpu: cpuPct,
        memMB: usedMemMB,
        memPct,
        contextPct: ctxPct,
        recentMessages: stats.recentMessages,
    });
});

// ---------- skills (Agent Skills framework — shared skillService) ----------
app.get('/api/skills', async (req, res) => {
    res.json(await listSkillsWithState());
});

app.get('/api/skills/metrics', (req, res) => {
    res.json(skillService.getMetricsSummary());
});

app.post('/api/skills/toggle', (req, res) => {
    const { name, enabled } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name is required' });
    try {
        const active = toggleSkill(name, typeof enabled === 'boolean' ? enabled : null);
        res.json({ name, active });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/skills', (req, res) => {
    try {
        const created = skillService.createSkill(req.body || {});
        res.status(201).json({ ok: true, skill: created });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/skills/import', (req, res) => {
    try {
        const { sourcePath } = req.body || {};
        if (!sourcePath) return res.status(400).json({ error: 'sourcePath is required' });
        const result = skillService.importSkill(sourcePath);
        res.status(201).json({ ok: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/skills/:name', (req, res) => {
    try {
        const raw = skillService.getRawSkillContent(req.params.name);
        const validation = skillService.validateSkill(req.params.name);
        const info = skillService.listSkills().find(s => s.name === validation.name);
        res.json({ ok: true, skill: info, validation, content: raw.content });
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

app.put('/api/skills/:name', (req, res) => {
    try {
        const { content } = req.body || {};
        if (typeof content !== 'string') return res.status(400).json({ error: 'content is required' });
        const updated = skillService.updateSkillContent(req.params.name, content);
        res.json({ ok: true, skill: updated });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/skills/:name/validate', (req, res) => {
    res.json(skillService.validateSkill(req.params.name));
});

app.get('/api/skills/:name/resource', (req, res) => {
    try {
        const rel = req.query.path;
        if (!rel) return res.status(400).json({ error: 'path query param is required' });
        res.json(skillService.readSkillResource(req.params.name, String(rel), { allowDisabled: true }));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/skills/:name', (req, res) => {
    try {
        skillService.deleteSkill(req.params.name);
        res.json({ ok: true });
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

// ---------- config ----------
app.get('/api/config/providers', (req, res) => {
    res.json(getProvidersSummary());
});

app.post('/api/config', (req, res) => {
    const { provider, apiKey, model, setAsCurrent, providers, autoFailover, resetCooldowns } = req.body || {};
    try {
        if (provider && !VALID_PROVIDERS.includes(provider)) {
            return res.status(400).json({ error: `Provider "${provider}" tidak dikenal.` });
        }
        const cur = loadConfig();
        const updates = {};
        const nextModels = { ...(cur.providerModels || {}) };

        if (provider && apiKey) updates[`${provider}-api-key`] = apiKey.trim();
        if (provider && model) nextModels[provider] = model.trim();
        if (setAsCurrent && provider) updates['current-provider'] = provider;
        if (setAsCurrent && model) updates['current-models'] = model.trim();

        // Batch multi-provider keys & fallback models
        if (providers && typeof providers === 'object') {
            for (const p of VALID_PROVIDERS) {
                const entry = providers[p];
                if (!entry || typeof entry !== 'object') continue;
                if (typeof entry.apiKey === 'string' && entry.apiKey.trim()) {
                    updates[`${p}-api-key`] = entry.apiKey.trim();
                }
                if (typeof entry.model === 'string' && entry.model.trim()) {
                    nextModels[p] = entry.model.trim();
                    if (p === (updates['current-provider'] || cur['current-provider'])) {
                        updates['current-models'] = entry.model.trim();
                    }
                }
            }
        }

        if (Object.keys(nextModels).length) updates.providerModels = nextModels;
        if (typeof autoFailover === 'boolean') updates.autoFailover = autoFailover;
        if (resetCooldowns) clearCooldown();

        const cfg = saveConfig(updates);
        res.json({
            provider: cfg['current-provider'] || null,
            model: cfg['current-models'] || null,
            summary: getProvidersSummary(cfg),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- chat: non-streaming ----------
app.post('/api/chat', async (req, res) => {
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });
    try {
        const response = await agent.getReply(prompt.trim(), { incognito: Boolean(incognito) });
        res.json({ response, incognito: Boolean(incognito) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- chat: tool-calling + MCP agent loop ----------
app.post('/api/agent/chat', async (req, res) => {
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });
    try {
        const result = await agent.getAgentReply(prompt.trim(), { incognito: Boolean(incognito) });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- chat: streaming (chunked plain-text body) ----------
app.post('/api/chat/stream', async (req, res) => {
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');

    try {
        for await (const chunk of agent.streamReply(prompt.trim(), { incognito: Boolean(incognito) })) {
            res.write(chunk);
        }
        res.end();
    } catch (err) {
        res.write(`\n[error] ${err.message}`);
        res.end();
    }
});

// ---------- conversation control (shared CLI & Web conversations/*.json) ----------
app.post('/api/new-conversation', (req, res) => {
    const incognito = Boolean(req.body?.incognito);
    agent.clearHistory({ incognito });
    res.json({ ok: true, incognito });
});

app.get('/api/conversations', (req, res) => {
    res.json(agent.listConversations());
});

app.get('/api/conversations/:id', (req, res) => {
    const data = agent.loadConversation(req.params.id);
    if (!data) return res.status(404).json({ error: 'Conversation not found' });
    res.json({ ok: true, activeId: data.id, conversation: data });
});

app.patch('/api/conversations/:id', (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'title is required' });
    if (!agent.renameConversation(req.params.id, title)) {
        return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ ok: true, id: req.params.id, title });
});

app.delete('/api/conversations/:id', (req, res) => {
    if (!agent.deleteConversation(req.params.id)) {
        return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ ok: true });
});

// ============================================================================
// AUTONOMOUS AGENT ENDPOINTS
// ============================================================================

app.get('/api/autonomous/status', (req, res) => {
    res.json(daemon.getStatus());
});

app.get('/api/daemon/logs', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 120, 300);
    const tag = req.query.tag ? String(req.query.tag) : null;
    const level = req.query.level ? String(req.query.level) : null;
    res.json({
        logs: dbg.getRecentLogs({ limit, tag, level }),
        status: daemon.getStatus(),
    });
});

app.delete('/api/daemon/logs', (req, res) => {
    dbg.clearLogs();
    res.json({ ok: true });
});

app.get('/api/daemon/background', (req, res) => {
    res.json(bgDaemon.getBackgroundStatus());
});

app.post('/api/daemon/autostart', (req, res) => {
    try {
        const enabled = Boolean(req.body?.enabled);
        const result = bgDaemon.setAutoStart(enabled);
        dbg.ok('DAEMON', `Auto-start on Windows boot ${enabled ? 'ENABLED' : 'DISABLED'}`);
        res.json({ ...result, status: bgDaemon.getBackgroundStatus() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/autonomous/run', (req, res) => {
    const {
        goal,
        source = 'api',
        notifyOnComplete = true,
        maxSteps,
        priority = 'NORMAL',
        deadline = null,
        maxRetries = 3,
        expectedOutputs = [],
        decompose,
    } = req.body || {};
    if (!goal || !String(goal).trim()) {
        return res.status(400).json({ error: 'goal is required' });
    }
    const task = taskQueue.enqueue({
        goal,
        source,
        notifyOnComplete,
        maxSteps,
        priority,
        deadline,
        maxRetries,
        expectedOutputs,
        decompose,
    });
    res.status(202).json({ ok: true, task });
});

app.get('/api/autonomous/tasks', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const filters = {
        ...(req.query.state ? { state: req.query.state } : {}),
        ...(req.query.priority ? { priority: req.query.priority } : {}),
    };
    const cfg = loadConfig();
    const cronSchedules = (cfg.autonomous?.schedules || []).filter(s => s && s.enabled !== false);
    const scheduledOneShot = scheduledStore.listScheduledTasks({ includeDone: false });
    res.json({
        stats: taskQueue.stats(),
        tasks: taskQueue.list(limit, filters),
        scheduledOneShot,
        cronSchedules,
    });
});

app.post('/api/autonomous/scheduled/:id/cancel', (req, res) => {
    const id = req.params.id;
    if (scheduledStore.cancelScheduledTask(id)) {
        return res.json({ ok: true, kind: 'one-shot', id });
    }
    const cfg = loadConfig();
    const auto = cfg.autonomous || {};
    const schedules = Array.isArray(auto.schedules) ? auto.schedules : [];
    const next = schedules.filter(s => s.id !== id);
    if (next.length !== schedules.length) {
        saveConfig({ autonomous: { ...auto, schedules: next } });
        daemon.reloadTriggers();
        return res.json({ ok: true, kind: 'cron', id });
    }
    return res.status(404).json({ error: 'Scheduled task not found' });
});

app.get('/api/autonomous/tasks/:id', (req, res) => {
    const task = taskQueue.get(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json(task);
});

app.get('/api/autonomous/tasks/:id/history', (req, res) => {
    const history = taskQueue.getHistory(req.params.id);
    if (!history) return res.status(404).json({ error: 'Task not found' });
    res.json({ taskId: req.params.id, history });
});

app.get('/api/autonomous/tasks/:id/checkpoints', (req, res) => {
    const checkpoints = taskQueue.getCheckpoints(req.params.id);
    if (!checkpoints) return res.status(404).json({ error: 'Task not found' });
    res.json({ taskId: req.params.id, checkpoints });
});

app.post('/api/autonomous/tasks/:id/cancel', (req, res) => {
    try {
        const task = taskQueue.cancel(req.params.id, req.body?.reason || 'Cancelled via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

app.post('/api/autonomous/tasks/:id/retry', (req, res) => {
    try {
        const task = taskQueue.retry(req.params.id, {
            reason: req.body?.reason || 'Retried via API',
            resetRetries: req.body?.resetRetries !== false,
        });
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

app.post('/api/autonomous/tasks/:id/pause', (req, res) => {
    try {
        const task = taskQueue.pause(req.params.id, req.body?.reason || 'Paused via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

app.post('/api/autonomous/tasks/:id/resume', (req, res) => {
    try {
        const task = taskQueue.resume(req.params.id, req.body?.reason || 'Resumed via API');
        res.json({ ok: true, task });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 409).json({ error: err.message });
    }
});

app.post('/api/autonomous/emergency-stop', (req, res) => {
    const result = taskQueue.emergencyStop(req.body?.reason || 'Emergency stop triggered via API');
    res.json({ ok: true, ...result });
});

// ---------- Project Intelligence Engine APIs ----------
app.get('/api/projects', (req, res) => {
    const projects = projectIntelligence.registry.list({
        query: req.query.q || '',
        status: req.query.status || '',
    });
    res.json({ count: projects.length, projects });
});

app.post('/api/projects', (req, res) => {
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

app.get('/api/projects/:id', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    res.json(project);
});

app.patch('/api/projects/:id', (req, res) => {
    try {
        const { name, description, status } = req.body || {};
        const project = projectIntelligence.registry.update(req.params.id, { name, description, status });
        res.json({ ok: true, project });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

app.delete('/api/projects/:id', (req, res) => {
    const ok = projectIntelligence.registry.remove(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Project not found' });
    res.json({ ok: true });
});

app.post('/api/projects/:id/analyze', (req, res) => {
    try {
        const result = projectIntelligence.analyzeProject(req.params.id);
        res.json({ ok: true, ...result });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

app.get('/api/projects/:id/timeline', (req, res) => {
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

app.get('/api/projects/:id/memory', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const entries = req.query.q
        ? projectIntelligence.memory.recall(project.id, req.query.q, { category: req.query.category || null, limit: Number(req.query.limit) || 30 })
        : projectIntelligence.memory.list(project.id, { category: req.query.category || null, includeInactive: req.query.all === '1', limit: Number(req.query.limit) || 50 });
    res.json({ projectId: project.id, count: entries.length, entries });
});

app.post('/api/projects/:id/memory', (req, res) => {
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

app.patch('/api/projects/:id/memory/:memId', (req, res) => {
    try {
        const entry = projectIntelligence.memory.update(req.params.memId, req.body || {});
        res.json({ ok: true, entry });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

app.delete('/api/projects/:id/memory/:memId', (req, res) => {
    const ok = projectIntelligence.memory.remove(req.params.memId);
    if (!ok) return res.status(404).json({ error: 'Project memory not found' });
    res.json({ ok: true });
});

app.get('/api/projects/:id/todos', (req, res) => {
    const project = projectIntelligence.registry.get(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const todos = projectIntelligence.todos.list(project.id, {
        status: req.query.status || null,
        limit: Number(req.query.limit) || 100,
    });
    const tasks = taskQueue.list(50).filter(t => t.projectId === project.id);
    res.json({ projectId: project.id, todos, tasks });
});

app.post('/api/projects/:id/todos', (req, res) => {
    try {
        const project = projectIntelligence.registry.get(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const result = projectIntelligence.todos.addManual({ projectId: project.id, ...(req.body || {}) });
        res.status(201).json({ ok: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/projects/:id/todos/:todoId/status', (req, res) => {
    try {
        const { status, evidence = null } = req.body || {};
        const item = projectIntelligence.todos.updateStatus(req.params.todoId, status, { evidence });
        res.json({ ok: true, item });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

app.get('/api/projects/:id/health', (req, res) => {
    try {
        const health = projectIntelligence.getHealth(req.params.id);
        res.json(health);
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

app.get('/api/projects/:id/briefing', (req, res) => {
    try {
        const tasks = taskQueue.list(50).filter(t => t.projectId === req.params.id);
        const briefing = projectIntelligence.getBriefing(req.params.id, { tasks });
        res.json(briefing);
    } catch (err) {
        res.status(404).json({ error: err.message });
    }
});

// ---------- Per-Project Morning Briefing APIs ----------
app.get('/api/briefing/morning', (req, res) => {
    try {
        const sinceHours = Math.min(Math.max(Number(req.query.sinceHours) || 24, 1), 168);
        const result = generateAllMorningBriefings({
            sinceHours,
            projectId: req.query.projectId || null,
            query: req.query.q || '',
        });
        res.json({ ok: true, ...result, config: getMorningBriefingConfig() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/briefing/morning/run', async (req, res) => {
    try {
        const { sinceHours = 24, notify: shouldNotify = true, projectId = null, query = '' } = req.body || {};
        const result = await runMorningBriefing({
            sinceHours: Number(sinceHours) || 24,
            notifyChannels: Boolean(shouldNotify),
            projectId,
            query,
        });
        res.json({ ok: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/briefing/morning/config', (req, res) => {
    try {
        const { enabled, cron: cronExpr, sinceHours, notify: shouldNotify } = req.body || {};
        const cfg = loadConfig();
        const prevAuto = cfg.autonomous || {};
        const prevMb = getMorningBriefingConfig();
        const nextMb = {
            enabled: enabled !== undefined ? Boolean(enabled) : prevMb.enabled,
            cron: cronExpr ? String(cronExpr).trim() : prevMb.cron,
            sinceHours: Number(sinceHours) ? Math.min(Math.max(Number(sinceHours), 1), 168) : prevMb.sinceHours,
            notify: shouldNotify !== undefined ? Boolean(shouldNotify) : prevMb.notify,
        };
        saveConfig({ autonomous: { ...prevAuto, morningBriefing: nextMb } });
        daemon.reloadTriggers();
        res.json({ ok: true, config: nextMb });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/autonomous/reload', async (req, res) => {
    daemon.reloadTriggers();
    res.json({ ok: true, status: daemon.getStatus() });
});

// ---------- tools & MCP ----------
app.get('/api/tools', (req, res) => {
    res.json({ count: defaultRegistry.list().length, tools: defaultRegistry.list() });
});

// ---------- MCP server configuration (shared store with CLI) ----------
app.get('/api/mcp', (req, res) => {
    res.json({ servers: mcpManager.getOverview(), presets: mcpStore.PRESETS });
});

app.post('/api/mcp/reload', async (req, res) => {
    try {
        const results = await mcpManager.connectAllFromConfig();
        res.json({ ok: true, results, servers: mcpManager.getOverview() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Create (POST) or update (PUT) a server, then (re)connect it live.
async function saveMcpServer(req, res, { createOnly }) {
    const body = req.body || {};
    const originalName = createOnly ? null : req.params.name;
    try {
        const saved = mcpStore.upsertServer(body.name || originalName, body, { originalName, createOnly });
        if (saved.renamedFrom) await mcpManager.disconnectServer(saved.renamedFrom);
        const connection = body.connect === false
            ? { status: 'skipped' }
            : await mcpManager.syncServer(saved.name);
        writeAudit({ event: createOnly ? 'mcp_server_added' : 'mcp_server_updated', server: saved.name, via: 'web' });
        res.status(createOnly ? 201 : 200).json({
            ok: true,
            server: mcpManager.getOverview().find(s => s.name === saved.name),
            connection,
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}

app.post('/api/mcp/servers', (req, res) => saveMcpServer(req, res, { createOnly: true }));
app.put('/api/mcp/servers/:name', (req, res) => saveMcpServer(req, res, { createOnly: false }));

app.delete('/api/mcp/servers/:name', async (req, res) => {
    const name = req.params.name;
    await mcpManager.disconnectServer(name);
    if (!mcpStore.removeServer(name)) return res.status(404).json({ error: 'MCP server not found' });
    writeAudit({ event: 'mcp_server_removed', server: name, via: 'web' });
    res.json({ ok: true });
});

app.post('/api/mcp/servers/:name/toggle', async (req, res) => {
    const name = req.params.name;
    const current = mcpStore.getServerRaw(name);
    if (!current) return res.status(404).json({ error: 'MCP server not found' });
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled === false;
    mcpStore.setEnabled(name, enabled);
    const connection = await mcpManager.syncServer(name);
    writeAudit({ event: 'mcp_server_toggled', server: name, enabled, via: 'web' });
    res.json({ ok: true, enabled, connection, server: mcpManager.getOverview().find(s => s.name === name) });
});

app.post('/api/mcp/servers/:name/reconnect', async (req, res) => {
    const name = req.params.name;
    if (!mcpStore.getServerRaw(name)) return res.status(404).json({ error: 'MCP server not found' });
    const connection = await mcpManager.syncServer(name);
    res.json({ ok: connection.status === 'connected', connection, server: mcpManager.getOverview().find(s => s.name === name) });
});

// Test a saved server (by name) or an unsaved draft (body) without touching live registry.
app.post('/api/mcp/test', async (req, res) => {
    try {
        const body = req.body || {};
        const existing = body.originalName ? (mcpStore.getServerRaw(body.originalName) || {}) : {};
        const draft = mcpStore.normalizeServer(body, existing);
        res.json(await testServerConfig(draft));
    } catch (err) {
        res.status(400).json({ ok: false, error: err.message, tools: [] });
    }
});

app.post('/api/mcp/servers/:name/test', async (req, res) => {
    const cfg = mcpStore.getServerRaw(req.params.name);
    if (!cfg) return res.status(404).json({ error: 'MCP server not found' });
    res.json(await testServerConfig(cfg));
});

app.post('/api/mcp/import', async (req, res) => {
    try {
        const { json, overwrite = false } = req.body || {};
        const result = mcpStore.importServers(json ?? req.body, { overwrite });
        await Promise.all([...result.added, ...result.updated].map(n => mcpManager.syncServer(n)));
        writeAudit({ event: 'mcp_import', via: 'web', added: result.added, updated: result.updated });
        res.json({ ok: true, ...result, servers: mcpManager.getOverview() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/mcp/export', (req, res) => {
    res.json(mcpStore.exportServers({ masked: true }));
});

app.post('/api/mcp/discover', async (req, res) => {
    try {
        const { url } = req.body || {};
        if (!url) return res.status(400).json({ error: 'url is required' });
        const meta = await discoverOAuthMetadata(url);
        res.json({ ok: true, ...meta });
    } catch (err) {
        res.status(400).json({ ok: false, error: err.message });
    }
});

app.post('/api/integrations/custom', (req, res) => {
    try {
        const created = addCustomProvider(req.body || {});
        if (req.body?.clientId || req.body?.clientSecret) {
            oauthManager.saveClientConfig(created.id, {
                clientId: req.body.clientId,
                clientSecret: req.body.clientSecret,
                redirectUri: req.body.redirectUri,
                scopes: req.body.defaultScopes || req.body.scopes,
                authorizationUrl: created.oauth.authorizationUrl,
                tokenUrl: created.oauth.tokenUrl,
                mcpUrl: created.mcpUrl,
            });
        }
        writeAudit({ event: 'custom_oauth_provider_added', provider: created.id, mcpUrl: created.mcpUrl });
        res.status(201).json({ ok: true, provider: created });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/integrations/custom/:id', (req, res) => {
    if (!removeCustomProvider(req.params.id)) {
        return res.status(404).json({ error: 'Custom provider not found' });
    }
    res.json({ ok: true });
});

// ============================================================================
// OAUTH 2.0 & INTEGRATION CATALOG ENDPOINTS
// ============================================================================

function buildIntegrationCatalog() {
    const overviewByName = new Map(mcpManager.getOverview().map(s => [s.name, s]));
    return listProviders().map(p => {
        const client = oauthManager.getPublicClientConfig(p.id);
        const connections = oauthManager.listConnections(p.id).map(c => {
            const serverName = c.mcpServerName || mcpStore.mcpServerNameForOAuth(p.id, c.accountId);
            const mcpState = overviewByName.get(serverName) || null;
            return {
                ...c,
                mcpServerName: serverName,
                mcpStatus: mcpState?.status || 'not_configured',
                toolCount: mcpState?.toolCount || 0,
                mcpError: mcpState?.error || null,
            };
        });
        const anyConnected = connections.some(c => c.status === 'connected');
        const anyReconnect = connections.some(c => c.status === 'reconnect_required' || c.mcpStatus === 'auth_required');
        return {
            id: p.id,
            name: p.name,
            category: p.category,
            description: p.description,
            mcpUrl: client.mcpUrl || p.mcpUrl,
            transport: p.transport,
            authType: p.authType,
            docsUrl: p.docsUrl,
            capabilities: p.capabilities || {},
            setupNotes: p.setupNotes || [],
            client,
            connections,
            status: anyConnected ? 'connected' : (anyReconnect ? 'reconnect_required' : 'disconnected'),
        };
    });
}

app.get('/api/integrations', (req, res) => {
    res.json({ providers: buildIntegrationCatalog() });
});

app.post('/api/oauth/clients/:providerId', (req, res) => {
    try {
        const saved = oauthManager.saveClientConfig(req.params.providerId, req.body || {});
        writeAudit({ event: 'oauth_client_configured', provider: saved.providerId, via: 'web' });
        res.json({ ok: true, client: oauthManager.getPublicClientConfig(saved.providerId) });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.post('/api/oauth/start', (req, res) => {
    try {
        const { providerId, accountId = 'default', label = '', redirectUri } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);
        const defaultRedirect = redirectUri || `${req.protocol}://${req.get('host')}/api/oauth/callback`;
        const started = oauthManager.startAuthorization({
            providerId,
            accountId,
            label: label || accountId,
            mcpServerName: serverName,
            overrides: { redirectUri: defaultRedirect },
        });
        writeAudit({ event: 'oauth_started', provider: started.providerId, accountId: started.accountId, via: 'web' });
        res.json({ ok: true, ...started });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.get('/api/oauth/callback', async (req, res) => {
    try {
        const conn = await oauthManager.handleCallback(req.query || {});
        const provider = getProvider(conn.providerId);
        const clientCfg = oauthManager.getPublicClientConfig(conn.providerId);
        const mcpUrl = clientCfg.mcpUrl || provider?.mcpUrl;
        const serverName = conn.mcpServerName || mcpStore.mcpServerNameForOAuth(conn.providerId, conn.accountId);

        let mcpConnection = null;
        if (mcpUrl) {
            mcpStore.upsertServer(serverName, {
                transport: provider?.transport || 'http',
                url: mcpUrl,
                enabled: true,
                auth: { type: 'oauth', providerId: conn.providerId, accountId: conn.accountId },
            });
            mcpConnection = await mcpManager.syncServer(serverName);
        }

        writeAudit({
            event: 'oauth_connected',
            provider: conn.providerId,
            accountId: conn.accountId,
            mcpStatus: mcpConnection?.status || 'no_endpoint',
            toolCount: mcpConnection?.tools?.length || 0,
        });

        const msg = mcpConnection?.status === 'connected'
            ? `Terhubung ke ${provider?.name || conn.providerId} (${conn.accountId}) — ${mcpConnection.tools.length} MCP tools ditemukan.`
            : (mcpConnection?.status === 'error'
                ? `OAuth berhasil untuk ${conn.providerId} (${conn.accountId}), namun koneksi MCP gagal: ${mcpConnection.error}`
                : `OAuth berhasil untuk ${conn.providerId} (${conn.accountId}).`);

        res.status(200).type('html').send(renderCallbackHtml({
            ok: true,
            title: '✔ OAuth Terhubung',
            message: msg,
            payload: {
                providerId: conn.providerId,
                accountId: conn.accountId,
                mcpStatus: mcpConnection?.status || null,
                toolCount: mcpConnection?.tools?.length || 0,
            },
        }));
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        const msg = err instanceof OAuthError ? err.userMessage : err.message;
        writeAudit({ event: 'oauth_callback_error', code: err.code || 'ERROR', error: msg });
        res.status(status).type('html').send(renderCallbackHtml({
            ok: false,
            title: '✖ OAuth Gagal',
            message: msg,
            payload: { error: msg, code: err.code || 'OAUTH_ERROR' },
        }));
    }
});

app.get('/api/oauth/connections', (req, res) => {
    res.json({ connections: oauthManager.listConnections(req.query.providerId || null) });
});

app.post('/api/oauth/disconnect', async (req, res) => {
    try {
        const { providerId, accountId = 'default', revoke = true } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const result = await oauthManager.disconnect(providerId, accountId, { revoke });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);
        await mcpManager.disconnectServer(serverName);
        if (mcpStore.getServerRaw(serverName)) mcpStore.setEnabled(serverName, false);
        writeAudit({ event: 'oauth_disconnected', provider: providerId, accountId, revokedRemotely: result.revokedRemotely });
        res.json({ ok: true, ...result });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.post('/api/oauth/reconnect', async (req, res) => {
    try {
        const { providerId, accountId = 'default' } = req.body || {};
        if (!providerId) return res.status(400).json({ error: 'providerId is required' });
        const serverName = mcpStore.mcpServerNameForOAuth(providerId, accountId);

        // Try refreshing the token first; if that fails or requires re-auth, return a new authUrl
        try {
            await oauthManager.forceRefresh(providerId, accountId);
            const mcpConnection = mcpStore.getServerRaw(serverName)
                ? await mcpManager.syncServer(serverName)
                : null;
            return res.json({ ok: true, refreshed: true, mcpConnection });
        } catch {
            const defaultRedirect = `${req.protocol}://${req.get('host')}/api/oauth/callback`;
            const started = oauthManager.startAuthorization({
                providerId,
                accountId,
                mcpServerName: serverName,
                overrides: { redirectUri: defaultRedirect },
            });
            return res.json({ ok: true, refreshed: false, requiresAuth: true, ...started });
        }
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

// ---------- human-in-the-loop approvals ----------
app.get('/api/approvals', (req, res) => {
    res.json({ approvals: listApprovals(req.query.status || null) });
});

app.post('/api/approvals/:id/approve', async (req, res) => {
    const record = getApproval(req.params.id);
    if (!record) return res.status(404).json({ error: 'Approval not found' });
    if (record.status !== 'pending') {
        return res.status(409).json({ error: `Approval already ${record.status}` });
    }

    const execResult = await defaultRegistry.execute(record.toolName, record.args, {
        autonomous: true,
        source: `approved:${record.id}`,
        bypassApproval: true,
    });

    const updated = updateApproval(record.id, {
        status: execResult.ok ? 'approved_executed' : 'approved_failed',
        resolvedAt: new Date().toISOString(),
        result: execResult,
    });
    writeAudit({ event: 'approval_approved', approvalId: record.id, tool: record.toolName, ok: execResult.ok });

    // Notify autonomous task queue in case a WAITING_APPROVAL task was blocked on this approval
    const resumedTask = taskQueue.onApprovalResolved(updated, execResult);

    // Automatically resume the Web interactive agent loop so Veril finishes the task!
    let continuation = null;
    if ((record.source === 'web-interactive' || record.source === 'web-interactive-incognito') && req.body?.resume !== false) {
        try {
            continuation = await agent.resumeAfterApproval(record, execResult, {
                incognito: record.source === 'web-interactive-incognito',
            });
        } catch (err) {
            continuation = { ok: false, error: err.message, response: `Tool berhasil dijalankan, namun gagal melanjutkan respons otomatis: ${err.message}` };
        }
    }

    res.json({ ok: true, approval: updated, continuation, resumedTask });
});

app.post('/api/approvals/:id/reject', (req, res) => {
    const record = getApproval(req.params.id);
    if (!record) return res.status(404).json({ error: 'Approval not found' });
    if (record.status !== 'pending') {
        return res.status(409).json({ error: `Approval already ${record.status}` });
    }

    const updated = updateApproval(record.id, {
        status: 'rejected',
        resolvedAt: new Date().toISOString(),
        result: { reason: req.body?.reason || 'Rejected by user' },
    });
    writeAudit({ event: 'approval_rejected', approvalId: record.id, tool: record.toolName });
    const updatedTask = taskQueue.onApprovalResolved(updated, null);
    res.json({ ok: true, approval: updated, updatedTask });
});

// ---------- persistent memory (Memory Intelligence System) ----------
app.get('/api/memory', (req, res) => {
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

app.get('/api/memory/stats', (req, res) => {
    res.json(memory.memoryEngine.stats());
});

app.post('/api/memory', (req, res) => {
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

app.post('/api/memory/consolidate', (req, res) => {
    const result = memory.memoryEngine.consolidate({ projectId: req.body?.projectId || null });
    res.json({ ok: true, ...result, stats: memory.memoryEngine.stats() });
});

app.post('/api/memory/maintenance', (req, res) => {
    const result = memory.memoryEngine.runMaintenance();
    res.json({ ok: true, ...result, stats: memory.memoryEngine.stats() });
});

app.get('/api/memory/:id', (req, res) => {
    const rec = memory.memoryEngine.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Memory not found' });
    res.json(rec);
});

app.patch('/api/memory/:id', (req, res) => {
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

app.get('/api/memory/:id/history', (req, res) => {
    const rec = memory.memoryEngine.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Memory not found' });
    res.json({ id: rec.id, version: rec.version, revisions: rec.revisions || [] });
});

app.post('/api/memory/:id/archive', (req, res) => {
    try {
        const updated = memory.memoryEngine.archive(req.params.id, req.body?.reason || 'Archived via API', 'web-ui');
        res.json({ ok: true, memory: updated });
    } catch (err) {
        res.status(/not found/i.test(err.message) ? 404 : 400).json({ error: err.message });
    }
});

app.delete('/api/memory/:id', (req, res) => {
    const deleted = memory.forget(req.params.id, 'web-ui');
    if (!deleted) return res.status(404).json({ error: 'Memory not found' });
    res.json({ ok: true });
});

// ---------- notifications & webhooks ----------
app.get('/api/notifications', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    res.json({ notifications: listNotifications(limit) });
});

app.post('/api/notifications/test', async (req, res) => {
    try {
        const entry = await notify({
            title: '🔔 Test Notifikasi Veril Autonomous',
            message: 'Koneksi notifikasi Veril (Telegram / Discord Webhook) berhasil aktif!',
            level: 'success',
            force: true,
        });
        res.json({ ok: true, notification: entry });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------- email triage & notification settings ----------
app.get('/api/email/config', (req, res) => {
    const cfg = loadConfig();
    const notif = cfg.autonomous?.notifications || {};
    const triage = getEmailTriageConfig();
    const gmailConns = oauthManager.listConnections('gmail');
    res.json({
        triage,
        gmailConnected: gmailConns.some(c => c.status === 'connected'),
        gmailAccounts: gmailConns,
        notifications: {
            telegram: {
                hasBotToken: Boolean(notif.telegram?.botToken),
                chatId: notif.telegram?.chatId || '',
            },
            hasDiscordWebhook: Boolean(notif.discordWebhookUrl),
            hasWebhook: Boolean(notif.webhookUrl),
        },
    });
});

app.post('/api/email/config', (req, res) => {
    try {
        const { triage = {}, notifications = {} } = req.body || {};
        const cfg = loadConfig();
        const prevAuto = cfg.autonomous || {};
        const prevNotif = prevAuto.notifications || {};
        const prevTriage = getEmailTriageConfig();

        const toList = (v, fallback) => {
            if (Array.isArray(v)) return v.map(s => String(s).trim()).filter(Boolean);
            if (typeof v === 'string') return v.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
            return fallback;
        };

        const nextTriage = {
            enabled: triage.enabled !== undefined ? Boolean(triage.enabled) : prevTriage.enabled,
            realtime: triage.realtime !== undefined ? Boolean(triage.realtime) : prevTriage.realtime,
            pollIntervalSec: Number(triage.pollIntervalSec) ? Math.min(Math.max(Number(triage.pollIntervalSec), 10), 600) : prevTriage.pollIntervalSec,
            cron: triage.cron ? String(triage.cron).trim() : prevTriage.cron,
            accountId: triage.accountId ? String(triage.accountId).trim() : prevTriage.accountId,
            query: triage.query ? String(triage.query).trim() : prevTriage.query,
            maxEmails: Number(triage.maxEmails) || prevTriage.maxEmails,
            vipSenders: toList(triage.vipSenders, prevTriage.vipSenders),
            importantKeywords: toList(triage.importantKeywords, prevTriage.importantKeywords),
            ignoreKeywords: toList(triage.ignoreKeywords, prevTriage.ignoreKeywords),
        };

        const nextNotif = {
            telegram: {
                botToken: (notifications.telegram?.botToken && !String(notifications.telegram.botToken).includes('••••'))
                    ? String(notifications.telegram.botToken).trim()
                    : (prevNotif.telegram?.botToken || ''),
                chatId: notifications.telegram?.chatId !== undefined
                    ? String(notifications.telegram.chatId).trim()
                    : (prevNotif.telegram?.chatId || ''),
            },
            discordWebhookUrl: (notifications.discordWebhookUrl !== undefined && !String(notifications.discordWebhookUrl).includes('••••'))
                ? (String(notifications.discordWebhookUrl).trim() || prevNotif.discordWebhookUrl || '')
                : (prevNotif.discordWebhookUrl || ''),
            webhookUrl: (notifications.webhookUrl !== undefined && !String(notifications.webhookUrl).includes('••••'))
                ? (String(notifications.webhookUrl).trim() || prevNotif.webhookUrl || '')
                : (prevNotif.webhookUrl || ''),
        };

        // Allow explicit clearing when user sends clearDiscord / clearTelegram
        if (notifications.clearDiscord) nextNotif.discordWebhookUrl = '';
        if (notifications.clearTelegram) nextNotif.telegram.botToken = '';

        saveConfig({
            autonomous: {
                ...prevAuto,
                emailTriage: nextTriage,
                notifications: nextNotif,
            },
        });
        daemon.reloadTriggers();
        writeAudit({ event: 'email_triage_configured', enabled: nextTriage.enabled, cron: nextTriage.cron });
        res.json({ ok: true, triage: nextTriage });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/email/triage', async (req, res) => {
    try {
        const result = await runEmailTriage({
            forceAll: Boolean(req.body?.forceAll),
        });
        res.json(result);
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 500;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.get('/api/email/history', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 40, 200);
    res.json({ items: getTriageHistory(limit) });
});

// ---------- Google Calendar REST APIs ----------
app.get('/api/calendar/schedule', async (req, res) => {
    try {
        const data = await calendarClient.getSchedule({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'primary',
            date: req.query.date || null,
            startDate: req.query.startDate || null,
            endDate: req.query.endDate || null,
            relative: req.query.relative || null,
            query: req.query.q || '',
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.get('/api/calendar/today', async (req, res) => {
    try {
        const data = await calendarClient.getTodaySchedule({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'primary',
            date: req.query.date || null,
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.get('/api/calendar/events', async (req, res) => {
    try {
        const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
        const timeMin = req.query.timeMin || new Date().toISOString();
        const timeMax = req.query.timeMax || new Date(Date.now() + days * 86400000).toISOString();
        const events = await calendarClient.listEvents({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'primary',
            timeMin,
            timeMax,
            query: req.query.q || '',
            maxResults: Number(req.query.limit) || 25,
        });
        res.json({ ok: true, count: events.length, events });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.post('/api/calendar/events', async (req, res) => {
    try {
        const event = await calendarClient.createEvent(req.body || {});
        res.status(201).json({ ok: true, event });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.delete('/api/calendar/events/:eventId', async (req, res) => {
    try {
        const result = await calendarClient.deleteEvent({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'primary',
            eventId: req.params.eventId,
        });
        res.json(result);
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

app.post('/api/webhooks/:source', (req, res) => {
    const task = daemon.triggerWebhook(req.params.source, req.body);
    res.status(202).json({ ok: true, task });
});

const PORT = process.env.PORT || 3000;

async function startServer() {
    await daemon.start();
    const server = app.listen(PORT, () => {
        try {
            fs.mkdirSync(path.dirname(bgDaemon.PID_FILE), { recursive: true });
            fs.writeFileSync(bgDaemon.PID_FILE, JSON.stringify({
                pid: process.pid,
                port: Number(PORT),
                startedAt: new Date().toISOString(),
                cwd: process.cwd(),
            }, null, 2), 'utf8');
        } catch { /* non-fatal */ }
        dbg.ok('DAEMON', `Veril Autonomous Agent listening on http://localhost:${PORT} (PID ${process.pid})`);
    });

    const shutdown = async () => {
        try {
            if (fs.existsSync(bgDaemon.PID_FILE)) {
                const cur = JSON.parse(fs.readFileSync(bgDaemon.PID_FILE, 'utf8'));
                if (cur.pid === process.pid) fs.unlinkSync(bgDaemon.PID_FILE);
            }
        } catch { /* ignore */ }
        await daemon.stop();
        server.close(() => process.exit(0));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

if (require.main === module) {
    startServer().catch(err => {
        console.error('Failed to start HAN Autonomous Agent:', err);
        process.exit(1);
    });
}

module.exports = { app, startServer };
