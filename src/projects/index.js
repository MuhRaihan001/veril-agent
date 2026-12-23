'use strict';

/**
 * Unified Project Intelligence Engine Facade for Veril.
 * Coordinates Registry, Structure Analyzer, Timeline, Project Memory,
 * TODO Intelligence, Project Health, Context Switching, and Briefings.
 */
const path = require('path');
const { ProjectRegistry, DEFAULT_PROJECTS_DIR } = require('./registry');
const { analyzeProjectStructure } = require('./analyzer');
const { ProjectTimeline, EVENT_TYPES } = require('./timeline');
const { ProjectMemoryStore, MEMORY_CATEGORIES } = require('./project-memory');
const { TodoIntelligence, TODO_STATUSES } = require('./todo-engine');
const { evaluateProjectHealth } = require('./health');
const { resolveProjectContext, generateProjectBriefing, formatBriefingForPrompt } = require('./briefing');

class ProjectIntelligenceEngine {
    constructor(baseDir = DEFAULT_PROJECTS_DIR) {
        this.baseDir = path.resolve(baseDir);
        this.registry = new ProjectRegistry(path.join(this.baseDir, 'registry.json'));
        this.timeline = new ProjectTimeline(path.join(this.baseDir, 'timeline.json'));
        this.memory = new ProjectMemoryStore(path.join(this.baseDir, 'memory.json'));
        this.todos = new TodoIntelligence(path.join(this.baseDir, 'todos.json'));
    }

    registerProject(workspacePath, opts = {}) {
        const res = this.registry.register(workspacePath, opts);
        if (res.created) {
            this.timeline.record({
                projectId: res.project.id,
                type: EVENT_TYPES.PROJECT_REGISTERED,
                description: `Registered project "${res.project.name}" at ${res.project.path}`,
                source: opts.manual ? 'user' : 'auto-discovery',
                verified: true,
            });
            this.timeline.syncGitHistory(res.project.id, res.project.path, 10);
        } else if (res.moved) {
            this.timeline.record({
                projectId: res.project.id,
                type: EVENT_TYPES.PROJECT_MOVED,
                description: `Project directory moved from ${res.previousPath} to ${res.project.path}`,
                source: 'registry',
                verified: true,
            });
        }
        return res;
    }

    analyzeProject(projectIdOrPath, { signal = null, exclude = [], testRunResult = null, buildResult = null } = {}) {
        let project = this.registry.get(projectIdOrPath);
        if (!project) {
            const reg = this.registerProject(projectIdOrPath);
            project = reg.project;
        }

        const { profile, fileHashes, files } = analyzeProjectStructure(project.path, {
            previousHashes: project.fileHashes || {},
            exclude,
            signal,
        });

        // Sync Git commits & detect branch changes
        const prevBranch = project.git?.branch;
        if (prevBranch && profile.git?.branch && prevBranch !== profile.git.branch) {
            this.timeline.record({
                projectId: project.id,
                type: EVENT_TYPES.BRANCH_CHANGED,
                description: `Branch changed from ${prevBranch} to ${profile.git.branch}`,
                source: 'analyzer',
                verified: true,
            });
        }
        this.timeline.syncGitHistory(project.id, project.path, 15);

        // Record structural changes (meaningful only, never noisy)
        const { addedFiles, modifiedFiles } = profile.changes;
        if (profile.changes.incremental && (addedFiles.length || modifiedFiles.length)) {
            const docChanges = [...addedFiles, ...modifiedFiles].filter(f => /\.md$/i.test(f));
            const depChanges = [...addedFiles, ...modifiedFiles].filter(f => /^(package\.json|requirements\.txt|pyproject\.toml|go\.mod|Cargo\.toml|composer\.json)$/i.test(path.basename(f)));
            if (depChanges.length) {
                this.timeline.record({
                    projectId: project.id,
                    type: EVENT_TYPES.DEPENDENCY_UPDATED,
                    description: `Dependency manifest updated: ${depChanges.join(', ')}`,
                    files: depChanges,
                    source: 'analyzer',
                });
            }
            if (docChanges.length) {
                this.timeline.record({
                    projectId: project.id,
                    type: EVENT_TYPES.DOCS_UPDATED,
                    description: `Documentation updated: ${docChanges.slice(0, 5).join(', ')}`,
                    files: docChanges,
                    source: 'analyzer',
                });
            }
            if (addedFiles.length) {
                this.timeline.record({
                    projectId: project.id,
                    type: EVENT_TYPES.FILE_CREATED,
                    description: `Observed ${addedFiles.length} new file(s): ${addedFiles.slice(0, 5).join(', ')}`,
                    files: addedFiles,
                    source: 'analyzer',
                });
            }
            if (modifiedFiles.length) {
                this.timeline.record({
                    projectId: project.id,
                    type: EVENT_TYPES.FILE_MODIFIED,
                    description: `Observed ${modifiedFiles.length} modified file(s): ${modifiedFiles.slice(0, 5).join(', ')}`,
                    files: modifiedFiles,
                    source: 'analyzer',
                });
            }
        }

        // Scan TODOs and flag outdated memories referencing deleted files
        const todoScan = this.todos.scanFiles(project.id, project.path, files);
        const existingFilesSet = new Set(files.map(f => f.rel));
        this.memory.flagOutdated(project.id, existingFilesSet);

        // Update registry with latest profile
        const updated = this.registry.update(project.id, {
            runtime: profile.runtime,
            languages: profile.languages,
            frameworks: profile.frameworks,
            packageManager: profile.packageManager,
            git: profile.git,
            profile,
            fileHashes,
            lastAnalyzedAt: profile.analyzedAt,
        });

        // Compute evidence-based health
        const health = evaluateProjectHealth(updated, {
            todos: this.todos.list(updated.id),
            knownIssues: this.memory.list(updated.id, { category: MEMORY_CATEGORIES.KNOWN_ISSUE }),
            timelineEvents: this.timeline.list({ projectId: updated.id, limit: 30 }),
            testRunResult,
            buildResult,
        });
        this.registry.update(updated.id, { health });

        this.timeline.record({
            projectId: updated.id,
            type: EVENT_TYPES.ANALYSIS_COMPLETED,
            description: `Analyzed ${profile.totalIndexedFiles} files (${todoScan.totalOpen} open TODOs, health: ${health.summary.overallStatus})`,
            source: 'analyzer',
            verified: true,
        });

        return { project: this.registry.get(updated.id), profile, todoScan, health };
    }

    getHealth(projectId, opts = {}) {
        const project = this.registry.get(projectId);
        if (!project) throw new Error(`Project not found: ${projectId}`);
        const health = evaluateProjectHealth(project, {
            todos: this.todos.list(projectId),
            knownIssues: this.memory.list(projectId, { category: MEMORY_CATEGORIES.KNOWN_ISSUE }),
            timelineEvents: this.timeline.list({ projectId, limit: 30 }),
            ...opts,
        });
        this.registry.update(projectId, { health });
        return health;
    }

    getBriefing(projectId, { tasks = [] } = {}) {
        const project = this.registry.get(projectId);
        if (!project) throw new Error(`Project not found: ${projectId}`);
        return generateProjectBriefing(project, {
            timelineEvents: this.timeline.list({ projectId, limit: 15 }),
            memories: this.memory.list(projectId, { limit: 40 }),
            todos: this.todos.list(projectId, { limit: 40 }),
            tasks,
            health: project.health || null,
        });
    }

    resolveContext({ cwd = null, query = '' } = {}) {
        return resolveProjectContext(this.registry, { cwd, query });
    }

    /**
     * Auto-detect or register the current working directory and build a concise
     * relevance-filtered Project Intelligence context block for Veril's prompt.
     */
    buildPromptContextForCwd(cwd = process.cwd(), tasks = []) {
        try {
            let project = this.registry.identifyByPath(cwd);
            if (!project) return '';
            const briefing = this.getBriefing(project.id, { tasks: tasks.filter(t => t.projectId === project.id) });
            return formatBriefingForPrompt(briefing);
        } catch {
            return '';
        }
    }

    /**
     * Integration hook called by TaskQueue when an autonomous task completes or fails.
     */
    recordTaskOutcome(task) {
        if (!task) return null;
        let project = task.projectId ? this.registry.get(task.projectId) : null;
        if (!project && task.workspacePath) {
            project = this.registry.identifyByPath(task.workspacePath);
        }
        if (!project) return null;

        this.registry.update(project.id, { taskId: task.id });
        const passed = task.state === 'COMPLETED' && task.verification?.verdict === 'PASS';

        this.timeline.record({
            projectId: project.id,
            type: passed ? EVENT_TYPES.TASK_COMPLETED : EVENT_TYPES.TASK_FAILED,
            description: `${passed ? 'Verified completion' : 'Task failed'}: ${String(task.goal || '').slice(0, 180)}`,
            source: 'autonomous-task',
            taskId: task.id,
            verified: passed,
        });

        if (passed) {
            this.memory.add({
                projectId: project.id,
                category: MEMORY_CATEGORIES.PROGRESS,
                topic: `task:${task.id}`,
                content: `Completed verified autonomous task: ${String(task.goal || '').slice(0, 220)}`,
                source: 'autonomous-task',
                confidence: 'confirmed',
            });
        } else if (task.lastError?.message) {
            this.memory.add({
                projectId: project.id,
                category: MEMORY_CATEGORIES.KNOWN_ISSUE,
                topic: `task-error:${task.id}`,
                content: `Autonomous task failed (${task.lastError.category || 'ERROR'}): ${task.lastError.message.slice(0, 220)}`,
                source: 'autonomous-task',
                confidence: 'confirmed',
            });
        }
        return project.id;
    }
}

const projectIntelligence = new ProjectIntelligenceEngine();

module.exports = {
    ProjectIntelligenceEngine,
    projectIntelligence,
    EVENT_TYPES,
    MEMORY_CATEGORIES,
    TODO_STATUSES,
};
