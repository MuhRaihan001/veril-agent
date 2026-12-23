'use strict';

module.exports = {
    id: 'linear',
    name: 'Linear',
    category: 'Project Management',
    description: 'Manage Linear issues, projects, cycles, and teams via Linear Remote MCP.',
    mcpUrl: 'https://mcp.linear.app/mcp',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://linear.app/docs/mcp',
    oauth: {
        authorizationUrl: 'https://linear.app/oauth/authorize',
        tokenUrl: 'https://api.linear.app/oauth/token',
        revokeUrl: 'https://api.linear.app/oauth/revoke',
        usePkce: true,
        tokenAuthMethod: 'body',
        envClientId: 'LINEAR_CLIENT_ID',
        envClientSecret: 'LINEAR_CLIENT_SECRET',
        defaultScopes: ['read', 'write'],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        multipleAccounts: true,
    },
    setupNotes: [
        'Create an OAuth Application in Linear Settings → API → Applications and register HAN\'s Redirect URI.',
        'Configure Client ID & Client Secret in HAN Integration Catalog or via CLI.',
    ],
};
