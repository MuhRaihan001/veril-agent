'use strict';

module.exports = {
    id: 'gmail',
    name: 'Gmail',
    category: 'Email & Communication',
    description: 'Read, filter, reply to, and send Gmail messages via OAuth 2.0 (replies & sends require approval).',
    mcpUrl: '',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://developers.google.com/gmail/api/quickstart/nodejs',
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
            'https://www.googleapis.com/auth/gmail.readonly',
            'https://www.googleapis.com/auth/gmail.send',
            'email',
            'profile',
        ],
    },
    capabilities: {
        builtInEmailClient: true,
        multipleAccounts: true,
    },
    setupNotes: [
        'Enable the Gmail API in Google Cloud Console (APIs & Services → Library → Gmail API).',
        'Create an OAuth 2.0 Client ID (Web application) and add Redirect URI: http://localhost:3000/api/oauth/callback.',
        'Save Client ID & Client Secret here, then click Connect via OAuth.',
        'Scopes include gmail.readonly (for triage) and gmail.send (for replying/sending when you approve).',
    ],
};
