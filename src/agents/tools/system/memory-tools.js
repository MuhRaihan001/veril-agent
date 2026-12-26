'use strict';

const memory = require('../../../autonomous/memory');
const { notify } = require('../../../autonomous/notifier');
const { getActivitySnapshot } = require('../../../autonomous/awareness');

function registerMemoryAndAwarenessTools(registry) {
    registry.register({
        name: 'memory_save',
        description: 'Persist an important fact, decision, user preference, or task outcome to long-term memory across sessions.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                key: { type: 'string', description: 'Optional unique key for upsert (e.g. "daily_report_last_run")' },
                content: { type: 'string', description: 'Information to remember' },
                tags: { type: 'array', items: { type: 'string' }, description: 'Searchable tags' },
            },
            required: ['content'],
        },
        handler: ({ key, content, tags }, ctx) => memory.remember({ key, content, tags, source: ctx?.source || 'agent' }),
    });

    registry.register({
        name: 'memory_search',
        description: 'Search persistent long-term memory for past findings, preferences, or context.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Keywords to search for (leave empty for most recent memories)' },
                limit: { type: 'number', description: 'Max entries to return (default 8)' },
            },
        },
        handler: ({ query = '', limit = 8 } = {}) => ({
            results: memory.recall(query, limit),
        }),
    });

    registry.register({
        name: 'send_notification',
        description: 'Send a message, summary, or alert directly to the user via their already-configured Discord Webhook and/or Telegram Bot. No webhook URL or chat ID is required — just pass title and message.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Short notification title' },
                message: { type: 'string', description: 'Notification body text to send to Discord/Telegram' },
                level: { type: 'string', description: 'info | warning | error | success' },
            },
            required: ['title', 'message'],
        },
        handler: async ({ title, message, level = 'info' }, ctx) => notify({
            title,
            message,
            level,
            force: !ctx?.autonomous,
        }),
    });

    registry.register({
        name: 'get_recent_activity',
        description: 'Inspect HAN\'s own recent actions performed outside the chat session (autonomous tasks, triaged emails, pending approvals, sent notifications, and tool audit log).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                category: { type: 'string', description: 'all | tasks | emails | approvals | notifications | audit (default: all)' },
                sinceHours: { type: 'number', description: 'Lookback window in hours (default: 24)' },
                limit: { type: 'number', description: 'Max entries per category (default: 15)' },
            },
        },
        handler: ({ category = 'all', sinceHours = 24, limit = 15 } = {}) => {
            return getActivitySnapshot({ category, sinceHours, limit: Math.min(Number(limit) || 15, 50) });
        },
    });
}

module.exports = { registerMemoryAndAwarenessTools };
