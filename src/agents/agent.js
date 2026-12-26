const HistoryManager = require('./utils/history');
const { getSkillsContext, skillService } = require('./utils/load-skills');
const { loadConfig, getPrimaryApiKey } = require('./utils/config');
const { callWithFailover, streamWithFailover } = require('./utils/failover');
const { preprocessAttachments } = require('./utils/document-parser');
const { runAgentLoop } = require('./loop');
const { buildAwarenessContext } = require('../autonomous/awareness');
const Conversations = require('./utils/conversation');

const historyManager = new HistoryManager({ recentWindow: 20 });
const conversationManager = new Conversations();
const USER_ID = 'web';
const INCOGNITO_USER_ID = 'web-incognito';

let activeConvId = null;
let activeConvUpdatedAt = null;
const activeSlashSkillByUser = {};

const MODEL_PATHS = {
    gemini: './models/Google',
    claude: './models/Anthropic',
    openai: './models/OpenAi',
};

async function buildModel() {
    const config = loadConfig();
    const modelname = config['current-models']?.toLowerCase();
    const currentProvider = config['current-provider']?.toLowerCase();

    if (!modelname) throw new Error('Belum ada model yang dipilih. Atur dulu lewat /api/config.');
    if (!MODEL_PATHS[currentProvider]) throw new Error(`Provider "${currentProvider}" tidak dikenal.`);

    const apiKey = getPrimaryApiKey(currentProvider, config);
    const baseURL = currentProvider === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (!apiKey && !baseURL) throw new Error(`API key untuk "${currentProvider}" belum diatur.`);

    const Model = require(MODEL_PATHS[currentProvider]);
    return { model: new Model(apiKey, baseURL ? { baseURL } : {}), modelname, currentProvider };
}

/** Sync active conversation from disk if CLI modified it externally. */
function _syncActiveFromDisk() {
    if (!activeConvId) return;
    const disk = conversationManager.loadConversation(activeConvId);
    if (!disk) return;
    if (!activeConvUpdatedAt || disk.updatedAt !== activeConvUpdatedAt) {
        conversationManager.restoreToHistory(activeConvId, historyManager, USER_ID);
        activeConvUpdatedAt = disk.updatedAt;
    }
}

function _maybeCompactHistory(userId, { incognito = false } = {}) {
    historyManager.compactWithLLM(userId, async (compactionPrompt) => {
        const { result } = await callWithFailover(({ model, modelname }) =>
            model.generateResponse([
                { role: 'system', content: 'You are a concise conversation summarizer. Return only the compressed summary.' },
                { role: 'user', content: compactionPrompt },
            ], modelname)
        );
        return result;
    }).then((didCompact) => {
        if (didCompact && !incognito && activeConvId) {
            _autoSave();
        }
    }).catch(() => {});
}

function _autoSave() {
    const full = historyManager.getFull(USER_ID);
    const summary = historyManager.summaries[USER_ID] || '';
    if (!activeConvId) {
        activeConvId = conversationManager.createConversation();
    }
    const saved = conversationManager.saveConversation(activeConvId, full, summary);
    activeConvUpdatedAt = saved.updatedAt;
    return saved;
}

async function buildMessages(prompt, { incognito = false, attachments = [] } = {}) {
    const userId = incognito ? INCOGNITO_USER_ID : USER_ID;
    if (!incognito) _syncActiveFromDisk();
    const skillsContext = await getSkillsContext();
    const awarenessContext = buildAwarenessContext({ sinceHours: 24, maxChars: 1400 });
    const history = historyManager.getForPrompt(userId);
    const messages = [];
    if (skillsContext) {
        messages.push({ role: 'system', content: `You have the following skills:\n\n${skillsContext}` });
    }
    if (awarenessContext) {
        messages.push({ role: 'system', content: awarenessContext });
    }
    messages.push(...history);
    const safeAtt = await preprocessAttachments(Array.isArray(attachments) ? attachments.slice(0, 6) : []);
    messages.push({ role: 'user', content: prompt, ...(safeAtt.length ? { attachments: safeAtt } : {}) });
    return messages;
}

function formatHistoryPrompt(prompt, attachments = []) {
    if (!Array.isArray(attachments) || !attachments.length) return prompt;
    const names = attachments.map(a => a?.name || a?.mimeType || 'file').join(', ');
    return `${prompt}\n[Attached: ${names}]`.trim();
}

async function isConfigured() {
    try {
        await buildModel();
        return true;
    } catch {
        return false;
    }
}

/** Non-streaming reply. */
async function getReply(prompt, { incognito = false } = {}) {
    const userId = incognito ? INCOGNITO_USER_ID : USER_ID;
    const messages = await buildMessages(prompt, { incognito });
    const { result: response } = await callWithFailover(
        ({ model, modelname }) => model.generateResponse(messages, modelname)
    );

    historyManager.add(userId, 'user', prompt);
    historyManager.add(userId, 'assistant', response);
    if (!incognito) _autoSave();
    return response;
}

/** Streaming reply — yields text chunks as they arrive. */
async function* streamReply(prompt, { incognito = false, attachments = [], signal = null } = {}) {
    const userId = incognito ? INCOGNITO_USER_ID : USER_ID;
    const messages = await buildMessages(prompt, { incognito, attachments });

    let full = '';
    for await (const chunk of streamWithFailover(({ model, modelname }) => model.streamResponse(messages, modelname))) {
        if (signal?.aborted) break;
        full += chunk;
        yield chunk;
    }

    if (!signal?.aborted) {
        historyManager.add(userId, 'user', formatHistoryPrompt(prompt, attachments));
        historyManager.add(userId, 'assistant', full);
        if (!incognito) _autoSave();
    }
}

function clearHistory({ incognito = false } = {}) {
    if (incognito) {
        historyManager.clear(INCOGNITO_USER_ID);
        delete activeSlashSkillByUser[INCOGNITO_USER_ID];
        return;
    }
    historyManager.clear(USER_ID);
    delete activeSlashSkillByUser[USER_ID];
    activeConvId = null;
    activeConvUpdatedAt = null;
}

function truncateHistory(keepCount = 0, { incognito = false } = {}) {
    const userId = incognito ? INCOGNITO_USER_ID : USER_ID;
    if (!incognito) _syncActiveFromDisk();
    const count = historyManager.truncate(userId, keepCount);
    delete activeSlashSkillByUser[userId];
    if (!incognito && activeConvId) {
        _autoSave();
    }
    return { ok: true, count, incognito: Boolean(incognito) };
}

function getStats({ incognito = false } = {}) {
    return historyManager.stats(incognito ? INCOGNITO_USER_ID : USER_ID);
}

/** Interactive reply with full native tool calling, MCP tools, attachments, streaming & `/skill-name <prompt>` support. */
async function getAgentReply(prompt, { incognito = false, attachments = [], onStep = null, onToolCall = null, onToolResult = null, onTextDelta = null, signal = null } = {}) {
    const userId = incognito ? INCOGNITO_USER_ID : USER_ID;
    if (!incognito) _syncActiveFromDisk();
    const history = historyManager.getForPrompt(userId);
    const slashSkill = skillService.resolveSkillSlashCommand(prompt);

    if (slashSkill) {
        activeSlashSkillByUser[userId] = slashSkill;
    } else {
        delete activeSlashSkillByUser[userId];
    }

    const result = await runAgentLoop({
        goal: slashSkill ? slashSkill.userPrompt : prompt,
        attachments,
        history,
        source: incognito ? 'web-interactive-incognito' : 'web-interactive',
        autonomous: false,
        approvalMode: true, // write/dangerous tools go to the approval panel in the web UI
        systemExtra: slashSkill ? slashSkill.systemExtra : '',
        preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
        onStep,
        onToolCall,
        onToolResult,
        onTextDelta,
        signal,
    });

    if (!result.aborted) {
        // Only record full assistant turn when not paused on approval; if paused, keep user turn in history so resume has full context
        historyManager.add(userId, 'user', formatHistoryPrompt(prompt, attachments));
        if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
            historyManager.add(userId, 'assistant', result.response);
            delete activeSlashSkillByUser[userId];
            _maybeCompactHistory(userId, { incognito });
        }
    }
    const saved = (incognito || result.aborted) ? null : _autoSave();
    return {
        ...result,
        activatedSkill: slashSkill ? slashSkill.skillName : null,
        conversationId: saved ? saved.id : null,
        conversationTitle: saved ? saved.title : null,
        incognito: Boolean(incognito),
    };
}

/**
 * Resume the Web interactive agent loop right after the user approves a queued tool call.
 */
async function resumeAfterApproval(approvalRecord, execResult, { incognito = false } = {}) {
    const isIncognito = Boolean(incognito || approvalRecord?.source === 'web-interactive-incognito');
    const userId = isIncognito ? INCOGNITO_USER_ID : USER_ID;
    if (!isIncognito) _syncActiveFromDisk();
    const history = historyManager.getForPrompt(userId);
    const activeSkill = activeSlashSkillByUser[userId] || null;
    const outputSummary = JSON.stringify(execResult).slice(0, 6000);
    const resumeGoal = [
        `The user APPROVED and executed your pending tool call \`${approvalRecord.toolName}\`.`,
        `Arguments: ${JSON.stringify(approvalRecord.args || {})}`,
        `Execution result: ${outputSummary}`,
        approvalRecord.goal ? `Original user request: "${approvalRecord.goal}"` : '',
        activeSkill ? `IMPORTANT: Skill "/${activeSkill.skillName}" is STILL ACTIVE for this task — strictly follow ALL rules and constraints of "/${activeSkill.skillName}" when generating any code or output.` : '',
        'Continue completing the original request from here. Do NOT repeat the tool call that already succeeded.',
    ].filter(Boolean).join('\n');

    const result = await runAgentLoop({
        goal: resumeGoal,
        history,
        source: isIncognito ? 'web-interactive-incognito' : 'web-interactive',
        autonomous: false,
        approvalMode: true,
        systemExtra: activeSkill ? activeSkill.systemExtra : '',
        preloadedSkillNames: activeSkill ? [activeSkill.skillName] : [],
    });

    if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
        historyManager.add(userId, 'assistant', result.response);
        delete activeSlashSkillByUser[userId];
        if (!isIncognito) _autoSave();
    }

    return {
        ...result,
        activatedSkill: activeSkill ? activeSkill.skillName : null,
    };
}

// ── Shared CLI + Web Conversation History API ───────────────────────────────

function listConversations() {
    return {
        activeId: activeConvId,
        conversations: conversationManager.listConversations(),
    };
}

function loadConversation(id) {
    const data = conversationManager.restoreToHistory(id, historyManager, USER_ID);
    if (!data) return null;
    activeConvId = data.id;
    activeConvUpdatedAt = data.updatedAt;
    return data;
}

function getActiveConversation() {
    if (!activeConvId) return null;
    _syncActiveFromDisk();
    return conversationManager.loadConversation(activeConvId);
}

function renameConversation(id, title) {
    const ok = conversationManager.renameConversation(id, title);
    if (ok && id === activeConvId) {
        const d = conversationManager.loadConversation(id);
        activeConvUpdatedAt = d?.updatedAt || activeConvUpdatedAt;
    }
    return ok;
}

function deleteConversation(id) {
    const ok = conversationManager.deleteConversation(id);
    if (ok && id === activeConvId) {
        clearHistory();
    }
    return ok;
}

module.exports = {
    getReply,
    streamReply,
    getAgentReply,
    resumeAfterApproval,
    clearHistory,
    truncateHistory,
    getStats,
    isConfigured,
    buildModel,
    listConversations,
    loadConversation,
    getActiveConversation,
    renameConversation,
    deleteConversation,
    historyManager,
    conversationManager,
    USER_ID,
    INCOGNITO_USER_ID,
};
