'use strict';

/**
 * Non-interactive MCP commands:
 *
 *   start-han mcp list
 *   start-han mcp add <name> --command npx --args "-y @modelcontextprotocol/server-memory" [--env KEY=VAL ...] [--cwd DIR]
 *   start-han mcp add <name> --url https://host/mcp [--transport sse] [--header "Authorization: Bearer x" ...]
 *   start-han mcp remove <name>
 *   start-han mcp enable <name> | disable <name>
 *   start-han mcp test [name]            (no name = test all enabled)
 *   start-han mcp import <file> [--overwrite]
 *   start-han mcp export [--reveal]
 */
const fs = require('fs');
const { exec } = require('child_process');
const chalk = require('chalk');
const { testServerConfig } = require('../mcp/manager');
const { store, printServerTable, printTestResult, notifyDaemon } = require('../mcp/cli-helpers');
const { listProviders, getProvider, addCustomProvider, discoverOAuthMetadata, oauthManager } = require('../mcp/providers');
const { startTemporaryCallbackServer } = require('../mcp/oauth/callback-server');

const USAGE = `
${chalk.bold('Usage:')} start-han mcp <command> [options]

${chalk.bold('Commands:')}
  list                                 Show configured MCP servers
  add <name> --command <cmd> [--args "<args>"] [--env K=V]... [--cwd <dir>]
  add <name> --url <url> [--transport http|sse] [--header "K: V"]...
       [--risk read|write|dangerous] [--disabled] [--no-test]
  remove <name>                        Delete a server
  enable <name> / disable <name>       Toggle auto-connect
  test [name]                          Connect & list tools (all enabled if no name)
  discover <url>                       Probe a custom remote MCP URL for OAuth & transport metadata
  import <file.json> [--overwrite]     Import Claude Desktop / Cursor style JSON
  export [--reveal]                    Print config as JSON (secrets masked unless --reveal)
  oauth providers                      List built-in OAuth MCP providers (Canva, Figma, Notion…)
  oauth configure <provider> --client-id <id> [--client-secret <sec>] [--redirect-uri <uri>] [--scopes "a b"] [--mcp-url <url>]
  oauth connect <provider> [--account default] [--port 3456]
  oauth status [provider]              Show OAuth connection status (tokens never shown)
  oauth disconnect <provider> [--account default]

${chalk.bold('Examples:')}
  start-han mcp add memory --command npx --args "-y @modelcontextprotocol/server-memory"
  start-han mcp add github --command npx --args "-y @modelcontextprotocol/server-github" --env GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx
  start-han mcp add remote --url https://example.com/mcp --header "Authorization: Bearer xxx"
`;

function parseFlags(argv) {
    const positional = [];
    const flags = { env: [], header: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) { positional.push(a); continue; }
        const [rawKey, inline] = a.slice(2).split(/=(.*)/s, 2);
        const key = rawKey.toLowerCase();
        const boolFlags = ['overwrite', 'reveal', 'disabled', 'no-test', 'help'];
        if (boolFlags.includes(key)) { flags[key] = true; continue; }
        const val = inline !== undefined ? inline : argv[++i];
        if (val === undefined) throw new Error(`Missing value for --${key}`);
        if (key === 'env' || key === 'header') flags[key].push(val);
        else flags[key] = val;
    }
    return { positional, flags };
}

async function cmdTest(name) {
    const targets = name
        ? [[name, store.getServerRaw(name)]]
        : Object.entries(store.getAllRaw()).filter(([, c]) => c.enabled !== false);
    if (!targets.length) { console.log(chalk.dim('No enabled servers to test.')); return true; }
    let allOk = true;
    for (const [n, cfg] of targets) {
        if (!cfg) { console.log(chalk.red(`✖ MCP server "${n}" not found.`)); allOk = false; continue; }
        console.log(chalk.bold.white(`\n${n}`));
        const r = await testServerConfig(cfg, { quiet: true });
        printTestResult(r);
        allOk = allOk && r.ok;
    }
    return allOk;
}

async function run(argv) {
    const { positional, flags } = parseFlags(argv);
    const [cmd, name] = positional;

    if (!cmd || flags.help || cmd === 'help') { console.log(USAGE); return 0; }

    switch (cmd) {
        case 'list':
        case 'ls':
            printServerTable(store.listServers());
            return 0;

        case 'add': {
            if (!name) throw new Error('Usage: start-han mcp add <name> --command ... | --url ...');
            const input = {
                transport: flags.transport || (flags.url ? 'http' : 'stdio'),
                command: flags.command,
                args: flags.args ? store.parseArgsString(flags.args) : [],
                env: flags.env.join('\n'),
                cwd: flags.cwd,
                url: flags.url,
                headers: flags.header.join('\n'),
                defaultRiskLevel: flags.risk,
                timeoutMs: flags.timeout,
                enabled: !flags.disabled,
            };
            const saved = store.upsertServer(name, input, { createOnly: !flags.overwrite });
            console.log(chalk.green(`✔ MCP server "${saved.name}" saved.`));
            let ok = true;
            if (!flags['no-test'] && saved.config.enabled) ok = await cmdTest(saved.name);
            if (await notifyDaemon()) console.log(chalk.dim('↻ Running web daemon reloaded.'));
            return ok ? 0 : 2;
        }

        case 'remove':
        case 'rm':
            if (!name) throw new Error('Usage: start-han mcp remove <name>');
            if (!store.removeServer(name)) throw new Error(`MCP server "${name}" not found.`);
            console.log(chalk.green(`✔ "${name}" removed.`));
            await notifyDaemon();
            return 0;

        case 'enable':
        case 'disable':
            if (!name) throw new Error(`Usage: start-han mcp ${cmd} <name>`);
            store.setEnabled(name, cmd === 'enable');
            console.log(chalk.green(`✔ "${name}" ${cmd}d.`));
            await notifyDaemon();
            return 0;

        case 'test':
            return (await cmdTest(name)) ? 0 : 2;

        case 'discover': {
            if (!name) throw new Error('Usage: start-han mcp discover <https://your-mcp-url/mcp>');
            const meta = await discoverOAuthMetadata(name);
            console.log(JSON.stringify(meta, null, 2));
            return 0;
        }

        case 'import': {
            if (!name) throw new Error('Usage: start-han mcp import <file.json> [--overwrite]');
            const res = store.importServers(fs.readFileSync(name, 'utf8'), { overwrite: Boolean(flags.overwrite) });
            if (res.added.length) console.log(chalk.green('✔ Added: ') + res.added.join(', '));
            if (res.updated.length) console.log(chalk.green('✔ Updated: ') + res.updated.join(', '));
            if (res.skipped.length) console.log(chalk.yellow('↷ Skipped (exists, use --overwrite): ') + res.skipped.join(', '));
            for (const e of res.errors) console.log(chalk.red(`✖ ${e.name}: ${e.error}`));
            await notifyDaemon();
            return res.errors.length ? 2 : 0;
        }

        case 'export':
            console.log(JSON.stringify(store.exportServers({ masked: !flags.reveal }), null, 2));
            return 0;

        case 'oauth':
            return handleOAuthCli(positional.slice(1), flags);

        default:
            console.log(chalk.red(`Unknown command "${cmd}".`));
            console.log(USAGE);
            return 1;
    }
}

async function handleOAuthCli(args, flags) {
    const [action, providerId] = args;

    if (!action || action === 'providers') {
        console.log(chalk.bold('\nAvailable OAuth MCP Providers:\n'));
        for (const p of listProviders()) {
            const client = oauthManager.getPublicClientConfig(p.id);
            const conns = oauthManager.listConnections(p.id);
            const badge = conns.some(c => c.status === 'connected')
                ? chalk.green(`● connected (${conns.length})`)
                : (client.configured ? chalk.yellow('○ configured') : chalk.dim('○ not configured'));
            console.log(`  ${chalk.bold.white(p.id.padEnd(18))} ${badge}  ${chalk.dim(p.mcpUrl || '(custom MCP URL)')}`);
            console.log(`    ${chalk.dim(p.description)}`);
        }
        return 0;
    }

    if (action === 'status') {
        const conns = oauthManager.listConnections(providerId || null);
        if (!conns.length) {
            console.log(chalk.dim('No OAuth connections stored.'));
            return 0;
        }
        for (const c of conns) {
            const st = c.status === 'connected' ? chalk.green(c.status) : chalk.yellow(c.status);
            console.log(`  ${chalk.bold(c.providerId)} (${c.accountId})  ${st}  scopes: ${chalk.dim(c.scope || 'none')}  expires: ${chalk.dim(c.expiresAt || 'n/a')}`);
        }
        return 0;
    }

    if (action === 'configure') {
        if (!providerId) throw new Error('Usage: start-han mcp oauth configure <provider> --client-id <id> [--client-secret <sec>]');
        if (!getProvider(providerId) && flags['mcp-url']) {
            addCustomProvider({
                id: providerId,
                name: providerId,
                mcpUrl: flags['mcp-url'],
                transport: flags.transport || 'http',
                authorizationUrl: flags['auth-url'] || '',
                tokenUrl: flags['token-url'] || '',
                defaultScopes: flags.scopes || '',
            });
        }
        const saved = oauthManager.saveClientConfig(providerId, {
            clientId: flags['client-id'],
            clientSecret: flags['client-secret'],
            redirectUri: flags['redirect-uri'],
            scopes: flags.scopes,
            authorizationUrl: flags['auth-url'],
            tokenUrl: flags['token-url'],
            mcpUrl: flags['mcp-url'],
        });
        console.log(chalk.green(`✔ OAuth client config saved (encrypted) for "${saved.providerId}".`));
        return 0;
    }

    if (action === 'connect') {
        if (!providerId) throw new Error('Usage: start-han mcp oauth connect <provider> [--account default] [--port 3456]');
        const accountId = flags.account || 'default';
        const provider = getProvider(providerId);
        const port = Number(flags.port) || 3456;

        const cbServer = await startTemporaryCallbackServer({
            port,
            onCallback: (query) => oauthManager.handleCallback(query),
        });

        try {
            const serverName = store.mcpServerNameForOAuth(providerId, accountId);
            const { authUrl } = oauthManager.startAuthorization({
                providerId,
                accountId,
                label: flags.label || accountId,
                mcpServerName: serverName,
                overrides: { redirectUri: cbServer.redirectUri },
            });

            console.log(chalk.cyan('\nOpen this URL in your browser to authorize HAN:\n'));
            console.log('  ' + chalk.underline(authUrl) + '\n');
            console.log(chalk.dim(`Waiting for OAuth callback on ${cbServer.redirectUri} …`));

            if (process.platform === 'win32') {
                exec(`start "" "${authUrl}"`);
            }

            const conn = await cbServer.waitForCallback;
            console.log(chalk.green(`\n✔ Authorized ${conn.providerId} (${conn.accountId})!`));

            const clientCfg = oauthManager.getPublicClientConfig(providerId);
            const mcpUrl = clientCfg.mcpUrl || provider?.mcpUrl;
            if (mcpUrl) {
                store.upsertServer(serverName, {
                    transport: provider?.transport || 'http',
                    url: mcpUrl,
                    enabled: true,
                    auth: { type: 'oauth', providerId, accountId },
                });
                console.log(chalk.green(`✔ MCP server "${serverName}" registered with OAuth.`));
                await cmdTest(serverName);
                await notifyDaemon();
            }
            return 0;
        } finally {
            cbServer.close();
        }
    }

    if (action === 'disconnect') {
        if (!providerId) throw new Error('Usage: start-han mcp oauth disconnect <provider> [--account default]');
        const accountId = flags.account || 'default';
        const res = await oauthManager.disconnect(providerId, accountId);
        const serverName = store.mcpServerNameForOAuth(providerId, accountId);
        if (store.getServerRaw(serverName)) store.setEnabled(serverName, false);
        await notifyDaemon();
        console.log(chalk.green(`✔ Disconnected ${providerId} (${accountId}).`) + (res.revokedRemotely ? chalk.dim(' (revoked remotely)') : ''));
        return 0;
    }

    throw new Error(`Unknown oauth action "${action}". Use: providers | configure | connect | status | disconnect`);
}

module.exports = { run, parseFlags };

if (require.main === module) {
    run(process.argv.slice(2))
        .then(code => process.exit(code))
        .catch(err => { console.error(chalk.red('✖ ' + err.message)); process.exit(1); });
}
