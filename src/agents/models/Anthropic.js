const { Anthropic } = require("@anthropic-ai/sdk");
const BaseModel = require("./base-model");

const DEFAULT_MODEL = "claude-sonnet-4-5";
const DEFAULT_MAX_TOKENS = 4096;

function buildClaudeUserBlocks(text, attachments = []) {
    const blocks = [];
    if (Array.isArray(attachments)) {
        for (const att of attachments) {
            if (!att) continue;
            if (att.dataBase64 && att.mimeType && att.mimeType.startsWith("image/")) {
                blocks.push({
                    type: "image",
                    source: { type: "base64", media_type: att.mimeType, data: att.dataBase64 },
                });
            } else if (att.textContent) {
                blocks.push({
                    type: "text",
                    text: `[Attached file: ${att.name || 'file'}]\n\`\`\`\n${String(att.textContent).slice(0, 60000)}\n\`\`\``,
                });
            }
        }
    }
    if (text) blocks.push({ type: "text", text });
    return blocks;
}

class ClaudeModel extends BaseModel {
    constructor(api_key) {
        super(api_key, "Claude");
    }

    _initClient(api_key) {
        return new Anthropic({ apiKey: api_key });
    }

    _buildRequest(messages, model) {
        const { system, chat } = BaseModel.normalizeMessages(messages);

        // Anthropic mewajibkan percakapan dimulai dari pesan user
        const firstUser = chat.findIndex(m => m.role === "user");
        if (firstUser === -1) throw new Error("Anthropic request needs at least one user message.");

        return {
            model: model || DEFAULT_MODEL,
            max_tokens: this.configuredMaxTokens ?? DEFAULT_MAX_TOKENS,
            ...(system && { system }),
            messages: chat.slice(firstUser).map(m => {
                if (m.role === "user" && Array.isArray(m.attachments) && m.attachments.length > 0) {
                    return { role: "user", content: buildClaudeUserBlocks(m.content, m.attachments) };
                }
                return { role: m.role, content: m.content };
            }),
        };
    }

    _buildToolRequest(messages, model, tools = []) {
        const systemParts = [];
        const chat = [];

        for (const m of messages) {
            if (!m) continue;
            if (m.role === "system" || m.role === "dev" || m.role === "developer") {
                if (m.content) systemParts.push(String(m.content));
                continue;
            }

            if (m.role === "tool") {
                const block = {
                    type: "tool_result",
                    tool_use_id: m.toolCallId,
                    content: typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""),
                };
                const last = chat[chat.length - 1];
                if (last && last.role === "user" && Array.isArray(last.content)) {
                    last.content.push(block);
                } else {
                    chat.push({ role: "user", content: [block] });
                }
                continue;
            }

            if (m.role === "assistant" || m.role === "model") {
                if (Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
                    const blocks = [];
                    if (m.content) blocks.push({ type: "text", text: String(m.content) });
                    for (const tc of m.toolCalls) {
                        blocks.push({
                            type: "tool_use",
                            id: tc.id,
                            name: tc.name,
                            input: tc.args || {},
                        });
                    }
                    chat.push({ role: "assistant", content: blocks });
                } else if (m.content) {
                    chat.push({ role: "assistant", content: String(m.content) });
                }
                continue;
            }

            // user
            const text = String(m.content ?? "").trim();
            const hasAtt = Array.isArray(m.attachments) && m.attachments.length > 0;
            if (!text && !hasAtt) continue;
            const last = chat[chat.length - 1];
            if (hasAtt) {
                const blocks = buildClaudeUserBlocks(text, m.attachments);
                if (last && last.role === "user" && Array.isArray(last.content)) {
                    last.content.push(...blocks);
                } else if (last && last.role === "user" && typeof last.content === "string") {
                    last.content = [{ type: "text", text: last.content }, ...blocks];
                } else {
                    chat.push({ role: "user", content: blocks });
                }
            } else if (last && last.role === "user" && typeof last.content === "string") {
                last.content += "\n\n" + text;
            } else if (last && last.role === "user" && Array.isArray(last.content)) {
                last.content.push({ type: "text", text });
            } else {
                chat.push({ role: "user", content: text });
            }
        }

        const firstUser = chat.findIndex(m => m.role === "user");
        if (firstUser === -1) throw new Error("Anthropic request needs at least one user message.");

        const req = {
            model: model || DEFAULT_MODEL,
            max_tokens: this.configuredMaxTokens ?? DEFAULT_MAX_TOKENS,
            ...(systemParts.length && { system: systemParts.join("\n\n") }),
            messages: chat.slice(firstUser),
        };

        if (tools.length > 0) {
            req.tools = tools.map(t => ({
                name: t.name,
                description: t.description || "",
                input_schema: t.inputSchema || { type: "object", properties: {} },
            }));
        }

        return req;
    }

    async _callApi(messages, model) {
        const res = await this.client.messages.create(this._buildRequest(messages, model));
        return res.content
            .filter(block => block.type === "text")
            .map(block => block.text)
            .join("");
    }

    async _callWithTools(messages, model, tools = [], options = {}) {
        const req = this._buildToolRequest(messages, model, tools);
        const onTextDelta = typeof options?.onTextDelta === "function" ? options.onTextDelta : null;
        const signal = options?.signal || null;

        if (signal?.aborted) {
            const err = new Error("Aborted");
            err.name = "AbortError";
            throw err;
        }

        let res;
        if (onTextDelta) {
            const stream = await this.client.messages.stream(req, signal ? { signal } : undefined);
            for await (const event of stream) {
                if (signal?.aborted) {
                    const err = new Error("Aborted");
                    err.name = "AbortError";
                    throw err;
                }
                if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
                    onTextDelta(event.delta.text);
                }
            }
            res = await stream.finalMessage();
        } else {
            res = await this.client.messages.create(req, signal ? { signal } : undefined);
        }

        const text = res.content
            .filter(block => block.type === "text")
            .map(block => block.text)
            .join("");
        const toolCalls = res.content
            .filter(block => block.type === "tool_use")
            .map(block => ({
                id: block.id,
                name: block.name,
                args: block.input || {},
            }));
        const usage = res.usage ? {
            inputTokens: Number(res.usage.input_tokens || 0),
            outputTokens: Number(res.usage.output_tokens || 0),
            totalTokens: Number(res.usage.input_tokens || 0) + Number(res.usage.output_tokens || 0),
        } : null;
        return { text, toolCalls, stopReason: res.stop_reason, usage };
    }

    async *_streamApi(messages, model) {
        const stream = await this.client.messages.stream(this._buildRequest(messages, model));

        for await (const event of stream) {
            if (
                event.type === "content_block_delta" &&
                event.delta?.type === "text_delta"
            ) {
                yield event.delta.text;
            }
        }
    }
}

module.exports = ClaudeModel;
