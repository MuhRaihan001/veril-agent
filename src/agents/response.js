// agents/response.js
const fs   = require("fs");
const path = require("path");
const HistoryManager  = require("./utils/history");
const { getSkillsContext } = require("./utils/load-skills");
const { loadConfig, getPrimaryApiKey } = require("./utils/config");
const { callWithFailover, streamWithFailover } = require("./utils/failover");
const { executeWithContext } = require("./utils/shell-command");
const Conversations   = require("./utils/conversation");
const { buildAwarenessContext } = require("../autonomous/awareness");

const historyManager      = new HistoryManager({ recentWindow: 20 });
const conversationManager = new Conversations();
const CLI_SESSION_FILE    = path.join(__dirname, "../../data/cli-session.json");

const _activeConvId = {};

function saveCliSessionState(conversationId, cwd = process.cwd()) {
    if (!conversationId) return;
    try {
        fs.mkdirSync(path.dirname(CLI_SESSION_FILE), { recursive: true });
        fs.writeFileSync(CLI_SESSION_FILE, JSON.stringify({
            conversationId,
            cwd,
            updatedAt: new Date().toISOString(),
        }, null, 2), "utf8");
    } catch { /* non-fatal */ }
}

function getLastCliSessionState() {
    if (!fs.existsSync(CLI_SESSION_FILE)) return null;
    try {
        return JSON.parse(fs.readFileSync(CLI_SESSION_FILE, "utf8"));
    } catch {
        return null;
    }
}

function restoreLastCliSession(userId) {
    const state = getLastCliSessionState();
    if (!state || !state.conversationId) return null;
    const loaded = loadConversation(userId, state.conversationId);
    if (!loaded) return null;
    if (state.cwd && fs.existsSync(state.cwd)) {
        try { process.chdir(state.cwd); } catch { /* ignore */ }
    }
    return { ...loaded, cwd: state.cwd || process.cwd() };
}

const MODEL_PATHS = {
    gemini: "./models/Google",
    claude: "./models/Anthropic",
    openai: "./models/OpenAi",
};

async function _buildModel(config = loadConfig()) {
    const modelname       = config["current-models"]?.toLowerCase();
    const currentProvider = config["current-provider"]?.toLowerCase();

    if (!modelname) throw new Error("No model selected.");
    if (!MODEL_PATHS[currentProvider])
        throw new Error(`Provider "${currentProvider}" not registered.`);

    const apiKey = getPrimaryApiKey(currentProvider, config);
    const baseURL = currentProvider === 'openai' ? String(config['openai-base-url'] || '').trim() : '';
    if (!apiKey && !baseURL)
        throw new Error(`API key for "${currentProvider}" is not set.`);

    const Model = require(MODEL_PATHS[currentProvider]);
    return { model: new Model(apiKey, baseURL ? { baseURL } : {}), modelname };
}


async function callModel(messages, config = loadConfig()) {
    const { result } = await callWithFailover(
        ({ model, modelname }) => model.generateResponse(messages, modelname),
        { config }
    );
    return result;
}

async function validatePrompt(prompt, config = loadConfig()) {
    const instruction = `You are an intent classifier. Your job is to determine whether the user's input is requesting a shell command to be executed, or just having a casual conversation.

    A prompt is VALID (shell command intent) if it:
    - Asks to run, execute, or perform a system operation (e.g. list files, install packages, check disk space)
    - Describes a task that maps naturally to a CLI operation (e.g. "zip this folder", "kill port 3000", "show running processes")
    - Requests automation or scripting of OS-level tasks
    - Uses technical terms implying terminal usage (e.g. "grep", "chmod", "ssh", "docker", "git")
    - Asks to create, delete, move, copy, or modify files/directories

    A prompt is INVALID (not shell command intent) if it:
    - Is general conversation, a greeting, or small talk (e.g. "hi", "thanks", "how are you")
    - Asks for explanations, definitions, or conceptual questions without action intent
    - Is a question about code logic without requesting execution
    - Requests creative writing, translation, or summarization
    - Is ambiguous but leans more toward information-seeking than task execution

    Respond with ONLY "VALID" or "INVALID: <one-line reason>". No extra text.

    User input: "${prompt}"`;

    const response = await callModel([{ role: "user", content: instruction }], config);
    return response.trim().toUpperCase().startsWith("VALID");
}

async function _buildMessages(userId, prompt) {
    const skillsContext = await getSkillsContext();
    const awarenessContext = buildAwarenessContext({ sinceHours: 24, maxChars: 1400 });
    const history       = historyManager.getForPrompt(userId);

    const messages = [];
    if (skillsContext) {
        messages.push({ role: "system", content: `You have the following skills:\n\n${skillsContext}` });
    }
    if (awarenessContext) {
        messages.push({ role: "system", content: awarenessContext });
    }
    return [...messages, ...history, { role: "user", content: prompt }];
}

function formatRoundsOutput(rounds) {
    return rounds.flatMap((round, ri) =>
        round.map(task => [
            `[Round ${ri + 1}] ${task.natural_command}`,
            task.formattedOutput
        ].join('\n'))
    ).join('\n\n');
}

function _autoSave(userId) {
    // Simpan arsip lengkap, bukan hanya jendela konteks 20 pesan terakhir
    const history = historyManager.getFull(userId);
    const summary = historyManager.summaries[userId] || '';

    // Buat file baru kalau user ini belum punya percakapan aktif
    if (!_activeConvId[userId]) {
        _activeConvId[userId] = conversationManager.createConversation();
    }

    conversationManager.saveConversation(
        _activeConvId[userId],
        history,
        summary
    );
    if (userId !== 'cli-temporary') {
        saveCliSessionState(_activeConvId[userId], process.cwd());
    }
}

function loadConversation(userId, conversationId) {
    const data = conversationManager.restoreToHistory(
        conversationId,
        historyManager,
        userId
    );
    if (!data) return null;

    _activeConvId[userId] = conversationId;
    if (userId !== 'cli-temporary') {
        saveCliSessionState(conversationId, process.cwd());
    }
    return {
        id:           data.id,
        title:        data.title,
        messageCount: (data.messages || []).length,
    };
}

function newConversation(userId) {
    historyManager.clear(userId);
    _activeConvId[userId] = null;
}

async function getResponse(userId, prompt, options = {}) {
    const config = loadConfig();
    if (config["stream-response"]) {
        return { stream: true, generator: streamModelResponse(userId, prompt, options) };
    }
    return { stream: false, text: await generateModelResponse(userId, prompt, options) };
}

async function generateModelResponse(userId, prompt, { temporary = false, onFailover = null } = {}) {
    const config   = loadConfig();
    const messages = await _buildMessages(userId, prompt);
    const isShell  = await validatePrompt(prompt, config);

    let response;
    if (isShell) {
        const { rounds } = await executeWithContext(prompt, { sandbox: Boolean(config.sandbox) });
        response = formatRoundsOutput(rounds);
    } else {
        const { result } = await callWithFailover(
            ({ model, modelname }) => model.generateResponse(messages, modelname),
            { config, onFailover }
        );
        response = result;
    }

    historyManager.add(userId, "user",      prompt);
    historyManager.add(userId, "assistant", response);
    if (!temporary) _autoSave(userId);
    return response;
}

async function* streamModelResponse(userId, prompt, { temporary = false, onFailover = null } = {}) {
    const config   = loadConfig();
    const messages = await _buildMessages(userId, prompt);
    const isShell  = await validatePrompt(prompt, config);

    let fullResponse = "";

    if (isShell) {
        const { rounds } = await executeWithContext(prompt, { sandbox: Boolean(config.sandbox) });
        fullResponse = formatRoundsOutput(rounds);
        for (const line of fullResponse.split("\n")) {
            yield line + "\n";
        }
    } else {
        for await (const chunk of streamWithFailover(
            ({ model, modelname }) => model.streamResponse(messages, modelname),
            { config, onFailover }
        )) {
            fullResponse += chunk;
            yield chunk;
        }
    }

    historyManager.add(userId, "user",      prompt);
    historyManager.add(userId, "assistant", fullResponse);
    if (!temporary) _autoSave(userId);
}

const clearHistory = (userId) => {
    historyManager.clear(userId);
    _activeConvId[userId] = null;
};

/** Record a turn produced outside this module (e.g. the tool-calling agent loop) and auto-save it. */
function recordTurn(userId, prompt, response, { temporary = false } = {}) {
    historyManager.add(userId, "user", prompt);
    historyManager.add(userId, "assistant", response);
    if (!temporary) _autoSave(userId);
}

module.exports = {
    callModel,
    generateModelResponse,
    streamModelResponse,
    clearHistory,
    getResponse,
    historyManager,
    conversationManager,
    loadConversation,
    newConversation,
    recordTurn,
    saveCliSessionState,
    getLastCliSessionState,
    restoreLastCliSession,
};
