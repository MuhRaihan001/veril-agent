'use strict';

/**
 * CLI Skill Manager — powered by the shared `src/skills/skill-service.js`.
 * Supports full Agent Skills lifecycle: create, import (dir/zip), edit, inspect,
 * validate, enable/disable, resources, usage statistics, and delete.
 */
const readline = require('readline');
const fs = require('fs');
const chalk = require('chalk');

const { showSelect } = require('../ui/select');
const { openEditor } = require('../ui/editor');
const { c, printScreenHeader, printKV, printOk, printErr, printInfo, printWarn, rule } = require('../ui/theme');
const { skillService } = require('../../skills/skill-service');

function makeRL() {
    return readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
}

function ask(rl, question, def = '') {
    return new Promise(res => {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        const suffix = def ? c.muted(` (${def})`) : '';
        rl.question('  ' + c.accent('› ') + c.text(question) + suffix + ' ', ans => {
            const v = ans.trim();
            res(v === '' ? def : v);
        });
    });
}

function pause(rl) {
    return new Promise(res => {
        process.stdout.write(c.muted('\n  Press Enter to continue…'));
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        rl.resume();
        rl.once('line', () => res());
    });
}

async function pickSkill(rl, title) {
    const skills = skillService.listSkills();
    if (!skills.length) { printInfo('No skills installed.'); return null; }
    const choice = await showSelect({
        rl,
        title,
        message: 'Select a skill:',
        choices: [
            ...skills.map(s => `${s.active ? '●' : '○'} ${s.name.padEnd(22)} ${s.valid ? '' : '[INVALID] '}${s.description.slice(0, 40)}`),
            '← Back',
        ],
    });
    if (!choice || choice.value === '← Back') return null;
    return skills[choice.index];
}

async function actionToggle(rl) {
    while (true) {
        const skills = skillService.listSkills();
        if (!skills.length) { printInfo('No skills installed.'); return; }
        const choice = await showSelect({
            rl,
            title: 'Enable / Disable Skills',
            message: 'Select a skill to toggle (validated before enabling):',
            choices: [
                ...skills.map(s => `[${s.active ? 'enabled ' : 'disabled'}] ${s.name}${s.valid ? '' : ' (INVALID)'}`),
                '← Done',
            ],
        });
        if (!choice || choice.value === '← Done') break;
        const target = skills[choice.index];
        try {
            const nowActive = skillService.toggleSkill(target.name);
            printOk(`"${target.name}" is now ${nowActive ? 'enabled' : 'disabled'}.`);
        } catch (err) {
            printErr(err.message);
        }
    }
}

async function actionCreate(rl) {
    printScreenHeader('Create Agent Skill', 'Creates skills/<name>/SKILL.md with YAML frontmatter');
    const name = await ask(rl, 'Skill name (e.g. code-review):');
    if (!name) { printErr('Name is required.'); return; }
    const description = await ask(rl, 'Short description:');
    if (!description) { printErr('Description is required.'); return; }
    const version = await ask(rl, 'Version:', '1.0.0');
    const author = await ask(rl, 'Author:', 'HAN User');
    const tags = await ask(rl, 'Tags (comma-separated):', '');

    try {
        const created = skillService.createSkill({ name, description, version, author, tags });
        const raw = skillService.getRawSkillContent(created.name);
        const editNow = await showSelect({
            rl,
            title: 'Edit Instructions',
            message: `Created skills/${created.name}/SKILL.md (disabled by default). Open inline editor now?`,
            choices: ['Yes, edit SKILL.md', 'No, keep template'],
        });
        if (editNow?.index === 0) {
            await openEditor(raw.filePath, { title: created.name, rl });
            skillService.invalidateCache(created.name);
        }
        printOk(`Skill "${created.name}" created. Enable it when ready.`);
    } catch (err) {
        printErr(err.message);
    }
    await pause(rl);
}

async function actionImport(rl) {
    printScreenHeader('Import Skill', 'Import from a local directory or .zip archive (disabled by default)');
    const src = await ask(rl, 'Path to skill folder or .zip file:');
    if (!src) return;
    try {
        const res = skillService.importSkill(src);
        printOk(`Imported "${res.skill.name}" from ${res.source}`);
        printKV('Description', c.text(res.skill.metadata.description));
        printKV('Version', c.secondary(res.skill.metadata.version));
        printKV('Author', c.secondary(res.skill.metadata.author || '—'));
        printKV('Status', c.warn('disabled (review before enabling)'));
    } catch (err) {
        printErr(err.message);
    }
    await pause(rl);
}

async function actionEdit(rl) {
    const target = await pickSkill(rl, 'Edit Skill');
    if (!target) return;
    const raw = skillService.getRawSkillContent(target.name);
    const backup = raw.filePath + '.bak';
    fs.writeFileSync(backup, raw.content, 'utf8');

    const saved = await openEditor(raw.filePath, { title: target.name, rl });
    if (!saved) {
        fs.copyFileSync(backup, raw.filePath);
        printInfo('Edit cancelled — file restored.');
    } else {
        skillService.invalidateCache(target.name);
        const v = skillService.validateSkill(target.name);
        if (v.valid) printOk(`Skill "${target.name}" saved & valid.`);
        else printWarn(`Saved, but validation reported errors: ${v.errors.join('; ')}`);
    }
    await pause(rl);
}

async function actionInspect(rl) {
    const target = await pickSkill(rl, 'Inspect Skill');
    if (!target) return;
    const v = skillService.validateSkill(target.name);
    const raw = skillService.getRawSkillContent(target.name);

    printScreenHeader(`Skill: ${target.name}`, `${target.format} · v${target.version}`);
    printKV('Status', target.active ? c.ok('enabled') : c.muted('disabled'));
    printKV('Validation', v.valid ? c.ok('valid') : c.err(`invalid (${v.errors.join('; ')})`));
    printKV('Description', c.text(target.description));
    printKV('Author', c.secondary(target.author || '—'));
    printKV('Tags', c.accent((target.tags || []).join(', ') || '—'));
    printKV('Usage', c.secondary(`${target.loadCount} loads · avg ${target.avgLoadMs}ms · last ${target.lastLoadedAt || 'never'}`));

    const allRes = [
        ...(target.resources.references || []),
        ...(target.resources.assets || []),
        ...(target.resources.scripts || []),
    ];
    printKV('Resources', allRes.length ? c.secondary(allRes.join(', ')) : c.muted('none'));
    console.log('\n  ' + rule(72));
    raw.content.split('\n').slice(0, 40).forEach((l, i) => {
        console.log('  ' + c.muted(String(i + 1).padStart(3)) + '  ' + c.secondary(l));
    });
    await pause(rl);
}

async function actionStats(rl) {
    const m = skillService.getMetricsSummary();
    printScreenHeader('Skill Usage Statistics', 'Observability & Progressive Disclosure metrics');
    printKV('Installed', c.text(String(m.totalInstalled)));
    printKV('Enabled', c.ok(String(m.enabledCount)));
    printKV('Total Loads', c.text(String(m.totalLoads)));
    printKV('Failed Loads', m.failedLoads ? c.err(String(m.failedLoads)) : c.muted('0'));
    printKV('Avg Load Time', c.secondary(`${m.avgLoadMs} ms`));
    if (m.mostUsed.length) {
        console.log('\n  ' + c.text.bold('Most Frequently Used:'));
        for (const item of m.mostUsed) {
            console.log(`    · ${c.accent(item.name.padEnd(22))} ${c.secondary(item.loadCount + ' loads')}`);
        }
    }
    await pause(rl);
}

async function actionDelete(rl) {
    const target = await pickSkill(rl, 'Delete Skill');
    if (!target) return;
    const confirm = await showSelect({
        rl,
        title: 'Confirm Delete',
        message: `Permanently delete skill "${target.name}"?`,
        choices: ['Yes, delete', 'Cancel'],
    });
    if (confirm?.index !== 0) return;
    skillService.deleteSkill(target.name);
    printOk(`Skill "${target.name}" deleted.`);
    await pause(rl);
}

async function skillManager() {
    const rl = makeRL();

    while (true) {
        const skills = skillService.listSkills();
        const activeCount = skills.filter(s => s.active).length;

        printScreenHeader('Agent Skills', `${activeCount}/${skills.length} enabled · Progressive Disclosure`);
        for (const s of skills) {
            const dot = s.active ? c.ok('●') : c.muted('○');
            const err = s.valid ? '' : c.err(' [invalid]');
            console.log(`  ${dot} ${c.text(s.name.padEnd(20))} ${c.muted(s.format.padEnd(11))} ${c.secondary(s.description.slice(0, 42))}${err}`);
        }
        console.log();

        const choice = await showSelect({
            rl,
            title: 'Skill Manager',
            message: 'Select an action:',
            choices: [
                `Enable / Disable skills (${activeCount}/${skills.length} active)`,
                'Create new skill (SKILL.md)',
                'Import skill (local folder or .zip)',
                'Inspect skill & resources',
                'Edit skill',
                'View usage statistics',
                'Delete skill',
                'Back to main menu',
            ],
        });

        if (!choice || choice.index === 7) {
            rl.close();
            delete require.cache[require.resolve('../index')];
            require('../menu');
            return;
        }

        switch (choice.index) {
            case 0: await actionToggle(rl); break;
            case 1: await actionCreate(rl); break;
            case 2: await actionImport(rl); break;
            case 3: await actionInspect(rl); break;
            case 4: await actionEdit(rl); break;
            case 5: await actionStats(rl); break;
            case 6: await actionDelete(rl); break;
        }
    }
}

module.exports = { skillManager };

if (require.main === module) {
    skillManager().catch(err => {
        console.error(chalk.red('Skill Manager error: ') + err.message);
        process.exit(1);
    });
}
