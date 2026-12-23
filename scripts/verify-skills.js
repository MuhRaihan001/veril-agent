'use strict';

/**
 * 18-Point Automated Test Suite for HAN Agent Skills Framework.
 * Zero external API keys required (uses isolated temp directories & mock config).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { parseFrontmatter, validateSkillMetadata } = require('../src/skills/frontmatter');
const { SkillService } = require('../src/skills/skill-service');
const { ToolRegistry } = require('../src/agents/tools/registry');
const { registerSkillTools } = require('../src/agents/tools/skill-tools');
const ClaudeModel = require('../src/agents/models/Anthropic');
const GeminiModel = require('../src/agents/models/Google');
const OpenAiModel = require('../src/agents/models/OpenAi');

async function run() {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'han-skills-test-'));
    const skillsDir = path.join(tmpRoot, 'skills');
    const importSrcRoot = path.join(tmpRoot, 'import-sources');
    const outsideSecret = path.join(tmpRoot, 'outside-secret.txt');
    const metricsFile = path.join(tmpRoot, 'skill-metrics.json');

    fs.mkdirSync(skillsDir, { recursive: true });
    fs.mkdirSync(importSrcRoot, { recursive: true });
    fs.writeFileSync(outsideSecret, 'TOP_SECRET_OUTSIDE_DATA', 'utf8');

    let mockConfig = { 'active-skills': [], skills: { allowScripts: false } };
    const service = new SkillService({
        skillsDir,
        metricsFile,
        configLoader: () => mockConfig,
        configSaver: (updates) => { mockConfig = { ...mockConfig, ...updates }; return mockConfig; },
    });

    try {
        // 1. Legacy Markdown skill compatibility
        console.log('[1/18] Legacy Markdown skill compatibility...');
        fs.writeFileSync(path.join(skillsDir, 'legacy-nlp.md'), '# Legacy NLP\nConverts plain text into SQL queries.\n', 'utf8');
        service.invalidateCache();
        service.toggleSkill('legacy-nlp', true);
        const legacyLoaded = service.loadSkill('legacy-nlp');
        assert.strictEqual(legacyLoaded.format, 'legacy-md');
        assert(legacyLoaded.instructions.includes('Converts plain text into SQL'));

        // 2. YAML frontmatter parsing
        console.log('[2/18] YAML frontmatter parsing...');
        const fm = parseFrontmatter([
            '---',
            'name: code-review',
            'description: Reviews code for bugs and security issues.',
            'version: 1.2.0',
            'author: TsumuX',
            'allow_scripts: true',
            'tags:',
            '  - programming',
            '  - security',
            '---',
            '# Review Steps',
            '1. Inspect code',
        ].join('\n'));
        assert.strictEqual(fm.error, null);
        assert.strictEqual(fm.meta.name, 'code-review');
        assert.strictEqual(fm.meta.allow_scripts, true);
        assert.deepStrictEqual(fm.meta.tags, ['programming', 'security']);

        // 3. Invalid metadata rejection (malformed YAML, missing description, dir mismatch)
        console.log('[3/18] Invalid metadata rejection...');
        const badFm = parseFrontmatter('---\nname: broken\nno closing delimiter');
        assert(badFm.error, 'Unclosed frontmatter must fail');
        const mismatchCheck = validateSkillMetadata({
            meta: { name: 'other-name', description: 'Valid desc' },
            hasFrontmatter: true,
            parseError: null,
            dirName: 'actual-dir',
        });
        assert.strictEqual(mismatchCheck.valid, false);
        assert(mismatchCheck.errors.some(e => e.includes('does not match')));

        const badDir = path.join(skillsDir, 'broken-skill');
        fs.mkdirSync(badDir, { recursive: true });
        fs.writeFileSync(path.join(badDir, 'SKILL.md'), '---\nname: broken-skill\n---\nMissing description', 'utf8');
        service.invalidateCache();
        assert.throws(() => service.toggleSkill('broken-skill', true), /Cannot enable invalid skill/);
        fs.rmSync(badDir, { recursive: true, force: true });

        // 4. Duplicate skill names
        console.log('[4/18] Duplicate skill names detection...');
        const dupDir = path.join(skillsDir, 'legacy-nlp');
        fs.mkdirSync(dupDir, { recursive: true });
        fs.writeFileSync(path.join(dupDir, 'SKILL.md'), '---\nname: legacy-nlp\ndescription: Duplicate skill\n---\nBody', 'utf8');
        service.invalidateCache();
        const dupCheck = service.validateSkill('legacy-nlp');
        assert.strictEqual(dupCheck.valid, false, 'Duplicate skill name must be marked invalid');
        fs.rmSync(dupDir, { recursive: true, force: true });
        service.invalidateCache();

        // Create two valid directory skills for tests 5-18
        service.createSkill({
            name: 'code-review',
            description: 'Reviews source code for bugs and security vulnerabilities.',
            version: '1.0.0',
            author: 'TsumuX',
            tags: ['programming', 'security'],
            allowScripts: true,
            body: '# Code Review Workflow\n\nUNIQUE_FULL_INSTRUCTION_MARKER_CR',
        });
        fs.writeFileSync(
            path.join(skillsDir, 'code-review', 'references', 'security-checklist.md'),
            '# Security Checklist\n- Check SQL injection\n- Check XSS',
            'utf8'
        );
        fs.mkdirSync(path.join(skillsDir, 'code-review', 'scripts'), { recursive: true });
        fs.writeFileSync(
            path.join(skillsDir, 'code-review', 'scripts', 'analyze.js'),
            'console.log("ANALYZE_OK:" + process.env.HAN_SKILL_NAME + ":" + (process.argv[2] || ""));',
            'utf8'
        );

        service.createSkill({
            name: 'nodejs-dev',
            description: 'Node.js best practices and async architecture.',
            tags: ['nodejs'],
            body: '# Node.js Guidelines\n\nUNIQUE_FULL_INSTRUCTION_MARKER_NODE',
        });

        // 13. Disabled skill access check (before enabling code-review)
        console.log('[13/18] Disabled skill access blocked...');
        assert.throws(() => service.loadSkill('code-review'), /disabled/i);
        assert.throws(() => service.readSkillResource('code-review', 'references/security-checklist.md'), /disabled/i);

        // Enable both directory skills
        service.toggleSkill('code-review', true);
        service.toggleSkill('nodejs-dev', true);

        // 5. Skill discovery (Level 1 catalog is lightweight — no full instructions!)
        console.log('[5/18] Skill discovery (Level 1 lightweight catalog)...');
        const catalog = service.getSkillCatalogPrompt();
        assert(catalog.includes('code-review'), 'Catalog must include enabled skill name');
        assert(catalog.includes('Reviews source code'), 'Catalog must include description');
        assert(!catalog.includes('UNIQUE_FULL_INSTRUCTION_MARKER_CR'), 'Catalog MUST NOT inject full SKILL.md body');

        // 6, 7, 11. Skill activation, loading, metrics & multiple skill loading + dedup
        console.log('[6/18, 7/18, 11/18] Skill activation, metrics & multiple skill loading + dedup...');
        const sessionSet = new Set();
        const cr = service.loadSkill('code-review', { sessionLoadedSet: sessionSet });
        assert(cr.instructions.includes('UNIQUE_FULL_INSTRUCTION_MARKER_CR'));
        assert(cr.resources.references.includes('references/security-checklist.md'));

        const nodeSkill = service.loadSkill('nodejs-dev', { sessionLoadedSet: sessionSet });
        assert(nodeSkill.instructions.includes('UNIQUE_FULL_INSTRUCTION_MARKER_NODE'));

        // Re-loading same skill in same session returns alreadyLoaded without full dump
        const crAgain = service.loadSkill('code-review', { sessionLoadedSet: sessionSet });
        assert.strictEqual(crAgain.alreadyLoaded, true);
        assert.strictEqual(crAgain.instructions, undefined);

        const summary = service.getMetricsSummary();
        assert(summary.totalLoads >= 2);

        // 8. Resource loading (Level 3)
        console.log('[8/18] Resource loading (Level 3)...');
        const resList = service.listSkillResources('code-review');
        assert(resList.resources.references.includes('references/security-checklist.md'));
        const resContent = service.readSkillResource('code-review', 'references/security-checklist.md');
        assert(resContent.content.includes('Check SQL injection'));

        // 9. Path traversal protection
        console.log('[9/18] Path traversal protection...');
        assert.throws(() => service.readSkillResource('code-review', '../outside-secret.txt'), /traversal|escapes/i);
        assert.throws(() => service.readSkillResource('code-review', 'references/../../outside-secret.txt'), /traversal|escapes/i);
        assert.throws(() => service.readSkillResource('code-review', outsideSecret), /Absolute paths/i);

        // 10. Symbolic link handling
        console.log('[10/18] Symbolic link escape protection...');
        const symPath = path.join(skillsDir, 'code-review', 'references', 'evil-link.md');
        let symCreated = false;
        try {
            fs.symlinkSync(outsideSecret, symPath);
            symCreated = true;
        } catch {
            // Windows without Developer Mode may disallow file symlinks; test directory junction fallback
            try {
                fs.symlinkSync(tmpRoot, path.join(skillsDir, 'code-review', 'references', 'evil-dir'), 'junction');
                assert.throws(() => service.readSkillResource('code-review', 'references/evil-dir/outside-secret.txt'), /Symbolic link escapes|escapes/i);
            } catch { /* skip only if OS blocks both */ }
        }
        if (symCreated) {
            assert.throws(() => service.readSkillResource('code-review', 'references/evil-link.md'), /Symbolic link escapes|escapes/i);
            fs.unlinkSync(symPath);
        }

        // 12. Cache invalidation
        console.log('[12/18] Cache invalidation on update...');
        const rawCr = service.getRawSkillContent('code-review').content;
        service.updateSkillContent('code-review', rawCr.replace('UNIQUE_FULL_INSTRUCTION_MARKER_CR', 'UPDATED_CONTENT_V2'));
        const reloadedCr = service.loadSkill('code-review');
        assert(reloadedCr.instructions.includes('UPDATED_CONTENT_V2'));

        // 14. Imported skill validation (disabled by default + rejects invalid)
        console.log('[14/18] Imported skill validation (disabled by default)...');
        const validImportDir = path.join(importSrcRoot, 'audit-helper');
        fs.mkdirSync(validImportDir, { recursive: true });
        fs.writeFileSync(path.join(validImportDir, 'SKILL.md'), '---\nname: audit-helper\ndescription: Audits dependencies.\nversion: 1.0.0\n---\n# Audit', 'utf8');
        const impRes = service.importSkill(validImportDir);
        assert.strictEqual(impRes.imported, true);
        assert.strictEqual(impRes.enabled, false, 'Imported skills MUST remain disabled by default');
        assert.strictEqual(service.getSkill('audit-helper').enabled, false);

        const badImportDir = path.join(importSrcRoot, 'bad-import');
        fs.mkdirSync(badImportDir, { recursive: true });
        fs.writeFileSync(path.join(badImportDir, 'SKILL.md'), 'No frontmatter at all!', 'utf8');
        assert.throws(() => service.importSkill(badImportDir), /validation failed/i);

        // 15 & 16 & 17. Script permissions, Approval integration, and Tool Registry integration
        console.log('[15/18, 16/18, 17/18] Script permissions, Approval integration & Tool Registry...');
        const reg = new ToolRegistry();
        registerSkillTools(reg, service);
        for (const tName of ['list_skills', 'load_skill', 'list_skill_resources', 'read_skill_resource', 'run_skill_script']) {
            assert(reg.get(tName), `Missing skill tool: ${tName}`);
        }

        // Scripts disabled by default!
        await assert.rejects(() => service.runSkillScript('code-review', 'scripts/analyze.js'), /disabled by default/i);

        // In autonomous mode, run_skill_script must queue for human approval (riskLevel: dangerous)
        const aprRes = await reg.execute('run_skill_script', { name: 'code-review', scriptPath: 'scripts/analyze.js', args: ['hello'] }, { autonomous: true, source: 'test' });
        assert.strictEqual(aprRes.pendingApproval, true, 'run_skill_script must require approval');

        // When global opt-in + frontmatter opt-in + approved -> runs safely in constrained env
        mockConfig.skills = { allowScripts: true };
        const scriptOut = await reg.execute('run_skill_script', { name: 'code-review', scriptPath: 'scripts/analyze.js', args: ['arg1'] }, { autonomous: true, bypassApproval: true, source: 'test' });
        assert.strictEqual(scriptOut.ok, true);
        assert(scriptOut.output.stdout.includes('ANALYZE_OK:code-review:arg1'), `Unexpected stdout: ${scriptOut.output.stdout}`);

        // Skill without allow_scripts: true still blocked even when global allowScripts is true
        await assert.rejects(() => service.runSkillScript('nodejs-dev', 'scripts/x.js'), /does not declare "allow_scripts: true"/i);

        // 18. Compatibility across Gemini, Claude, and OpenAI tool calling
        console.log('[18/18] Multi-provider tool calling compatibility (Gemini, Claude, OpenAI)...');
        const schemas = reg.getToolSchemas();
        const sampleMsgs = [{ role: 'system', content: catalog }, { role: 'user', content: 'Review my code' }];
        assert.strictEqual(new ClaudeModel('k')._buildToolRequest(sampleMsgs, 'claude-sonnet-4-5', schemas).tools.length, 5);
        assert.strictEqual(new GeminiModel('k')._buildToolRequest(sampleMsgs, 'gemini-2.5-flash', schemas).config.tools[0].functionDeclarations.length, 5);
        assert.strictEqual(new OpenAiModel('k')._buildToolRequest(sampleMsgs, 'gpt-4o-mini', schemas).tools.length, 5);

        console.log('\nALL 18 AGENT SKILLS TESTS PASSED!');
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
}

run().catch(err => {
    console.error('AGENT SKILLS TEST FAILED:', err);
    process.exit(1);
});
