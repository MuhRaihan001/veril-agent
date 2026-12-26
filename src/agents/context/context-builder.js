'use strict';

const { getMemoryContext, getAwarenessContext } = require('./memory-context');
const { getWorkspaceContext } = require('./workspace-context');
const { getAgentSkillContext, getPlainChatSkillContext } = require('./skill-context');

/**
 * Assembles the full system prompt & preloaded skill set for the ReAct Agent Loop.
 * Preserves exact prompt semantics from the original loop.js implementation.
 */
function buildAgentSystemPrompt({ goal = '', config = {}, autonomous = false, approvalMode = false, systemExtra = '', cwd = process.cwd() } = {}) {
    const { catalog: skillCatalog, autoSkills } = getAgentSkillContext();
    const memoryContext = getMemoryContext({ goal, cwd, limit: 8 });
    const awarenessContext = getAwarenessContext({ sinceHours: 24, maxChars: 1600 });
    const { workspacePrompt, projectPrompt } = getWorkspaceContext(cwd);

    const systemParts = [
        'You are Veril, an autonomous AI agent capable of using local tools and connected MCP servers to accomplish goals reliably and safely. Be efficient with tool calls: use `find_files` and `grep_search` to locate code quickly, `read_file` (with `startLine`/`endLine` for large files) to inspect, and prefer `edit_file` over `write_file` when modifying existing files.',
        'CRITICAL GROUNDING RULE: Never claim you created, edited, deleted, or executed anything unless you actually called the corresponding tool (`write_file`, `edit_file`, `run_shell`, etc.) in this turn and received its tool result. Writing text alone does NOT touch disk. Note that `write_file` automatically creates missing parent folders, so call `write_file({ filePath, content })` directly to create files inside new directories.',
        autonomous
            ? 'You are currently running in AUTONOMOUS (headless) mode without a human at the keyboard. Use read-only tools freely to investigate; if a write action returns pendingApproval, do not loop or retry it — summarize what is waiting for approval and finish cleanly.'
            : approvalMode
                ? 'You are assisting the user interactively through a web UI. Use tools whenever they help. Write/dangerous actions may return pendingApproval: the user approves them in the web UI panel, so do not retry them; tell the user what you queued and why.'
                : 'You are assisting the user interactively. Use tools whenever they help verify or accomplish the task. The user may decline actions; if so, do not retry them.',
    ];

    const notifCfg = config.autonomous?.notifications || {};
    const activeChannels = [];
    if (notifCfg.discordWebhookUrl) activeChannels.push('Discord Webhook');
    if (notifCfg.telegram?.botToken && notifCfg.telegram?.chatId) activeChannels.push('Telegram Bot');
    if (notifCfg.webhookUrl) activeChannels.push('Generic Webhook');

    if (activeChannels.length) {
        systemParts.push(
            `Configured notification channels: ${activeChannels.join(', ')}. ` +
            'Whenever the user asks you to send a message, alert, or summary to Discord/Telegram, call the `send_notification` tool directly (no webhook URL is needed). ' +
            'To read, scan, reply to, or send Gmail messages, use `email_list_recent`, `email_read`, `email_triage_now`, `email_reply`, or `email_send`.'
        );
    }

    systemParts.push(
        `Current local date/time: ${new Date().toString()} (ISO: ${new Date().toISOString()}). ` +
        'Autonomous task scheduling: When the user asks to run a task at a specific future time (e.g. "nanti jam 20:00", "30 menit lagi"), on a recurring schedule, or in the background, call `schedule_autonomous_task` (with `runAt`, `delayMinutes`, or `cron`) or `enqueue_autonomous_task` directly. ' +
        'Google Calendar: When the user asks about their schedule on ANY date (today, tomorrow, specific date, week, or month), upcoming meetings, free/busy slots, or wants to add/update/delete a calendar event on any date, use `calendar_get_schedule`, `calendar_list_events`, `calendar_check_freebusy`, `calendar_create_event`, `calendar_update_event`, or `calendar_delete_event`.'
    );

    systemParts.push(
        'Web search capability: Only when the user asks or needs up-to-date/live information from the internet, use `web_search` (and `web_read_page` if full page content is needed) and cite the source URLs.'
    );

    if (workspacePrompt) systemParts.push(workspacePrompt);
    if (projectPrompt) systemParts.push(projectPrompt);
    if (autoSkills.prompt) systemParts.push(autoSkills.prompt);
    if (skillCatalog) systemParts.push(skillCatalog);
    if (memoryContext) systemParts.push(`Recent persistent memory:\n${memoryContext}`);
    if (awarenessContext) systemParts.push(awarenessContext);
    if (systemExtra) systemParts.push(systemExtra);

    return {
        systemPrompt: systemParts.join('\n\n'),
        autoSkillNames: autoSkills.names || [],
    };
}

async function buildChatContextMessages({ history = [], prompt = '', attachments = [] } = {}) {
    const skillsContext = await getPlainChatSkillContext();
    const awarenessContext = getAwarenessContext({ sinceHours: 24, maxChars: 1400 });
    const messages = [];
    if (skillsContext) {
        messages.push({ role: 'system', content: `You have the following skills:\n\n${skillsContext}` });
    }
    if (awarenessContext) {
        messages.push({ role: 'system', content: awarenessContext });
    }
    messages.push(...history);
    messages.push({ role: 'user', content: prompt, ...(attachments.length ? { attachments } : {}) });
    return messages;
}

module.exports = {
    buildAgentSystemPrompt,
    buildChatContextMessages,
};
