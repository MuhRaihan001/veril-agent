'use strict';

module.exports = {
    id: 'slack',
    name: 'Slack',
    category: 'Communication',
    description: 'Read channels, search messages, and post updates via a Slack OAuth-backed MCP server.',
    mcpUrl: '',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://api.slack.com/authentication/oauth-v2',
    oauth: {
        authorizationUrl: 'https://slack.com/oauth/v2/authorize',
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        revokeUrl: 'https://slack.com/api/auth.revoke',
        usePkce: false,
        tokenAuthMethod: 'body',
        envClientId: 'SLACK_CLIENT_ID',
        envClientSecret: 'SLACK_CLIENT_SECRET',
        defaultScopes: ['channels:read', 'chat:write', 'users:read'],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        multipleAccounts: true,
        requiresCustomMcpUrl: true,
    },
    setupNotes: [
        'Create a Slack App at api.slack.com/apps, configure OAuth Redirect URL, and copy Client ID & Secret.',
        'Provide your Slack MCP Server endpoint URL (or use a STDIO Slack MCP server with a Bot Token).',
    ],
};
