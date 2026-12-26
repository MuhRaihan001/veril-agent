'use strict';

const READ_HINT = /^(get|list|read|search|find|fetch|describe|show|check|query|inspect|view|status)/i;

function inferRiskLevel(toolName, serverConfig) {
    if (serverConfig?.defaultRiskLevel) return serverConfig.defaultRiskLevel;
    return READ_HINT.test(toolName) ? 'read' : 'write';
}

function sanitizeToolName(serverName, toolName) {
    const clean = `${serverName}__${toolName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `mcp__${clean}`.slice(0, 64);
}

/**
 * Registers discovered remote MCP tools into the local ToolRegistry.
 */
function registerMcpTools({ registry, client, serverName, serverConfig, remoteTools = [] }) {
    const registeredNames = [];
    const toolDetails = [];

    for (const rt of remoteTools) {
        const localName = sanitizeToolName(serverName, rt.name);
        const riskLevel = inferRiskLevel(rt.name, serverConfig);
        registeredNames.push(localName);
        toolDetails.push({ name: rt.name, localName, description: rt.description || '', riskLevel });

        registry.register({
            name: localName,
            description: `[MCP:${serverName}] ${rt.description || rt.name}`.slice(0, 1024),
            inputSchema: rt.inputSchema || { type: 'object', properties: {} },
            riskLevel,
            source: `mcp:${serverName}`,
            handler: async (args) => {
                const result = await client.callTool({ name: rt.name, arguments: args || {} });
                if (result?.isError) {
                    const errText = (result.content || []).map(c => c.text || JSON.stringify(c)).join('\n');
                    throw new Error(errText || `MCP tool ${rt.name} failed`);
                }
                return result?.content ?? result;
            },
        });
    }

    return { registeredNames, toolDetails };
}

module.exports = {
    inferRiskLevel,
    sanitizeToolName,
    registerMcpTools,
};
