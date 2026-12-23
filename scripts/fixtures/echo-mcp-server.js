'use strict';

/**
 * Minimal real MCP stdio server used for end-to-end testing of HAN's MCP client,
 * CLI commands, and Web UI API endpoints.
 */
async function main() {
    const [{ McpServer }, { StdioServerTransport }, { z }] = await Promise.all([
        import('@modelcontextprotocol/sdk/server/mcp.js'),
        import('@modelcontextprotocol/sdk/server/stdio.js'),
        import('zod'),
    ]);

    const server = new McpServer({
        name: 'han-echo-test-mcp',
        version: '1.0.0',
    });

    server.registerTool(
        'get_greeting',
        {
            description: 'Return a friendly greeting (read-only test tool).',
            inputSchema: { name: z.string().optional() },
        },
        async ({ name }) => ({
            content: [{ type: 'text', text: `Hello, ${name || 'HAN'}! (env=${process.env.TEST_SECRET ? 'set' : 'unset'})` }],
        })
    );

    server.registerTool(
        'write_note',
        {
            description: 'Echo a note payload (write test tool).',
            inputSchema: { note: z.string() },
        },
        async ({ note }) => ({
            content: [{ type: 'text', text: `Saved note: ${note}` }],
        })
    );

    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
