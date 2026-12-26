const { saveConfig, loadConfig } = require("../utils/config");

const SYSTEM_ROLES = new Set(["system", "dev", "developer"]);

class BaseModel {
    constructor(api_key, providerName, options = {}) {
        if (new.target === BaseModel) {
            throw new Error("BaseModel is abstract and cannot be instantiated directly.");
        }
        this.options = options || {};
        this.client = this._initClient(api_key, this.options);
        this.providerName = providerName;
    }

    _initClient(api_key, options) {
        throw new Error(`${this.constructor.name} must implement _initClient()`);
    }

    _callApi(prompt, model) {
        throw new Error(`${this.constructor.name} must implement _callApi()`);
    }

    *_streamApi(prompt, model) {
        throw new Error(`${this.constructor.name} must implement _streamApi()`);
    }

    async _callWithTools(messages, model, tools) {
        throw new Error(`${this.constructor.name} must implement _callWithTools()`);
    }

    /**
     * Ubah daftar pesan internal menjadi bentuk netral yang aman untuk semua provider:
     *  - role system/dev/developer dipisah menjadi satu string `system`
     *  - role lain dipetakan ke "user" atau "assistant"
     *  - pesan kosong dibuang, pesan berurutan dengan role sama digabung
     * Menerima string biasa juga (dianggap satu pesan user).
     */
    static normalizeMessages(input) {
        const messages = typeof input === "string"
            ? [{ role: "user", content: input }]
            : (Array.isArray(input) ? input : []);

        const system = [];
        const chat = [];

        for (const m of messages) {
            const content = String(m?.content ?? "").trim();
            const attachments = Array.isArray(m?.attachments) && m.attachments.length > 0 ? m.attachments : null;
            if (!content && !attachments) continue;

            if (SYSTEM_ROLES.has(m.role)) {
                if (content) system.push(content);
                continue;
            }

            const role = (m.role === "assistant" || m.role === "model") ? "assistant" : "user";
            const last = chat[chat.length - 1];
            if (last && last.role === role && !attachments && !last.attachments) {
                last.content += "\n\n" + content;
            } else {
                chat.push({ role, content, ...(attachments ? { attachments } : {}) });
            }
        }

        return { system: system.join("\n\n"), chat };
    }

    /** Batas token output dari config.json ("max-tokens"), atau null kalau tidak diatur. */
    get configuredMaxTokens() {
        try {
            const n = Number(loadConfig()["max-tokens"]);
            return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        } catch {
            return null;
        }
    }

    async generateResponse(prompt, model) {
        try {
            return await this._callApi(prompt, model);
        } catch (error) {
            console.error(`Error generating response from ${this.providerName}:`, error);
            throw error;
        }
    }

    /**
     * Generate a response with native tool calling support.
     * Supports optional `{ onTextDelta, signal }` in `options` for live token streaming & cancellation.
     * Returns { text: string, toolCalls: Array<{ id, name, args }> }.
     */
    async generateWithTools(messages, model, tools = [], options = {}) {
        try {
            return await this._callWithTools(messages, model, tools, options);
        } catch (error) {
            if (error?.name === 'AbortError' || options?.signal?.aborted) {
                throw error;
            }
            console.error(`Error generating tool response from ${this.providerName}:`, error);
            throw error;
        }
    }

    async *streamResponse(prompt, model, onChunk = null) {
        try {
            for await (const chunk of this._streamApi(prompt, model)) {
                if (onChunk) onChunk(chunk);
                yield chunk;
            }
        } catch (error) {
            console.error(`Error streaming response from ${this.providerName}:`, error);
            throw error;
        }
    }

    static setupModel(provider, apiKey, model, setAsCurrent = false) {

        if (!apiKey || typeof apiKey !== 'string' || apiKey.trim() === '') {
            throw new Error(`API key for "${provider}" cannot be empty.`);
        }

        if (!model || typeof model !== 'string' || model.trim() === '') {
            throw new Error(`Model for "${provider}" cannot be empty.`);
        }

        saveConfig({
            [`${provider}-api-key`]: apiKey.trim(),
            ...(setAsCurrent && {
                'current-provider': provider,
                'current-models': model.trim()
            })
        });

        console.log(`Setup "${provider}" successful.${setAsCurrent ? ` Now active with model "${model}".` : ''}`);
    }
}

module.exports = BaseModel;
