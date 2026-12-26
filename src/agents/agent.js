'use strict';

const { skillService } = require('./utils/load-skills');
const { callWithFailover, streamWithFailover } = require('./utils/failover');
const { preprocessAttachments } = require('./utils/document-parser');
const { buildModelFromConfig } = require('./models/model-factory');
const { buildChatContextMessages } = require('./context/context-builder');
const { sessionManager, USER_ID, INCOGNITO_USER_ID } = require('./session/session-manager');
const { runAgentLoop } = require('./loop');

async function buildModel() {
    return buildModelFromConfig();
}

async function isConfigured() {
    try {
        buildModelFromConfig();
        return true;
    } catch {
        return false;
    }
}

async function buildMessages(prompt, { incognito = false, attachments = [] } = {}) {
    const userId = sessionManager.getUserId(incognito);
    if (!incognito) sessionManager.syncActiveFromDisk();
    const history = sessionManager.historyManager.getForPrompt(userId);
    const safeAtt = await preprocessAttachments(Array.isArray(attachments) ? attachments.slice(0, 6) : []);
    return buildChatContextMessages({ history, prompt, attachments: safeAtt });
}

/** Non-streaming reply. */
async function getReply(prompt, { incognito = false } = {}) {
    const userId = sessionManager.getUserId(incognito);
    const messages = await buildMessages(prompt, { incognito });
    const { result: response } = await callWithFailover(
        ({ model, modelname }) => model.generateResponse(messages, modelname)
    );

    sessionManager.historyManager.add(userId, 'user', prompt);
    sessionManager.historyManager.add(userId, 'assistant', response);
    if (!incognito) sessionManager.autoSave();
    return response;
}

/** Streaming reply — yields text chunks as they arrive. */
async function* streamReply(prompt, { incognito = false, attachments = [], signal = null } = {}) {
    const userId = sessionManager.getUserId(incognito);
    const messages = await buildMessages(prompt, { incognito, attachments });

    let full = '';
    for await (const chunk of streamWithFailover(({ model, modelname }) => model.streamResponse(messages, modelname))) {
        if (signal?.aborted) break;
        full += chunk;
        yield chunk;
    }

    if (!signal?.aborted) {
        sessionManager.historyManager.add(userId, 'user', sessionManager.formatHistoryPrompt(prompt, attachments));
        sessionManager.historyManager.add(userId, 'assistant', full);
        if (!incognito) sessionManager.autoSave();
    }
}

/** Interactive reply with full native tool calling, MCP tools, attachments, streaming & `/skill-name <prompt>` support. */
async function getAgentReply(prompt, { incognito = false, attachments = [], onStep = null, onToolCall = null, onToolResult = null, onTextDelta = null, signal = null } = {}) {
    const userId = sessionManager.getUserId(incognito);
    if (!incognito) sessionManager.syncActiveFromDisk();
    const history = sessionManager.historyManager.getForPrompt(userId);
    const slashSkill = skillService.resolveSkillSlashCommand(prompt);
    sessionManager.setActiveSlashSkill(userId, slashSkill);

    const result = await runAgentLoop({
        goal: slashSkill ? slashSkill.userPrompt : prompt,
        attachments,
        history,
        source: incognito ? 'web-interactive-incognito' : 'web-interactive',
        autonomous: false,
        approvalMode: true,
        systemExtra: slashSkill ? slashSkill.systemExtra : '',
        preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
        onStep,
        onToolCall,
        onToolResult,
        onTextDelta,
        signal,
    });

    if (!result.aborted) {
        sessionManager.historyManager.add(userId, 'user', sessionManager.formatHistoryPrompt(prompt, attachments));
        if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
            sessionManager.historyManager.add(userId, 'assistant', result.response);
            sessionManager.setActiveSlashSkill(userId, null);
            sessionManager.maybeCompactHistory(userId, { incognito });
        }
    }
    const saved = (incognito || result.aborted) ? null : sessionManager.autoSave();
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
    const userId = sessionManager.getUserId(isIncognito);
    if (!isIncognito) sessionManager.syncActiveFromDisk();
    const history = sessionManager.historyManager.getForPrompt(userId);
    const activeSkill = sessionManager.getActiveSlashSkill(userId);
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
        sessionManager.historyManager.add(userId, 'assistant', result.response);
        sessionManager.setActiveSlashSkill(userId, null);
        if (!isIncognito) sessionManager.autoSave();
    }

    return {
        ...result,
        activatedSkill: activeSkill ? activeSkill.skillName : null,
    };
}

module.exports = {
    getReply,
    streamReply,
    getAgentReply,
    resumeAfterApproval,
    clearHistory: (opts) => sessionManager.clearHistory(opts),
    truncateHistory: (keepCount, opts) => sessionManager.truncateHistory(keepCount, opts),
    getStats: (opts) => sessionManager.getStats(opts),
    isConfigured,
    buildModel,
    listConversations: () => sessionManager.listConversations(),
    loadConversation: (id) => sessionManager.loadConversation(id),
    getActiveConversation: () => sessionManager.getActiveConversation(),
    renameConversation: (id, title) => sessionManager.renameConversation(id, title),
    deleteConversation: (id) => sessionManager.deleteConversation(id),
    historyManager: sessionManager.historyManager,
    conversationManager: sessionManager.conversationManager,
    sessionManager,
    USER_ID,
    INCOGNITO_USER_ID,
};
