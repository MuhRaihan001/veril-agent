'use strict';

module.exports = {
    id: 'google-calendar',
    name: 'Google Calendar',
    category: 'Calendar & Scheduling',
    description: 'Read daily schedules, list/search events, check free/busy slots, and create, update, or delete Google Calendar events via OAuth 2.0.',
    mcpUrl: '',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://developers.google.com/calendar/api/quickstart/nodejs',
    oauth: {
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        revokeUrl: 'https://oauth2.googleapis.com/revoke',
        usePkce: true,
        tokenAuthMethod: 'body',
        envClientId: 'GOOGLE_OAUTH_CLIENT_ID',
        envClientSecret: 'GOOGLE_OAUTH_CLIENT_SECRET',
        sharedClientFallback: ['gmail', 'google-workspace'],
        extraAuthParams: {
            access_type: 'offline',
            prompt: 'consent',
        },
        defaultScopes: [
            'https://www.googleapis.com/auth/calendar',
            'email',
            'profile',
        ],
    },
    capabilities: {
        builtInCalendarClient: true,
        multipleAccounts: true,
    },
    setupNotes: [
        'Enable the Google Calendar API in Google Cloud Console (APIs & Services → Library → Google Calendar API).',
        'You can reuse the same Google OAuth 2.0 Client ID & Secret used for Gmail (Redirect URI: http://localhost:3000/api/oauth/callback).',
        'Save Client ID & Client Secret here, then click Connect via OAuth.',
        'Scope includes https://www.googleapis.com/auth/calendar for reading daily schedules and creating/updating/deleting events.',
    ],
};
