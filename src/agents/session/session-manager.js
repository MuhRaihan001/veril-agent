'use strict';

const HistoryManager = require('./history-manager');
const Conversations = require('./conversation-manager');
const { callWithFailover } = require('../utils/failover');

const USER_ID = 'web';
const INCOGNITO_USER_ID = 'web-incognito';

/**
 * Owns Web interactive session state: HistoryManager, Conversations persistence,
 * active conversation disk sync (shared with CLI), active slash skills, and LLM compaction.
 */
class WebSessionManager {
    constructor() {
        this.historyManager = new HistoryManager({ recentWindow: 20 });
        this.conversationManager = new Conversations();
        this.activeConvId = null;
        this.activeConvUpdatedAt = null;
        this.activeSlashSkillByUser = {};
    }

    getUserId(incognito = false) {
        return incognito ? INCOGNITO_USER_ID : USER_ID;
    }

    syncActiveFromDisk() {
        if (!this.activeConvId) return;
        const disk = this.conversationManager.loadConversation(this.activeConvId);
        if (!disk) return;
        if (!this.activeConvUpdatedAt || disk.updatedAt !== this.activeConvUpdatedAt) {
            this.conversationManager.restoreToHistory(this.activeConvId, this.historyManager, USER_ID);
            this.activeConvUpdatedAt = disk.updatedAt;
        }
    }

    autoSave() {
        const full = this.historyManager.getFull(USER_ID);
        const summary = this.historyManager.summaries[USER_ID] || '';
        if (!this.activeConvId) {
            this.activeConvId = this.conversationManager.createConversation();
        }
        const saved = this.conversationManager.saveConversation(this.activeConvId, full, summary);
        this.activeConvUpdatedAt = saved.updatedAt;
        return saved;
    }

    maybeCompactHistory(userId, { incognito = false } = {}) {
        this.historyManager.compactWithLLM(userId, async (compactionPrompt) => {
            const { result } = await callWithFailover(({ model, modelname }) =>
                model.generateResponse([
                    { role: 'system', content: 'You are a concise conversation summarizer. Return only the compressed summary.' },
                    { role: 'user', content: compactionPrompt },
                ], modelname)
            );
            return result;
        }).then((didCompact) => {
            if (didCompact && !incognito && this.activeConvId) {
                this.autoSave();
            }
        }).catch(() => {});
    }

    formatHistoryPrompt(prompt, attachments = []) {
        if (!Array.isArray(attachments) || !attachments.length) return prompt;
        const names = attachments.map(a => a?.name || a?.mimeType || 'file').join(', ');
        return `${prompt}\n[Attached: ${names}]`.trim();
    }

    setActiveSlashSkill(userId, skill) {
        if (skill) this.activeSlashSkillByUser[userId] = skill;
        else delete this.activeSlashSkillByUser[userId];
    }

    getActiveSlashSkill(userId) {
        return this.activeSlashSkillByUser[userId] || null;
    }

    clearHistory({ incognito = false } = {}) {
        if (incognito) {
            this.historyManager.clear(INCOGNITO_USER_ID);
            delete this.activeSlashSkillByUser[INCOGNITO_USER_ID];
            return;
        }
        this.historyManager.clear(USER_ID);
        delete this.activeSlashSkillByUser[USER_ID];
        this.activeConvId = null;
        this.activeConvUpdatedAt = null;
    }

    truncateHistory(keepCount = 0, { incognito = false } = {}) {
        const userId = this.getUserId(incognito);
        if (!incognito) this.syncActiveFromDisk();
        const count = this.historyManager.truncate(userId, keepCount);
        delete this.activeSlashSkillByUser[userId];
        if (!incognito && this.activeConvId) {
            this.autoSave();
        }
        return { ok: true, count, incognito: Boolean(incognito) };
    }

    getStats({ incognito = false } = {}) {
        return this.historyManager.stats(this.getUserId(incognito));
    }

    listConversations() {
        return {
            activeId: this.activeConvId,
            conversations: this.conversationManager.listConversations(),
        };
    }

    loadConversation(id) {
        const data = this.conversationManager.restoreToHistory(id, this.historyManager, USER_ID);
        if (!data) return null;
        this.activeConvId = data.id;
        this.activeConvUpdatedAt = data.updatedAt;
        return data;
    }

    getActiveConversation() {
        if (!this.activeConvId) return null;
        this.syncActiveFromDisk();
        return this.conversationManager.loadConversation(this.activeConvId);
    }

    renameConversation(id, title) {
        const ok = this.conversationManager.renameConversation(id, title);
        if (ok && id === this.activeConvId) {
            const d = this.conversationManager.loadConversation(id);
            this.activeConvUpdatedAt = d?.updatedAt || this.activeConvUpdatedAt;
        }
        return ok;
    }

    deleteConversation(id) {
        const ok = this.conversationManager.deleteConversation(id);
        if (ok && id === this.activeConvId) {
            this.clearHistory();
        }
        return ok;
    }
}

const sessionManager = new WebSessionManager();

module.exports = {
    WebSessionManager,
    sessionManager,
    USER_ID,
    INCOGNITO_USER_ID,
};
