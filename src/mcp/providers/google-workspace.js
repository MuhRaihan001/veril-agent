'use strict';

module.exports = {
    id: 'google-workspace',
    name: 'Google Workspace',
    category: 'Productivity & Docs',
    description: 'Connect Google Drive, Docs, Sheets, Gmail, and Calendar through an OAuth-backed MCP endpoint.',
    mcpUrl: '',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://developers.google.com/identity/protocols/oauth2',
    oauth: {
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        revokeUrl: 'https://oauth2.googleapis.com/revoke',
        usePkce: true,
        tokenAuthMethod: 'body',
        envClientId: 'GOOGLE_OAUTH_CLIENT_ID',
        envClientSecret: 'GOOGLE_OAUTH_CLIENT_SECRET',
        extraAuthParams: {
            access_type: 'offline',
            prompt: 'consent',
        },
        defaultScopes: [
            'openid',
            'email',
            'profile',
            'https://www.googleapis.com/auth/drive.readonly',
            'https://www.googleapis.com/auth/calendar.readonly',
        ],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        multipleAccounts: true,
        requiresCustomMcpUrl: true,
    },
    setupNotes: [
        'Create an OAuth 2.0 Client ID (Web application) in Google Cloud Console and add HAN\'s Redirect URI.',
        'Provide your Google Workspace MCP Server URL in the MCP URL field (or use a local STDIO Google Workspace MCP server).',
    ],
};
