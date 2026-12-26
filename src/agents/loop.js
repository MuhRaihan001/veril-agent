const { loadConfig, getPrimaryApiKey } = require('./utils/config');
const { getSkillCatalogContext, getAutoActiveSkillsContext } = require('./utils/load-skills');
const { callWithFailover, getCandidateProviders, instantiateProvider } = require('./utils/failover');
const { preprocessAttachments } = require('./utils/document-parser');
const memory = require('../autonomous/memory');
const notifier = require('../autonomous/notifier');
const usageTracker = require('../autonomous/usage-tracker');
const { isProtectedPath } = require('../autonomous/policy');
const { buildAwarenessContext } = require('../autonomous/awareness');
const { buildActiveWorkspaceContext } = require('./tools/project-tools');
const { projectIntelligence } = require('../projects');
const { defaultRegistry } = require('./tools/registry');

const MODEL_PATHS = {
    gemini: './models/Google',
    claude: './models/Anthropic',
    openai: './models/OpenAi',
};

function buildModelFromConfig(config = loadConfig()) {
    const modelname = config['current-models']?.toLowerCase();
    const currentProvider = config['current-provider']?.toLowerCase();
    if (!modelname) throw new Error('No model selected in config.json.');
    if (!MODEL_PATHS[currentProvider]) throw new Error(`Unknown provider "${currentProvider}".`);
    const apiKey = getPrimaryApiKey(currentProvider, config);
    const baseURL = currentProvider === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (!apiKey && !baseURL) throw new Error(`API key for "${currentProvider}" is not set.`);
    const Model = require(MODEL_PATHS[currentProvider]);
    return { model: new Model(apiKey, baseURL ? { baseURL } : {}), modelname, provider: currentProvider };
}

/**
 * Unified ReAct Agent Loop with native tool calling & MCP support.
 */
async function runAgentLoop({
    goal,
    attachments = [],
    history = [],
    source = 'interactive',
    autonomous = false,
    maxSteps,
    systemExtra = '',
    registry = defaultRegistry,
    onStep = null,
    onToolCall = null,
    onToolResult = null,
    onTextDelta = null,
    signal = null,
    confirm = null,
    approvalMode = false,
    autoApprove = false,
    preloadedSkillNames = [],
}) {
    const startedAt = Date.now();
    const config = loadConfig();
    const candidates = getCandidateProviders(config);
    if (!candidates.length) {
        buildModelFromConfig(config); // throws clear configuration error
    }
    let activeProvider = candidates[0];
    let activeModelName = instantiateProvider(activeProvider, config).modelname;
    const failovers = [];
    const defaultLimit = autonomous
        ? (config.autonomous?.maxSteps || 8)
        : (config.autonomous?.interactiveMaxSteps || 15);
    const limit = Number(maxSteps || defaultLimit);

    const skillCatalog = getSkillCatalogContext();
    const autoSkills = getAutoActiveSkillsContext();
    const activeProject = projectIntelligence.registry.identifyByPath(process.cwd());
    const memoryContext = memory.getMemoryContextString(8, {
        query: goal,
        projectId: activeProject ? activeProject.id : null,
    });
    const awarenessContext = buildAwarenessContext({ sinceHours: 24, maxChars: 1600 });
    const workspaceContext = buildActiveWorkspaceContext(process.cwd());
    const projectIntelContext = projectIntelligence.buildPromptContextForCwd(process.cwd());

    const systemParts = [
        'You are Veril, an autonomous AI agent capable of using local tools and connected MCP servers to accomplish goals reliably and safely. Be efficient with tool calls: use `find_files` and `grep_search` to locate code quickly, `read_file` (with `startLine`/`endLine` for large files) to inspect, and prefer `edit_file` over `write_file` when modifying existing files.',
        'CRITICAL GROUNDING RULE: Never claim you created, edited, deleted, or executed anything unless you actually called the corresponding tool (`write_file`, `edit_file`, `run_shell`, etc.) in this turn and received its tool result. Writing text alone does NOT touch disk. Note that `write_file` automatically creates missing parent folders, so call `write_file({ filePath, content })` directly to create files inside new directories.',
        autonomous
            ? 'You are currently running in AUTONOMOUS (headless) mode without a human at the keyboard. Use read-only tools freely to investigate; if a write action returns pendingApproval, do not loop or retry it — summarize what is waiting for approval and finish cleanly.'
            : approvalMode
                ? 'You are assisting the user interactively through a web UI. Use tools whenever they help. Write/dangerous actions may return pendingApproval: the user approves them in the web UI panel, so do not retry them; tell the user what you queued and why.'
                : 'You are assisting the user interactively. Use tools whenever they help verify or accomplish the task. The user may decline actions; if so, do not retry them.',
    ];

    const notifCfg = config.autonomous?.notifications || {};
    const activeChannels = [];
    if (notifCfg.discordWebhookUrl) activeChannels.push('Discord Webhook');
    if (notifCfg.telegram?.botToken && notifCfg.telegram?.chatId) activeChannels.push('Telegram Bot');
    if (notifCfg.webhookUrl) activeChannels.push('Generic Webhook');

    if (activeChannels.length) {
        systemParts.push(
            `Configured notification channels: ${activeChannels.join(', ')}. ` +
            'Whenever the user asks you to send a message, alert, or summary to Discord/Telegram, call the `send_notification` tool directly (no webhook URL is needed). ' +
            'To read, scan, reply to, or send Gmail messages, use `email_list_recent`, `email_read`, `email_triage_now`, `email_reply`, or `email_send`.'
        );
    }

    systemParts.push(
        `Current local date/time: ${new Date().toString()} (ISO: ${new Date().toISOString()}). ` +
        'Autonomous task scheduling: When the user asks to run a task at a specific future time (e.g. "nanti jam 20:00", "30 menit lagi"), on a recurring schedule, or in the background, call `schedule_autonomous_task` (with `runAt`, `delayMinutes`, or `cron`) or `enqueue_autonomous_task` directly. ' +
        'Google Calendar: When the user asks about their schedule on ANY date (today, tomorrow, specific date, week, or month), upcoming meetings, free/busy slots, or wants to add/update/delete a calendar event on any date, use `calendar_get_schedule`, `calendar_list_events`, `calendar_check_freebusy`, `calendar_create_event`, `calendar_update_event`, or `calendar_delete_event`.'
    );

    systemParts.push(
        'Web search capability: Only when the user asks or needs up-to-date/live information from the internet, use `web_search` (and `web_read_page` if full page content is needed) and cite the source URLs.'
    );

    if (workspaceContext) {
        systemParts.push(workspaceContext);
    }
    if (projectIntelContext) {
        systemParts.push(projectIntelContext);
    }
    if (autoSkills.prompt) {
        systemParts.push(autoSkills.prompt);
    }
    if (skillCatalog) {
        systemParts.push(skillCatalog);
    }
    if (memoryContext) {
        systemParts.push(`Recent persistent memory:\n${memoryContext}`);
    }
    if (awarenessContext) {
        systemParts.push(awarenessContext);
    }
    if (systemExtra) {
        systemParts.push(systemExtra);
    }

    const safeAttachments = await preprocessAttachments(Array.isArray(attachments) ? attachments.slice(0, 6) : []);
    const messages = [
        { role: 'system', content: systemParts.join('\n\n') },
        ...history,
        { role: 'user', content: goal, ...(safeAttachments.length ? { attachments: safeAttachments } : {}) },
    ];

    const toolSchemas = registry.getToolSchemas();
    const loadedSkills = new Set([
        ...(Array.isArray(preloadedSkillNames) ? preloadedSkillNames : []),
        ...(autoSkills.names || []),
    ]); // per-task dedup guard for load_skill
    const trace = [];
    const pendingApprovals = [];
    const turnUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 };
    let finalResponse = '';
    let aborted = false;
    let totalToolCallsExecuted = 0;
    let hallucinationRetried = false;

    const isAborted = () => Boolean(signal?.aborted);
    const raceWithAbort = (promise) => {
        if (!signal) return promise;
        if (signal.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            return Promise.reject(err);
        }
        return new Promise((resolve, reject) => {
            const onAbort = () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
            };
            signal.addEventListener('abort', onAbort, { once: true });
            promise.then(
                (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
                (e) => { signal.removeEventListener('abort', onAbort); reject(e); }
            );
        });
    };

    const recordTurnUsage = (provider, model, usage) => {
        if (!usage) return;
        const isLocal = provider === 'openai' && Boolean(String(config['openai-base-url'] || '').trim());
        const rec = usageTracker.recordUsage({
            provider,
            model,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            totalTokens: usage.totalTokens,
            isLocal,
        });
        turnUsage.inputTokens += rec.inputTokens;
        turnUsage.outputTokens += rec.outputTokens;
        turnUsage.totalTokens += rec.totalTokens;
        turnUsage.estimatedCostUsd = Number((turnUsage.estimatedCostUsd + rec.estimatedCostUsd).toFixed(6));
    };

    const isParallelSafeRead = (tc) => {
        const tool = registry.get(tc.name);
        if (!tool) return false;
        const targetPath = tc.args?.filePath || tc.args?.path;
        if (targetPath && isProtectedPath(targetPath)) return false;
        const risk = typeof tool.resolveRiskLevel === 'function'
            ? tool.resolveRiskLevel(tc.args)
            : (tool.riskLevel || 'write');
        return risk === 'read';
    };

    const GOAL_ACTION_RE = /\b(buat|buatkan|bikin|bikinkan|tulis|edit|ubah|simpan|create|write|make|generate|save)\b[\s\S]{0,80}\b(file|folder|html|web|website|halaman|script|kode|code|project|proyek|directory|direktori)\b/i;
    const CLAIMED_DONE_RE = /\b(berhasil dibuat|telah dibuat|sudah dibuat|berhasil disimpan|telah disimpan|sudah disimpan|successfully created|has been created|have created|file created|written to)\b/i;

    for (let step = 1; step <= limit; step++) {
        if (isAborted()) {
            aborted = true;
            break;
        }
        const budget = usageTracker.checkBudget({ config, autonomous });
        if (!budget.allowed) {
            finalResponse = `Budget guardrail triggered: ${budget.reason}`;
            trace.push({ step, text: finalResponse, toolCalls: [], budgetExceeded: true });
            if (onStep) onStep(trace[trace.length - 1]);
            break;
        }

        let stepStreamedText = '';
        let call;
        try {
            call = await raceWithAbort(callWithFailover(
                ({ model: m, modelname: mn }) => m.generateWithTools(messages, mn, toolSchemas, {
                    signal,
                    onTextDelta: typeof onTextDelta === 'function'
                        ? (delta) => {
                            stepStreamedText += delta;
                            onTextDelta({ delta, step });
                        }
                        : null,
                }),
                {
                    config,
                    preferredProvider: activeProvider,
                    onFailover: (ev) => failovers.push({ step, ...ev }),
                }
            ));
        } catch (err) {
            if (err?.name === 'AbortError' || isAborted()) {
                aborted = true;
                if (stepStreamedText) finalResponse = stepStreamedText;
                break;
            }
            throw err;
        }
        activeProvider = call.provider;
        activeModelName = call.modelname;
        const res = call.result;
        recordTurnUsage(activeProvider, activeModelName, res.usage);

        const stepRecord = {
            step,
            text: res.text || '',
            toolCalls: [],
        };

        if (!res.toolCalls || res.toolCalls.length === 0) {
            // Guardrail: catch LLM hallucinating file/folder creation without making any tool call
            if (
                !hallucinationRetried &&
                totalToolCallsExecuted === 0 &&
                step < limit &&
                GOAL_ACTION_RE.test(goal) &&
                CLAIMED_DONE_RE.test(res.text || '')
            ) {
                hallucinationRetried = true;
                messages.push({ role: 'assistant', content: res.text || '' });
                messages.push({
                    role: 'user',
                    content: 'SYSTEM CORRECTION: You claimed that the file/folder was created, but you made ZERO tool calls so NOTHING exists on disk yet. Call `write_file` right now with the full `filePath` and `content` to actually create it.',
                });
                continue;
            }
            finalResponse = res.text || '';
            trace.push(stepRecord);
            if (onStep) onStep(stepRecord);
            break;
        }

        totalToolCallsExecuted += res.toolCalls.length;

        messages.push({
            role: 'assistant',
            content: res.text || '',
            toolCalls: res.toolCalls,
            ...(Array.isArray(res.rawParts) && res.rawParts.length > 0 ? { rawParts: res.rawParts } : {}),
        });

        const execCtx = {
            autonomous: autonomous || approvalMode,
            autoApprove: Boolean(autoApprove),
            source,
            notifier,
            confirm,
            loadedSkills,
            goal,
        };

        // Group contiguous read-only tool calls to run in parallel; run write/dangerous tools sequentially
        const toolResults = new Array(res.toolCalls.length);
        let idx = 0;
        while (idx < res.toolCalls.length) {
            if (isAborted()) {
                aborted = true;
                break;
            }
            if (isParallelSafeRead(res.toolCalls[idx])) {
                const batchStart = idx;
                while (idx < res.toolCalls.length && isParallelSafeRead(res.toolCalls[idx])) {
                    idx++;
                }
                const batch = res.toolCalls.slice(batchStart, idx);
                const settled = await Promise.all(batch.map(async (tc) => {
                    if (onToolCall) onToolCall(tc);
                    const execResult = await registry.execute(tc.name, tc.args, execCtx);
                    if (onToolResult) onToolResult(tc, execResult);
                    return execResult;
                }));
                for (let j = 0; j < settled.length; j++) {
                    toolResults[batchStart + j] = settled[j];
                }
            } else {
                const tc = res.toolCalls[idx];
                if (onToolCall) onToolCall(tc);
                const execResult = await registry.execute(tc.name, tc.args, execCtx);
                if (onToolResult) onToolResult(tc, execResult);
                toolResults[idx] = execResult;
                idx++;
            }
        }

        if (aborted) break;

        for (let i = 0; i < res.toolCalls.length; i++) {
            const tc = res.toolCalls[i];
            const execResult = toolResults[i];

            if (execResult.pendingApproval && execResult.approvalId) {
                pendingApprovals.push({
                    approvalId: execResult.approvalId,
                    tool: tc.name,
                    args: tc.args,
                });
            }

            stepRecord.toolCalls.push({
                id: tc.id,
                name: tc.name,
                args: tc.args,
                ok: execResult.ok,
                pendingApproval: Boolean(execResult.pendingApproval),
                approvalId: execResult.approvalId || null,
                error: execResult.error || null,
            });

            messages.push({
                role: 'tool',
                toolCallId: tc.id,
                toolName: tc.name,
                content: JSON.stringify(execResult),
            });
        }

        trace.push(stepRecord);
        if (onStep) onStep(stepRecord);

        // In Web UI approvalMode, pause immediately once an action awaits approval
        // so the model does NOT prematurely generate a final answer before execution!
        if (approvalMode && pendingApprovals.length > 0) {
            const names = pendingApprovals.map(p => `\`${p.tool}\``).join(', ');
            finalResponse = `Menunggu persetujuan Anda untuk menjalankan ${names}. Klik **Approve & Run** untuk mengeksekusi dan melanjutkan pekerjaan.`;
            break;
        }

        if (step === limit) {
            // Give the model one final tool-free turn to synthesize everything gathered so far.
            messages.push({
                role: 'user',
                content: 'You have reached the tool-call limit for this turn. Using all the tool results already collected above, write a complete, helpful final response to the user now.',
            });
            const synthCall = await raceWithAbort(callWithFailover(
                ({ model: m, modelname: mn }) => m.generateWithTools(messages, mn, [], {
                    signal,
                    onTextDelta: typeof onTextDelta === 'function'
                        ? (delta) => onTextDelta({ delta, step: step + 1 })
                        : null,
                }),
                {
                    config,
                    preferredProvider: activeProvider,
                    onFailover: (ev) => failovers.push({ step: step + 1, ...ev }),
                }
            )).catch((err) => {
                if (err?.name === 'AbortError' || isAborted()) {
                    aborted = true;
                    return null;
                }
                throw err;
            });
            if (!synthCall) break;
            activeProvider = synthCall.provider;
            activeModelName = synthCall.modelname;
            const synth = synthCall.result;
            recordTurnUsage(activeProvider, activeModelName, synth.usage);
            finalResponse = synth.text || res.text || `[Reached maxSteps (${limit}) before final text response.]`;
            trace.push({ step: step + 1, text: finalResponse, toolCalls: [], synthesized: true });
        }
    }

    return {
        ok: true,
        aborted,
        provider: activeProvider,
        model: activeModelName,
        source,
        autonomous,
        response: finalResponse,
        steps: trace.length,
        failovers,
        trace,
        pendingApprovals,
        usage: turnUsage,
        durationMs: Date.now() - startedAt,
    };
}

module.exports = { runAgentLoop, buildModelFromConfig };
