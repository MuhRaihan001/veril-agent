'use strict';

/**
 * Evidence-Based Project Health Engine for Veril Project Intelligence.
 * Evaluates 5 explicit categories using observable indicators:
 * - Code Health
 * - Dependency Health
 * - Test Health
 * - Documentation Health
 * - Project Maintenance
 *
 * Rules:
 * - Distinguishes verified `problem`s from `warning`s and `info`.
 * - Never fabricates opaque health scores without transparent evidence.
 * - Never claims a project is "secure" merely because no issues were detected.
 */
const fs = require('fs');
const path = require('path');

function evaluateProjectHealth(project, {
    todos = [],
    knownIssues = [],
    timelineEvents = [],
    testRunResult = null,
    buildResult = null,
} = {}) {
    const now = new Date().toISOString();
    const profile = project.profile || {};
    const rootDir = project.path;

    const categories = {
        codeHealth: { status: 'healthy', findings: [] },
        dependencyHealth: { status: 'healthy', findings: [] },
        testHealth: { status: 'unknown', findings: [] },
        documentationHealth: { status: 'healthy', findings: [] },
        maintenance: { status: 'healthy', findings: [] },
    };

    const addFinding = (catKey, { severity, message, evidence }) => {
        categories[catKey].findings.push({ severity, message, evidence });
        if (severity === 'problem') categories[catKey].status = 'problem';
        else if (severity === 'warning' && categories[catKey].status !== 'problem') categories[catKey].status = 'warning';
    };

    // 1. Code Health
    const openTodos = todos.filter(t => t.status === 'OPEN' || t.status === 'BLOCKED');
    const fixmes = openTodos.filter(t => t.tag === 'FIXME' || t.tag === 'HACK');
    if (fixmes.length > 0) {
        addFinding('codeHealth', {
            severity: 'warning',
            message: `${fixmes.length} open FIXME/HACK marker(s) detected in source files.`,
            evidence: fixmes.slice(0, 5).map(f => `${f.file}:${f.line}`).join(', '),
        });
    }
    if (knownIssues.length > 0) {
        addFinding('codeHealth', {
            severity: 'problem',
            message: `${knownIssues.length} unresolved known issue(s) recorded in project memory.`,
            evidence: knownIssues.slice(0, 3).map(k => k.content.slice(0, 80)).join(' | '),
        });
    }
    if (buildResult) {
        if (buildResult.ok === false) {
            addFinding('codeHealth', {
                severity: 'problem',
                message: 'Latest build execution failed.',
                evidence: buildResult.error || 'Non-zero exit code',
            });
        } else {
            addFinding('codeHealth', {
                severity: 'info',
                message: 'Latest recorded build succeeded.',
                evidence: buildResult.at || now,
            });
        }
    }

    // 2. Dependency Health
    if (profile.runtime === 'Node.js') {
        const hasLock = fs.existsSync(path.join(rootDir, 'package-lock.json')) ||
            fs.existsSync(path.join(rootDir, 'pnpm-lock.yaml')) ||
            fs.existsSync(path.join(rootDir, 'yarn.lock'));
        if (!hasLock && (profile.dependencyCount || 0) > 0) {
            addFinding('dependencyHealth', {
                severity: 'warning',
                message: 'No lockfile detected (package-lock.json / pnpm-lock.yaml / yarn.lock).',
                evidence: `${profile.dependencyCount} declared dependencies in package.json`,
            });
        }
        if ((profile.dependencyCount || 0) > 0 && !fs.existsSync(path.join(rootDir, 'node_modules'))) {
            addFinding('dependencyHealth', {
                severity: 'problem',
                message: 'Dependencies declared in package.json but node_modules is missing.',
                evidence: 'node_modules directory not found',
            });
        }
        addFinding('dependencyHealth', {
            severity: 'info',
            message: 'Automated vulnerability scanner not run; absence of warnings does not guarantee security.',
            evidence: `${profile.dependencyCount || 0} prod / ${profile.devDependencyCount || 0} dev dependencies`,
        });
    } else if (!profile.runtime) {
        addFinding('dependencyHealth', {
            severity: 'info',
            message: 'No package manifest detected for dependency health evaluation.',
            evidence: 'No package.json / pyproject.toml / go.mod / Cargo.toml',
        });
    }

    // 3. Test Health
    const hasTests = (profile.testFiles || []).length > 0 || Boolean(profile.scripts?.test);
    const latestTestEvent = testRunResult || timelineEvents.find(e => e.type === 'TEST_EXECUTED') || null;
    if (!hasTests) {
        categories.testHealth.status = 'warning';
        addFinding('testHealth', {
            severity: 'warning',
            message: 'No test files or test scripts were detected.',
            evidence: '0 test files indexed',
        });
    } else if (latestTestEvent) {
        const passed = latestTestEvent.ok !== undefined ? Boolean(latestTestEvent.ok) : Boolean(latestTestEvent.verified);
        categories.testHealth.status = passed ? 'healthy' : 'problem';
        addFinding('testHealth', {
            severity: passed ? 'info' : 'problem',
            message: passed ? 'Latest recorded test run passed.' : 'Latest recorded test run failed.',
            evidence: latestTestEvent.description || latestTestEvent.error || latestTestEvent.timestamp || now,
        });
    } else {
        categories.testHealth.status = 'warning';
        addFinding('testHealth', {
            severity: 'warning',
            message: `${(profile.testFiles || []).length} test file(s) found, but no recent test execution result is recorded.`,
            evidence: 'Run tests to establish verified test health',
        });
    }

    // 4. Documentation Health
    const hasReadme = (profile.documentationFiles || []).some(f => /^readme/i.test(path.basename(f)));
    if (!hasReadme) {
        addFinding('documentationHealth', {
            severity: 'warning',
            message: 'No README documentation file detected at project root.',
            evidence: `Docs indexed: ${(profile.documentationFiles || []).length}`,
        });
    } else {
        addFinding('documentationHealth', {
            severity: 'info',
            message: 'Project README documentation present.',
            evidence: (profile.documentationFiles || []).join(', '),
        });
    }

    // 5. Project Maintenance
    const hasGitignore = fs.existsSync(path.join(rootDir, '.gitignore'));
    if (project.git?.isRepo && !hasGitignore) {
        addFinding('maintenance', {
            severity: 'warning',
            message: 'Git repository has no .gitignore file.',
            evidence: '.gitignore missing',
        });
    }
    if ((profile.excludedSensitiveCount || 0) > 0) {
        addFinding('maintenance', {
            severity: 'info',
            message: `${profile.excludedSensitiveCount} sensitive local file(s) detected and safely excluded from indexing.`,
            evidence: 'Excluded by sensitive-file security policy',
        });
    }
    if (!timelineEvents.length) {
        addFinding('maintenance', {
            severity: 'info',
            message: 'No recorded development timeline events yet.',
            evidence: 'Run analysis or Git sync to populate timeline',
        });
    }

    const allFindings = Object.values(categories).flatMap(c => c.findings);
    const problemCount = allFindings.filter(f => f.severity === 'problem').length;
    const warningCount = allFindings.filter(f => f.severity === 'warning').length;

    return {
        analyzedAt: now,
        methodology: 'Evidence-based categorical inspection (no arbitrary numeric score; absence of findings is not a security guarantee).',
        summary: {
            problems: problemCount,
            warnings: warningCount,
            overallStatus: problemCount > 0 ? 'attention_needed' : (warningCount > 0 ? 'warnings_present' : 'nominal'),
        },
        categories,
    };
}

module.exports = { evaluateProjectHealth };
