'use strict';

module.exports = {
    id: 'canva',
    name: 'Canva',
    category: 'Design & Creative',
    description: 'Create, inspect, export, and manage Canva designs via Canva Connect MCP.',
    mcpUrl: 'https://api.canva.com/connect/v1/mcp',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://www.canva.dev/docs/apps/mcp/',
    oauth: {
        authorizationUrl: 'https://www.canva.com/api/oauth/authorize',
        tokenUrl: 'https://api.canva.com/rest/v1/oauth/token',
        revokeUrl: 'https://api.canva.com/rest/v1/oauth/revoke',
        defaultRedirectUri: 'http://127.0.0.1:3000/api/oauth/callback',
        usePkce: true,
        tokenAuthMethod: 'basic',
        envClientId: 'CANVA_CLIENT_ID',
        envClientSecret: 'CANVA_CLIENT_SECRET',
        defaultScopes: [
            'design:meta:read',
            'design:content:read',
            'design:content:write',
            'asset:read',
            'asset:write',
            'folder:read',
            'profile:read',
        ],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        asyncOperations: true,
        multipleAccounts: true,
    },
    setupNotes: [
        'Create an integration in the Canva Developer Portal and copy Client ID & Client Secret.',
        'Register HAN\'s Redirect URI (e.g. http://localhost:3000/api/oauth/callback) in Canva OAuth settings.',
        'Enable the required scopes in Canva Portal so they match the scopes requested by HAN.',
        'Some Canva operations (such as exports or imports) run asynchronously and may require polling job status tools.',
    ],
};
