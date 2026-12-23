'use strict';

/**
 * Comprehensive Automated Test Suite for Veril Project Intelligence Engine.
 * Covers: Registry, Structure Analysis, Timeline, Project Memory, TODO Intelligence,
 * Project Health, Context Switching & Briefing, Task Lifecycle Integration, and REST APIs.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { ProjectIntelligenceEngine, EVENT_TYPES, MEMORY_CATEGORIES, TODO_STATUSES } = require('../src/projects');
const { analyzeProjectStructure } = require('../src/projects/analyzer');
const { ToolRegistry } = require('../src/agents/tools/registry');
const { registerProjectTools } = require('../src/agents/tools/project-tools');
const { app } = require('../server');

function mkTmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), `veril-proj-${prefix}-`));
}

function rmDirSafe(dir) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

function httpReq(port, method, reqPath, body = null) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: reqPath,
            method,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        }, (res) => {
            let raw = '';
            res.on('data', c => { raw += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(raw) }); }
                catch { resolve({ status: res.statusCode, body: raw }); }
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

async function run() {
    const tmpDirs = [];
    const track = (d) => { tmpDirs.push(d); return d; };

    try {
        const engineDataDir = track(mkTmpDir('data'));
        const engine = new ProjectIntelligenceEngine(engineDataDir);

        // Create two sample projects with identical basename "app" in different parent folders
        const rootA = track(mkTmpDir('wsA'));
        const rootB = track(mkTmpDir('wsB'));
        const projNodeDir = path.join(rootA, 'app');
        const projPyDir = path.join(rootB, 'app');
        fs.mkdirSync(path.join(projNodeDir, 'src'), { recursive: true });
        fs.mkdirSync(path.join(projNodeDir, 'node_modules', 'fake-pkg'), { recursive: true });
        fs.mkdirSync(path.join(projNodeDir, '.git', 'logs'), { recursive: true });
        fs.mkdirSync(path.join(projPyDir, 'tests'), { recursive: true });

        // Populate Node.js project
        fs.writeFileSync(path.join(projNodeDir, 'package.json'), JSON.stringify({
            name: 'node-app',
            version: '1.0.0',
            main: 'src/index.js',
            scripts: { test: 'node test.js' },
            dependencies: { express: '^5.0.0' },
        }, null, 2));
        fs.writeFileSync(path.join(projNodeDir, '.gitignore'), 'ignored-dir/\n*.log\n');
        fs.writeFileSync(path.join(projNodeDir, 'README.md'), '# Node App\nDocumentation.');
        fs.writeFileSync(path.join(projNodeDir, 'src', 'index.js'), '// TODO: implement caching layer\n// FIXME: handle null payload\nconsole.log("hi");\n');
        fs.writeFileSync(path.join(projNodeDir, 'node_modules', 'fake-pkg', 'index.js'), '// TODO: should never be scanned\n');
        // Sensitive files that MUST be excluded
        fs.writeFileSync(path.join(projNodeDir, '.env'), 'SECRET_KEY=supersecret1234567890\n');
        fs.writeFileSync(path.join(projNodeDir, 'private.key'), '-----BEGIN PRIVATE KEY-----\n');
        // Fake git metadata
        fs.writeFileSync(path.join(projNodeDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
        fs.writeFileSync(path.join(projNodeDir, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/test/node-app.git\n');
        fs.writeFileSync(path.join(projNodeDir, '.git', 'logs', 'HEAD'),
            '0000000 1111111111111111111111111111111111111111 Dev <d@e.com> 1700000000 +0000\tcommit (initial): Initial commit\n' +
            '1111111 2222222222222222222222222222222222222222 Dev <d@e.com> 1700003600 +0000\tcommit: Add API routes\n'
        );

        // Populate Python project
        fs.writeFileSync(path.join(projPyDir, 'pyproject.toml'), '[project]\nname = "py-app"\n');
        fs.writeFileSync(path.join(projPyDir, 'main.py'), '# TODO: add CLI flags\nprint("hello")\n');
        fs.writeFileSync(path.join(projPyDir, 'tests', 'test_main.py'), 'def test_ok(): assert True\n');

        // ── 1. PROJECT REGISTRY & IDENTITY ─────────────────────────────────
        console.log('[1/8] Testing Project Registry, Identity Separation & Move Detection...');
        const regNode = engine.registerProject(projNodeDir, { description: 'Node API service' });
        const regNodeDup = engine.registerProject(projNodeDir);
        assert.strictEqual(regNode.created, true);
        assert.strictEqual(regNodeDup.created, false);
        assert.strictEqual(regNode.project.id, regNodeDup.project.id, 'Duplicate registration must reuse ID');

        const regPy = engine.registerProject(projPyDir, { description: 'Python worker' });
        assert.notStrictEqual(regNode.project.id, regPy.project.id, 'Same-name folders at different paths must have distinct IDs');

        // Directory movement detection
        const movedRoot = track(mkTmpDir('moved'));
        const movedTarget = path.join(movedRoot, 'app-relocated');
        fs.cpSync(projNodeDir, movedTarget, { recursive: true });
        rmDirSafe(projNodeDir);
        const regMoved = engine.registerProject(movedTarget);
        assert.strictEqual(regMoved.moved, true, 'Moved project directory should be detected via Git fingerprint/remote');
        assert.strictEqual(regMoved.project.id, regNode.project.id, 'Moved project must preserve original project ID');
        assert(regMoved.project.previousPaths.includes(projNodeDir), 'Previous path must be recorded');

        // ── 2. STRUCTURE ANALYSIS (MULTI-STACK, INCREMENTAL, SENSITIVE) ────
        console.log('[2/8] Testing Structure Analysis, Sensitive Exclusions & Incremental Scanning...');
        const aNode = engine.analyzeProject(regMoved.project.id);
        assert.strictEqual(aNode.profile.runtime, 'Node.js');
        assert(aNode.profile.frameworks.includes('Express'));
        assert(aNode.profile.excludedSensitiveCount >= 2, '.env and private.key must be excluded');
        assert(!Object.keys(aNode.project.fileHashes).some(k => k.includes('node_modules')), 'node_modules must not be indexed');
        assert(!Object.keys(aNode.project.fileHashes).some(k => k === '.env' || k === 'private.key'), 'Sensitive files must not be indexed');

        const aPy = engine.analyzeProject(regPy.project.id);
        assert.strictEqual(aPy.profile.runtime, 'Python');
        assert(aPy.profile.languages.includes('Python'));

        // Incremental scan: add 1 new file, verify unchanged files counted
        fs.writeFileSync(path.join(movedTarget, 'src', 'helper.js'), 'module.exports = () => 1;\n');
        const aNode2 = engine.analyzeProject(regMoved.project.id);
        assert.strictEqual(aNode2.profile.changes.incremental, true);
        assert(aNode2.profile.changes.addedFiles.includes('src/helper.js'));
        assert(aNode2.profile.changes.unchangedCount >= 2);

        // Cancellation via AbortController
        const ac = new AbortController();
        ac.abort();
        assert.throws(() => analyzeProjectStructure(movedTarget, { signal: ac.signal }), /cancelled/i);

        // ── 3. PROJECT TIMELINE ────────────────────────────────────────────
        console.log('[3/8] Testing Project Timeline, Deduplication, Git Sync & Filtering...');
        const gitEvents = engine.timeline.list({ projectId: regMoved.project.id, type: EVENT_TYPES.GIT_COMMIT });
        assert(gitEvents.length >= 2, 'Git commits from .git/logs/HEAD should be synced');

        const r1 = engine.timeline.record({ projectId: regMoved.project.id, type: EVENT_TYPES.TEST_EXECUTED, description: 'npm test passed', verified: true });
        const r2 = engine.timeline.record({ projectId: regMoved.project.id, type: EVENT_TYPES.TEST_EXECUTED, description: 'npm test passed', verified: true });
        assert.strictEqual(r1.deduplicated, false);
        assert.strictEqual(r2.deduplicated, true, 'Duplicate timeline event within window must be deduplicated');

        // ── 4. PROJECT MEMORY & DECISION LOG ───────────────────────────────
        console.log('[4/8] Testing Project Memory, Secret Guard, Contradictions & Outdated Flagging...');
        assert.throws(() => engine.memory.add({
            projectId: regMoved.project.id,
            category: MEMORY_CATEGORIES.FACT,
            content: 'Use key sk-ant-secret1234567890123456',
        }), /secret/i, 'Secrets must be blocked from project memory');

        const dec1 = engine.memory.add({
            projectId: regMoved.project.id,
            category: MEMORY_CATEGORIES.DECISION,
            topic: 'storage',
            content: 'Use atomic JSON files for local-first persistence',
            reasoning: 'Zero external DB dependency',
            relatedFiles: ['src/helper.js'],
            source: 'user',
            confidence: 'confirmed',
        });
        assert.strictEqual(dec1.entry.confidence, 'confirmed');

        // Contradicting confirmed decision supersedes old one
        const dec2 = engine.memory.add({
            projectId: regMoved.project.id,
            category: MEMORY_CATEGORIES.DECISION,
            topic: 'storage',
            content: 'Migrate local storage to SQLite',
            reasoning: 'Better query performance',
            source: 'user',
            confidence: 'confirmed',
        });
        assert.strictEqual(dec2.contradiction, dec1.entry.id);
        const recalled = engine.memory.recall(regMoved.project.id, 'storage');
        assert.strictEqual(recalled.length, 1);
        assert(recalled[0].content.includes('SQLite'));

        // Expired memory flagging
        engine.memory.add({
            projectId: regMoved.project.id,
            category: MEMORY_CATEGORIES.FACT,
            topic: 'temp',
            content: 'Temporary staging note',
            expiresAt: new Date(Date.now() - 1000).toISOString(),
        });
        const flagged = engine.memory.flagOutdated(regMoved.project.id);
        assert(flagged >= 1, 'Expired memory should be flagged outdated');

        // ── 5. TODO INTELLIGENCE ───────────────────────────────────────────
        console.log('[5/8] Testing TODO Detection, Safe Reconciliation & Completion Verification...');
        const openTodos = engine.todos.list(regMoved.project.id, { status: TODO_STATUSES.OPEN });
        assert(openTodos.some(t => t.tag === 'TODO' && t.description.includes('caching')), 'TODO comment should be detected');
        assert(openTodos.some(t => t.tag === 'FIXME' && t.description.includes('null payload')), 'FIXME comment should be detected');
        assert(!openTodos.some(t => t.description.includes('should never be scanned')), 'node_modules TODOs must be ignored');

        // Remove TODO comment from file -> must NOT auto-mark COMPLETED
        fs.writeFileSync(path.join(movedTarget, 'src', 'index.js'), 'console.log("hi");\n');
        engine.analyzeProject(regMoved.project.id);
        const cachingTodo = engine.todos.list(regMoved.project.id).find(t => t.description.includes('caching'));
        assert.strictEqual(cachingTodo.status, TODO_STATUSES.OPEN, 'Disappeared TODO must NOT auto-complete');
        assert.strictEqual(cachingTodo.missingFromSource, true);

        // Completion requires explicit evidence
        assert.throws(() => engine.todos.updateStatus(cachingTodo.id, TODO_STATUSES.COMPLETED), /evidence/i);
        engine.todos.updateStatus(cachingTodo.id, TODO_STATUSES.COMPLETED, { evidence: 'Verified via unit test' });
        assert.strictEqual(engine.todos.list(regMoved.project.id).find(t => t.id === cachingTodo.id).status, TODO_STATUSES.COMPLETED);

        // ── 6. PROJECT HEALTH ──────────────────────────────────────────────
        console.log('[6/8] Testing Evidence-Based Project Health...');
        const health = engine.getHealth(regMoved.project.id, {
            testRunResult: { ok: true, description: 'All tests passed' },
            buildResult: { ok: false, error: 'Lint error in src/index.js' },
        });
        assert.strictEqual(health.categories.testHealth.status, 'healthy');
        assert.strictEqual(health.categories.codeHealth.status, 'problem');
        assert(health.methodology.includes('not a security guarantee'));

        // ── 7. CONTEXT SWITCHING, BRIEFING & TASK LIFECYCLE INTEGRATION ────
        console.log('[7/8] Testing Context Switching, Ambiguity Handling, Briefing & Task Hook...');
        const byPath = engine.resolveContext({ cwd: path.join(movedTarget, 'src') });
        assert.strictEqual(byPath.resolved, true);
        assert.strictEqual(byPath.project.id, regMoved.project.id);

        // Multiple projects named "app" -> ambiguous!
        const ambig = engine.resolveContext({ query: 'app' });
        assert.strictEqual(ambig.ambiguous, true);
        assert(ambig.candidates.length >= 2);

        // Task lifecycle integration hook
        engine.recordTaskOutcome({
            id: 'tsk_demo_1',
            projectId: regMoved.project.id,
            goal: 'Refactor authentication middleware',
            state: 'COMPLETED',
            verification: { verdict: 'PASS' },
        });

        const briefing = engine.getBriefing(regMoved.project.id);
        assert.strictEqual(briefing.overview.name, 'app');
        assert(briefing.importantDecisions.length >= 1);
        assert(briefing.currentProgress.recordedProgress.length >= 1);
        assert(briefing.suggestedNextSteps.length >= 1);

        // Native tools registration check
        const reg = new ToolRegistry();
        registerProjectTools(reg);
        for (const name of ['get_recent_projects', 'project_briefing', 'project_analyze', 'project_memory_record', 'project_memory_recall', 'project_todos_and_health']) {
            assert(reg.get(name), `Tool ${name} should be registered`);
        }

        // ── 8. REST API INTEGRATION ────────────────────────────────────────
        console.log('[8/8] Testing Project Intelligence REST API Endpoints...');
        const server = await new Promise(resolve => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });
        const port = server.address().port;
        let apiProjId = null;

        try {
            const created = await httpReq(port, 'POST', '/api/projects', { path: projPyDir, name: 'API Py Test', analyze: true });
            assert([200, 201].includes(created.status));
            apiProjId = created.json.project.id;

            const listRes = await httpReq(port, 'GET', '/api/projects');
            assert.strictEqual(listRes.status, 200);
            assert(listRes.json.projects.some(p => p.id === apiProjId));

            const tlRes = await httpReq(port, 'GET', `/api/projects/${apiProjId}/timeline`);
            assert.strictEqual(tlRes.status, 200);

            const memPost = await httpReq(port, 'POST', `/api/projects/${apiProjId}/memory`, {
                category: 'DECISION',
                topic: 'testing',
                content: 'Use pytest for Python unit tests',
            });
            assert.strictEqual(memPost.status, 201);

            const todoRes = await httpReq(port, 'GET', `/api/projects/${apiProjId}/todos`);
            assert.strictEqual(todoRes.status, 200);
            assert(Array.isArray(todoRes.json.todos));

            const healthRes = await httpReq(port, 'GET', `/api/projects/${apiProjId}/health`);
            assert.strictEqual(healthRes.status, 200);
            assert(healthRes.json.categories);

            const briefRes = await httpReq(port, 'GET', `/api/projects/${apiProjId}/briefing`);
            assert.strictEqual(briefRes.status, 200);
            assert(briefRes.json.overview);

            const delRes = await httpReq(port, 'DELETE', `/api/projects/${apiProjId}`);
            assert.strictEqual(delRes.status, 200);
        } finally {
            await new Promise(resolve => server.close(resolve));
        }

        console.log('\nALL PROJECT INTELLIGENCE TESTS PASSED! (8/8 suites)');
    } finally {
        for (const d of tmpDirs) rmDirSafe(d);
    }
}

run().catch(err => {
    console.error('PROJECT INTELLIGENCE TEST FAILED:', err);
    process.exit(1);
});
