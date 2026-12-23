'use strict';

module.exports = {
    id: 'figma',
    name: 'Figma',
    category: 'Design & Creative',
    description: 'Read Figma files, components, design tokens, and Code Connect context via Figma Remote MCP.',
    mcpUrl: 'https://mcp.figma.com/mcp',
    transport: 'http',
    authType: 'oauth',
    docsUrl: 'https://developers.figma.com/docs/figma-mcp-server/',
    oauth: {
        authorizationUrl: 'https://www.figma.com/oauth',
        tokenUrl: 'https://api.figma.com/v1/oauth/token',
        refreshUrl: 'https://api.figma.com/v1/oauth/refresh',
        usePkce: true,
        tokenAuthMethod: 'basic',
        envClientId: 'FIGMA_CLIENT_ID',
        envClientSecret: 'FIGMA_CLIENT_SECRET',
        defaultScopes: ['file_content:read', 'file_metadata:read'],
    },
    capabilities: {
        dynamicToolDiscovery: true,
        multipleAccounts: true,
        clientAccessRestricted: true,
    },
    setupNotes: [
        'Create an OAuth app in Figma Developers and configure the Redirect URI.',
        'Note: Figma Remote MCP (https://mcp.figma.com/mcp) enforces client allowlists and access policies; verify actual connection and authentication after setup.',
        'If Figma restricts direct remote OAuth for custom clients on your plan, you can also connect a local Figma Desktop MCP server via HTTP/STDIO.',
    ],
};
