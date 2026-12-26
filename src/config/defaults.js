'use strict';

const VALID_PROVIDERS = ['gemini', 'claude', 'openai'];

const DEFAULT_PROVIDER_MODELS = {
    gemini: 'gemini-2.5-flash',
    claude: 'claude-sonnet-4-5',
    openai: 'gpt-4o',
};

const DEFAULT_CONFIG = {
    'current-provider': '',
    'current-models': '',
    'claude-api-key': [],
    'gemini-api-key': [],
    'openai-api-key': [],
    'openai-base-url': '',
    'stream-response': true,
    'active-skills': [],
    'mcp-servers': {},
    'autonomous': {
        enabled: true,
        maxSteps: 8,
        budget: {
            dailyMaxTokens: 0,
            dailyMaxCostUsd: 0,
            enforceInAutonomous: true,
            enforceInInteractive: false,
        },
        policy: {
            autoApproveWrites: false,
            autoApproveTools: [],
            blockedTools: [],
            enforceWorkspaceBoundary: true,
        },
        heartbeat: {
            enabled: false,
            cron: '*/15 * * * *',
            maxSteps: 6,
        },
        schedules: [],
        watchers: [],
        webhooks: {},
        notifications: {
            telegram: { botToken: '', chatId: '' },
            discordWebhookUrl: '',
            webhookUrl: '',
        },
    },
};

module.exports = {
    VALID_PROVIDERS,
    DEFAULT_PROVIDER_MODELS,
    DEFAULT_CONFIG,
};
