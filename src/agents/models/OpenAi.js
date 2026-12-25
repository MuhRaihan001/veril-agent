const { OpenAI } = require("openai");
const BaseModel = require("./base-model");

function safeJsonParse(str) {
    if (!str) return {};
    if (typeof str === "object") return str;
    try { return JSON.parse(str); } catch { return { raw: str }; }
}

class OpenAiModel extends BaseModel {
    constructor(api_key, options = {}) {
        super(api_key, "OpenAI", options);
    }

    _initClient(api_key, options = {}) {
        const cfg = { apiKey: api_key || "local-no-key" };
        if (options?.baseURL && String(options.baseURL).trim()) {
            cfg.baseURL = String(options.baseURL).trim();
        }
        return new OpenAI(cfg);
    }

    _buildRequest(messages, model, fallbackModel) {
        const { system, chat } = BaseModel.normalizeMessages(messages);
        const maxTokens = this.configuredMaxTokens;

        return {
            model: model || fallbackModel,
            messages: [
                ...(system ? [{ role: "system", content: system }] : []),
                ...chat,
            ],
            ...(maxTokens && { max_completion_tokens: maxTokens }),
        };
    }

    _buildToolRequest(messages, model, tools = [], fallbackModel = "gpt-4o-mini") {
        const formatted = [];
        for (const m of messages) {
            if (!m) continue;
            if (m.role === "system" || m.role === "dev" || m.role === "developer") {
                if (m.content) formatted.push({ role: "system", content: String(m.content) });
                continue;
            }
            if (m.role === "tool") {
                formatted.push({
                    role: "tool",
                    tool_call_id: m.toolCallId,
                    content: typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""),
                });
                continue;
            }
            if (m.role === "assistant" || m.role === "model") {
                const msg = {
                    role: "assistant",
                    content: m.content ? String(m.content) : null,
                };
                if (Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
                    msg.tool_calls = m.toolCalls.map(tc => ({
                        id: tc.id,
                        type: "function",
                        function: {
                            name: tc.name,
                            arguments: JSON.stringify(tc.args || {}),
                        },
                    }));
                }
                formatted.push(msg);
                continue;
            }
            if (m.content) {
                formatted.push({ role: "user", content: String(m.content) });
            }
        }

        const maxTokens = this.configuredMaxTokens;
        const req = {
            model: model || fallbackModel,
            messages: formatted,
            ...(maxTokens && { max_completion_tokens: maxTokens }),
        };

        if (tools.length > 0) {
            req.tools = tools.map(t => ({
                type: "function",
                function: {
                    name: t.name,
                    description: t.description || "",
                    parameters: t.inputSchema || { type: "object", properties: {} },
                },
            }));
        }

        return req;
    }

    async _callApi(messages, model) {
        const response = await this.client.chat.completions.create(
            this._buildRequest(messages, model, "gpt-4o-mini")
        );
        return response.choices[0]?.message?.content || "";
    }

    async _callWithTools(messages, model, tools = []) {
        const response = await this.client.chat.completions.create(
            this._buildToolRequest(messages, model, tools, "gpt-4o-mini")
        );
        const choice = response.choices[0];
        const msg = choice?.message || {};
        const text = msg.content || "";
        const toolCalls = (msg.tool_calls || []).map(tc => ({
            id: tc.id,
            name: tc.function?.name,
            args: safeJsonParse(tc.function?.arguments),
        }));
        const usage = response.usage ? {
            inputTokens: Number(response.usage.prompt_tokens || 0),
            outputTokens: Number(response.usage.completion_tokens || 0),
            totalTokens: Number(response.usage.total_tokens || 0),
        } : null;
        return { text, toolCalls, stopReason: choice?.finish_reason, usage };
    }

    async *_streamApi(messages, model) {
        const stream = await this.client.chat.completions.create({
            ...this._buildRequest(messages, model, "gpt-4o-mini"),
            stream: true,
        });

        for await (const chunk of stream) {
            const text = chunk.choices[0]?.delta?.content;
            if (text) yield text;
        }
    }
}

module.exports = OpenAiModel;
