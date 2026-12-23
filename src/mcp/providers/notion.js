'use strict';

module.exports = {
    id: 'notion',
    name: 'Notion',
    category: 'Productivity & Docs',
    description: 'Search, read, create, and update Notion pages and databases via Notion MCP.',
    mcpUrl: 'https://mcp.notion.com/mcp',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://developers.notion.com/docs/mcp',
    oauth: {
        authorizationUrl: 'https://api.notion.com/v1/oauth/authorize',
        tokenUrl: 'https://api.notion.com/v1/oauth/token',
        usePkce: true,
        tokenAuthMethod: 'basic',
        envClientId: 'NOTION_CLIENT_ID',
        envClientSecret: 'NOTION_CLIENT_SECRET',
        extraAuthParams: { owner: 'user' },
        defaultScopes: [],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        multipleAccounts: true,
    },
    setupNotes: [
        'Create a Public OAuth integration in Notion Developers and add HAN\'s Redirect URI.',
        'Share the target pages/databases with your Notion integration during authorization.',
    ],
};
