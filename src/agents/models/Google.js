const { GoogleGenAI } = require("@google/genai");
const BaseModel = require("./base-model");

const DEFAULT_MODEL = "gemini-2.5-flash";

function sanitizeJsonSchema(schema) {
    if (!schema || typeof schema !== "object") {
        return { type: "object", properties: {} };
    }
    const copy = { ...schema };
    delete copy.$schema;
    delete copy.additionalProperties;
    if (copy.properties && typeof copy.properties === "object") {
        const cleanProps = {};
        for (const [k, v] of Object.entries(copy.properties)) {
            cleanProps[k] = sanitizeJsonSchema(v);
        }
        copy.properties = cleanProps;
    }
    if (copy.items && typeof copy.items === "object") {
        copy.items = sanitizeJsonSchema(copy.items);
    }
    return copy;
}

function buildGeminiUserParts(text, attachments = []) {
    const parts = [];
    if (text) parts.push({ text });
    if (Array.isArray(attachments)) {
        for (const att of attachments) {
            if (!att) continue;
            if (att.dataBase64 && att.mimeType) {
                parts.push({ inlineData: { mimeType: att.mimeType, data: att.dataBase64 } });
            } else if (att.textContent) {
                parts.push({ text: `\n[Attached file: ${att.name || 'file'}]\n\`\`\`\n${String(att.textContent).slice(0, 60000)}\n\`\`\`` });
            }
        }
    }
    return parts;
}

class GeminiModel extends BaseModel {
    constructor(api_key) {
        super(api_key, "Gemini");
    }

    _initClient(api_key) {
        return new GoogleGenAI({ apiKey: api_key });
    }

    _buildRequest(messages, model) {
        const { system, chat: all } = BaseModel.normalizeMessages(messages);
        const maxTokens = this.configuredMaxTokens;

        // Gemini juga mengharuskan giliran pertama berasal dari user
        const firstUser = all.findIndex(m => m.role === "user");
        if (firstUser === -1) throw new Error("Gemini request needs at least one user message.");
        const chat = all.slice(firstUser);

        const config = {
            ...(system && { systemInstruction: system }),
            ...(maxTokens && { maxOutputTokens: maxTokens }),
        };

        return {
            model: model || DEFAULT_MODEL,
            contents: chat.map(m => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: m.role === "assistant"
                    ? [{ text: m.content }]
                    : buildGeminiUserParts(m.content, m.attachments),
            })),
            ...(Object.keys(config).length && { config }),
        };
    }

    _buildToolRequest(messages, model, tools = []) {
        const systemParts = [];
        const contents = [];

        for (const m of messages) {
            if (!m) continue;
            if (m.role === "system" || m.role === "dev" || m.role === "developer") {
                if (m.content) systemParts.push(String(m.content));
                continue;
            }

            if (m.role === "tool") {
                let parsedResult = m.content;
                if (typeof parsedResult === "string") {
                    try { parsedResult = JSON.parse(parsedResult); } catch { /* keep string */ }
                }
                const responseObj = (parsedResult && typeof parsedResult === "object" && !Array.isArray(parsedResult))
                    ? parsedResult
                    : { result: parsedResult ?? "" };

                const part = {
                    functionResponse: {
                        name: m.toolName || "tool",
                        response: responseObj,
                    },
                };
                const last = contents[contents.length - 1];
                if (last && last.role === "user") {
                    last.parts.push(part);
                } else {
                    contents.push({ role: "user", parts: [part] });
                }
                continue;
            }

            if (m.role === "assistant" || m.role === "model") {
                if (Array.isArray(m.rawParts) && m.rawParts.length > 0) {
                    contents.push({ role: "model", parts: m.rawParts });
                    continue;
                }
                const parts = [];
                if (m.content) parts.push({ text: String(m.content) });
                if (Array.isArray(m.toolCalls)) {
                    for (const tc of m.toolCalls) {
                        parts.push({
                            functionCall: {
                                name: tc.name,
                                args: tc.args || {},
                            },
                            ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
                        });
                    }
                }
                if (parts.length > 0) {
                    contents.push({ role: "model", parts });
                }
                continue;
            }

            // user
            const text = String(m.content ?? "").trim();
            const userParts = buildGeminiUserParts(text, m.attachments);
            if (userParts.length === 0) continue;
            const last = contents[contents.length - 1];
            if (last && last.role === "user") {
                last.parts.push(...userParts);
            } else {
                contents.push({ role: "user", parts: userParts });
            }
        }

        const firstUser = contents.findIndex(c => c.role === "user");
        if (firstUser === -1) throw new Error("Gemini request needs at least one user message.");

        const maxTokens = this.configuredMaxTokens;
        const config = {
            ...(systemParts.length && { systemInstruction: systemParts.join("\n\n") }),
            ...(maxTokens && { maxOutputTokens: maxTokens }),
        };

        if (tools.length > 0) {
            config.tools = [{
                functionDeclarations: tools.map(t => ({
                    name: t.name,
                    description: t.description || "",
                    parametersJsonSchema: sanitizeJsonSchema(t.inputSchema),
                })),
            }];
        }

        return {
            model: model || DEFAULT_MODEL,
            contents: contents.slice(firstUser),
            ...(Object.keys(config).length && { config }),
        };
    }

    async _callApi(messages, model) {
        const res = await this.client.models.generateContent(this._buildRequest(messages, model));
        return res.text || "";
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

        if (onTextDelta) {
            const stream = await this.client.models.generateContentStream(req);
            const allParts = [];
            let text = "";
            const toolCalls = [];
            let stopReason = null;
            let um = null;

            for await (const chunk of stream) {
                if (signal?.aborted) {
                    const err = new Error("Aborted");
                    err.name = "AbortError";
                    throw err;
                }
                const cand = chunk.candidates?.[0];
                if (cand?.finishReason) stopReason = cand.finishReason;
                if (chunk.usageMetadata) um = chunk.usageMetadata;
                const chunkParts = cand?.content?.parts || [];
                for (const p of chunkParts) {
                    allParts.push(p);
                    if (typeof p.text === "string" && !p.thought && p.text) {
                        text += p.text;
                        onTextDelta(p.text);
                    }
                    if (p.functionCall) {
                        toolCalls.push({
                            id: p.functionCall.id || `gemini_call_${Date.now()}_${toolCalls.length}`,
                            name: p.functionCall.name,
                            args: p.functionCall.args || {},
                            ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
                        });
                    }
                }
            }

            const usage = um ? {
                inputTokens: Number(um.promptTokenCount || 0),
                outputTokens: Number(um.candidatesTokenCount || 0),
                totalTokens: Number(um.totalTokenCount || ((um.promptTokenCount || 0) + (um.candidatesTokenCount || 0))),
            } : null;
            return { text, toolCalls, rawParts: allParts, stopReason, usage };
        }

        const res = await this.client.models.generateContent(req);
        const parts = res.candidates?.[0]?.content?.parts || [];
        const text = parts
            .filter(p => typeof p.text === "string" && !p.thought)
            .map(p => p.text)
            .join("");
        const toolCalls = parts
            .filter(p => p.functionCall)
            .map((p, idx) => ({
                id: p.functionCall.id || `gemini_call_${Date.now()}_${idx}`,
                name: p.functionCall.name,
                args: p.functionCall.args || {},
                ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
            }));
        const um = res.usageMetadata;
        const usage = um ? {
            inputTokens: Number(um.promptTokenCount || 0),
            outputTokens: Number(um.candidatesTokenCount || 0),
            totalTokens: Number(um.totalTokenCount || ((um.promptTokenCount || 0) + (um.candidatesTokenCount || 0))),
        } : null;
        return { text, toolCalls, rawParts: parts, stopReason: res.candidates?.[0]?.finishReason, usage };
    }

    async *_streamApi(messages, model) {
        const stream = await this.client.models.generateContentStream(this._buildRequest(messages, model));

        for await (const chunk of stream) {
            const text = chunk.text;
            if (text) yield text;
        }
    }
}

module.exports = GeminiModel;
