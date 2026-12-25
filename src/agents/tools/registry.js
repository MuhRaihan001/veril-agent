const { evaluatePolicy, queueApproval, writeAudit } = require('../../autonomous/policy');
const dbg = require('../../autonomous/logger');

class ToolRegistry {
    constructor() {
        this.tools = new Map();
    }

    /**
     * Register a tool.
     * @param {object} tool
     * @param {string} tool.name
     * @param {string} tool.description
     * @param {object} tool.inputSchema
     * @param {'read'|'write'|'dangerous'} [tool.riskLevel='write']
     * @param {function} [tool.resolveRiskLevel]
     * @param {string} [tool.source='builtin']
     * @param {function} tool.handler
     */
    register(tool) {
        if (!tool?.name || typeof tool.handler !== 'function') {
            throw new Error('Tool must have a name and a handler function.');
        }
        this.tools.set(tool.name, {
            riskLevel: 'write',
            source: 'builtin',
            inputSchema: { type: 'object', properties: {} },
            ...tool,
        });
    }

    unregister(name) {
        return this.tools.delete(name);
    }

    unregisterBySource(source) {
        let removed = 0;
        for (const [name, tool] of this.tools.entries()) {
            if (tool.source === source) {
                this.tools.delete(name);
                removed++;
            }
        }
        return removed;
    }

    get(name) {
        return this.tools.get(name) || null;
    }

    list() {
        return Array.from(this.tools.values()).map(t => ({
            name: t.name,
            description: t.description,
            riskLevel: t.riskLevel,
            source: t.source,
            inputSchema: t.inputSchema,
        }));
    }

    getToolSchemas() {
        return Array.from(this.tools.values()).map(t => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
        }));
    }

    /**
     * Execute a tool with policy enforcement and audit logging.
     */
    async execute(name, args = {}, ctx = {}) {
        const tool = this.tools.get(name);
        if (!tool) {
            return { ok: false, error: `Unknown tool: "${name}"` };
        }

        const { autonomous = false, source = 'interactive', bypassApproval = false, autoApprove = false, notifier = null, confirm = null } = ctx;

        if (!bypassApproval) {
            const verdict = evaluatePolicy({ tool, args, autonomous });
            if (verdict.decision === 'deny') {
                writeAudit({ event: 'tool_denied', tool: name, args, source, reason: verdict.reason });
                dbg.warn('TOOL', `DENIED ${name} (${source})`, verdict.reason);
                return { ok: false, blocked: true, error: verdict.reason };
            }
            if (verdict.decision === 'require_approval' && !autoApprove) {
                const approval = queueApproval({
                    toolName: name,
                    args,
                    source,
                    reason: verdict.reason,
                    goal: ctx?.goal || '',
                });
                dbg.warn('TOOL', `APPROVAL REQUIRED ${name} (${source})`, approval.id);
                if (notifier && typeof notifier.notify === 'function') {
                    const previewArg = name === 'run_shell' && args?.command
                        ? String(args.command).slice(0, 260)
                        : (args?.filePath || args?.path
                            ? `${args.filePath || args.path}`
                            : JSON.stringify(args || {}).slice(0, 260));
                    notifier.notify({
                        title: `Approval · ${name}`,
                        level: 'warning',
                        approvalId: approval.id,
                        force: true,
                        message: `${previewArg}\n\nSource: ${source} · ID: ${approval.id}`,
                    }).catch(() => {});
                }
                return {
                    ok: false,
                    pendingApproval: true,
                    approvalId: approval.id,
                    message: `Action queued for human approval (ID: ${approval.id}). Do not retry this exact action until approved.`,
                };
            }

            // Interactive mode with a human present (CLI): ask before any non-read action.
            if (!autonomous && verdict.risk !== 'read' && typeof confirm === 'function') {
                const approved = await confirm({ name, args, risk: verdict.risk, source: tool.source });
                if (!approved) {
                    writeAudit({ event: 'tool_declined', tool: name, source });
                    return { ok: false, declined: true, error: 'User declined this action. Do not retry it; ask the user how to proceed instead.' };
                }
            }
        }

        const started = Date.now();
        try {
            const output = await tool.handler(args, ctx);
            const durationMs = Date.now() - started;
            writeAudit({
                event: 'tool_executed',
                tool: name,
                source,
                durationMs,
                ok: true,
            });
            if (source !== 'cli-interactive') dbg.ok('TOOL', `${name} (${source})`, `${durationMs}ms`);
            return { ok: true, output, durationMs };
        } catch (err) {
            const durationMs = Date.now() - started;
            writeAudit({
                event: 'tool_error',
                tool: name,
                source,
                durationMs,
                error: err.message,
            });
            if (source !== 'cli-interactive') dbg.err('TOOL', `${name} failed (${source}): ${err.message}`);
            return { ok: false, error: err.message, durationMs };
        }
    }
}

const defaultRegistry = new ToolRegistry();

module.exports = { ToolRegistry, defaultRegistry };
