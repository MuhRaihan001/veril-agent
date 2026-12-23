const HistoryManager = require('./utils/history');
const { getSkillsContext, skillService } = require('./utils/load-skills');
const { loadConfig } = require('./utils/config');
const { runAgentLoop } = require('./loop');
const { buildAwarenessContext } = require('../autonomous/awareness');
const Conversations = require('./utils/conversation');

const historyManager = new HistoryManager({ recentWindow: 20 });
const conversationManager = new Conversations();
const USER_ID = 'web';

let activeConvId = null;
let activeConvUpdatedAt = null;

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

    const apiKey = config[`${currentProvider}-api-key`];
    if (!apiKey) throw new Error(`API key untuk "${currentProvider}" belum diatur.`);

    const Model = require(MODEL_PATHS[currentProvider]);
    return { model: new Model(apiKey), modelname, currentProvider };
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

async function buildMessages(prompt) {
    _syncActiveFromDisk();
    const skillsContext = await getSkillsContext();
    const awarenessContext = buildAwarenessContext({ sinceHours: 24, maxChars: 1400 });
    const history = historyManager.getForPrompt(USER_ID);
    const messages = [];
    if (skillsContext) {
        messages.push({ role: 'system', content: `You have the following skills:\n\n${skillsContext}` });
    }
    if (awarenessContext) {
        messages.push({ role: 'system', content: awarenessContext });
    }
    messages.push(...history);
    messages.push({ role: 'user', content: prompt });
    return messages;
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
async function getReply(prompt) {
    const { model, modelname } = await buildModel();
    const messages = await buildMessages(prompt);
    const response = await model.generateResponse(messages, modelname);

    historyManager.add(USER_ID, 'user', prompt);
    historyManager.add(USER_ID, 'assistant', response);
    _autoSave();
    return response;
}

/** Streaming reply — yields text chunks as they arrive. */
async function* streamReply(prompt) {
    const { model, modelname } = await buildModel();
    const messages = await buildMessages(prompt);

    let full = '';
    for await (const chunk of model.streamResponse(messages, modelname)) {
        full += chunk;
        yield chunk;
    }

    historyManager.add(USER_ID, 'user', prompt);
    historyManager.add(USER_ID, 'assistant', full);
    _autoSave();
}

function clearHistory() {
    historyManager.clear(USER_ID);
    activeConvId = null;
    activeConvUpdatedAt = null;
}

function getStats() {
    return historyManager.stats(USER_ID);
}

/** Interactive reply with full native tool calling, MCP tools, and `/skill-name <prompt>` support. */
async function getAgentReply(prompt) {
    _syncActiveFromDisk();
    const history = historyManager.getForPrompt(USER_ID);
    const slashSkill = skillService.resolveSkillSlashCommand(prompt);

    const result = await runAgentLoop({
        goal: slashSkill ? slashSkill.userPrompt : prompt,
        history,
        source: 'web-interactive',
        autonomous: false,
        approvalMode: true, // write/dangerous tools go to the approval panel in the web UI
        systemExtra: slashSkill ? slashSkill.systemExtra : '',
        preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
    });

    // Only record full assistant turn when not paused on approval; if paused, keep user turn in history so resume has full context
    historyManager.add(USER_ID, 'user', prompt);
    if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
        historyManager.add(USER_ID, 'assistant', result.response);
    }
    const saved = _autoSave();
    return {
        ...result,
        activatedSkill: slashSkill ? slashSkill.skillName : null,
        conversationId: saved.id,
        conversationTitle: saved.title,
    };
}

/**
 * Resume the Web interactive agent loop right after the user approves a queued tool call.
 */
async function resumeAfterApproval(approvalRecord, execResult) {
    _syncActiveFromDisk();
    const history = historyManager.getForPrompt(USER_ID);
    const outputSummary = JSON.stringify(execResult).slice(0, 6000);
    const resumeGoal = [
        `The user APPROVED and executed your pending tool call \`${approvalRecord.toolName}\`.`,
        `Arguments: ${JSON.stringify(approvalRecord.args || {})}`,
        `Execution result: ${outputSummary}`,
        approvalRecord.goal ? `Original user request: "${approvalRecord.goal}"` : '',
        'Continue completing the original request from here. Do NOT repeat the tool call that already succeeded.',
    ].filter(Boolean).join('\n');

    const result = await runAgentLoop({
        goal: resumeGoal,
        history,
        source: 'web-interactive',
        autonomous: false,
        approvalMode: true,
    });

    if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
        historyManager.add(USER_ID, 'assistant', result.response);
        _autoSave();
    }

    return result;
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
};
