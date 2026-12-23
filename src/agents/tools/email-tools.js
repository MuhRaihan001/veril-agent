'use strict';

const { gmailClient } = require('../../autonomous/gmail-client');
const { runEmailTriage } = require('../../autonomous/email-triage');

function registerEmailTools(registry) {
    registry.register({
        name: 'email_list_recent',
        description: 'List recent emails from the connected Gmail account (read-only). Supports Gmail search queries like "is:unread", "from:boss@company.com", or "newer_than:2d".',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Gmail search query (default: "is:unread newer_than:2d")' },
                maxResults: { type: 'number', description: 'Maximum number of emails to return (default 10, max 30)' },
                accountId: { type: 'string', description: 'OAuth account ID (default: "default")' },
            },
        },
        handler: async ({ query = 'is:unread newer_than:2d', maxResults = 10, accountId = 'default' } = {}) => {
            const emails = await gmailClient.listMessages({ accountId, query, maxResults });
            return { count: emails.length, emails };
        },
    });

    registry.register({
        name: 'email_read',
        description: 'Read the full text content of a specific Gmail message by ID (read-only).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                messageId: { type: 'string', description: 'Gmail message ID from email_list_recent' },
                accountId: { type: 'string', description: 'OAuth account ID (default: "default")' },
            },
            required: ['messageId'],
        },
        handler: async ({ messageId, accountId = 'default' }) => {
            return gmailClient.getMessage({ accountId, messageId, format: 'full' });
        },
    });

    registry.register({
        name: 'email_triage_now',
        description: 'Scan Gmail messages, classify which ones are important vs noise, and send notifications to configured Telegram/Discord channels for important ones.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional Gmail search query override' },
                maxEmails: { type: 'number', description: 'Max emails to scan (default 15)' },
                accountId: { type: 'string', description: 'OAuth account ID (default: "default")' },
                forceAll: { type: 'boolean', description: 'Set true to re-evaluate even already-seen emails when the user explicitly asks to re-scan.' },
            },
        },
        handler: async ({ query, maxEmails, accountId, forceAll = false } = {}) => {
            const override = {};
            if (query) override.query = query;
            if (maxEmails) override.maxEmails = maxEmails;
            if (accountId) override.accountId = accountId;
            return runEmailTriage({ configOverride: override, forceAll: Boolean(forceAll) });
        },
    });

    registry.register({
        name: 'email_reply',
        description: 'Reply to an existing Gmail message in the same thread. First locate the email with email_list_recent (and read it with email_read if needed), craft a natural, polite reply body matching the user\'s intent, then call email_reply. Requires user confirmation before sending.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                messageId: { type: 'string', description: 'Gmail message ID to reply to (from email_list_recent)' },
                body: { type: 'string', description: 'Well-written reply body text' },
                subject: { type: 'string', description: 'Optional custom subject (defaults to Re: <original subject>)' },
                accountId: { type: 'string', description: 'OAuth account ID (default: "default")' },
            },
            required: ['messageId', 'body'],
        },
        handler: async ({ messageId, body, subject = '', accountId = 'default' }) => {
            return gmailClient.replyToMessage({ accountId, messageId, body, subject });
        },
    });

    registry.register({
        name: 'email_send',
        description: 'Send a new Gmail message to a recipient. Requires user confirmation before sending.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                to: { type: 'string', description: 'Recipient email address' },
                subject: { type: 'string', description: 'Email subject line' },
                body: { type: 'string', description: 'Email body text' },
                accountId: { type: 'string', description: 'OAuth account ID (default: "default")' },
            },
            required: ['to', 'subject', 'body'],
        },
        handler: async ({ to, subject, body, accountId = 'default' }) => {
            return gmailClient.sendEmail({ accountId, to, subject, body });
        },
    });
}

module.exports = { registerEmailTools };
