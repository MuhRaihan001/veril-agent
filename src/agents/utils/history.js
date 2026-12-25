class HistoryManager {
    constructor(options = {}) {
        this.histories  = {};   // jendela terbaru yang dikirim ke model
        this.full       = {};   // arsip lengkap (untuk disimpan ke disk dan replay)
        this.summaries  = {};

        this.recentWindow   = options.recentWindow   ?? 10;
        this.maxMsgChars    = options.maxMsgChars    ?? 800;
        this.maxTotalChars  = options.maxTotalChars  ?? 6000;
        this.maxSummaryChars= options.maxSummaryChars?? 800;

        this.enableSummary  = options.enableSummary  ?? true;
    }

    _strip(text) {
        return String(text ?? "")
            .replace(/\r\n/g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .replace(/[ \t]{2,}/g, " ")
            .trim();
    }

    _truncate(text, maxChars = this.maxMsgChars) {
        const s = this._strip(text);
        if (s.length <= maxChars) return s;

        const cut = s.slice(0, maxChars);

        const lastDot = cut.lastIndexOf(".");
        if (lastDot > maxChars * 0.6) {
            return cut.slice(0, lastDot + 1) + "…";
        }

        return cut + "…";
    }

    _estimateTokens(text) {
        if (!text) return 0;
        return Math.ceil(text.length / 4);
    }

    _buildSummary(messages) {
        const parts = [];

        for (const m of messages) {
            const content = this._truncate(m.content, 100);

            if (m.role === "user") {
                parts.push(`U:${content}`);
            } else {
                parts.push(`A:${content}`);
            }
        }

        return parts.join(" | ");
    }

    // Jika melebihi batas, yang dibuang adalah bagian TERLAMA (awal), bukan yang terbaru.
    _compressSummary(text) {
        let s = text
            .replace(/User:/g, "U:")
            .replace(/Assistant:/g, "A:")
            .replace(/\s+/g, " ")
            .trim();

        if (s.length <= this.maxSummaryChars) return s;

        s = s.slice(-this.maxSummaryChars);

        // Mulai dari batas entri berikutnya supaya tidak diawali potongan kata
        const boundary = s.indexOf(" | ");
        if (boundary !== -1 && boundary < this.maxSummaryChars * 0.3) {
            s = s.slice(boundary + 3);
        }
        return "…" + s;
    }

    _updateSummary(userId, newMessages) {
        const prevSummary = this.summaries[userId] ?? "";
        const newPart     = this._buildSummary(newMessages);

        const combined = prevSummary
            ? prevSummary + " | " + newPart
            : newPart;

        this.summaries[userId] = this._compressSummary(combined);
    }

    get(userId) {
        if (!this.histories[userId]) {
            this.histories[userId] = [];
        }
        return this.histories[userId];
    }

    /** Seluruh pesan percakapan ini, termasuk yang sudah keluar dari jendela konteks. */
    getFull(userId) {
        if (!this.full[userId]) {
            this.full[userId] = [];
        }
        return this.full[userId];
    }

    add(userId, role, content, ts = new Date().toISOString()) {
        const history = this.get(userId);
        const msg = { role, content: this._strip(content), ts };

        history.push(msg);
        this.getFull(userId).push({ ...msg });

        if (this.enableSummary && history.length > this.recentWindow) {
            const overflow = history.splice(
                0,
                history.length - this.recentWindow
            );

            this._updateSummary(userId, overflow);
        }
    }

    /**
     * Pulihkan percakapan tersimpan: arsip penuh diisi semua pesan,
     * jendela konteks hanya `recentWindow` pesan terakhir.
     */
    restore(userId, messages = [], summary = "") {
        const all = messages.map(m => ({
            role: m.role,
            content: this._strip(m.content),
            ts: m.ts || new Date().toISOString(),
        }));

        this.full[userId] = all.map(m => ({ ...m }));

        const keep  = this.enableSummary ? all.slice(-this.recentWindow) : all;
        const older = all.slice(0, all.length - keep.length);

        this.histories[userId] = keep;

        if (summary) {
            this.summaries[userId] = summary;
        } else {
            delete this.summaries[userId];
            if (older.length) this._updateSummary(userId, older);
        }
    }

    getForPrompt(userId, summaryRole = "system") {
        const history = this.get(userId);
        const summary = this.summaries[userId];

        let messages = history.map(m => ({
            role: m.role,
            content: this._truncate(m.content),
        }));

        let totalChars = messages.reduce(
            (sum, m) => sum + m.content.length,
            0
        );

        while (messages.length > 2 && totalChars > this.maxTotalChars) {
            const removed = messages.shift();
            totalChars -= removed.content.length;
        }

        if (!summary) return messages;

        const summaryMsg = {
            role: summaryRole,
            content: `[Summary]\n${summary}`,
        };

        return [summaryMsg, ...messages];
    }

    stats(userId) {
        const history = this.get(userId);
        const summary = this.summaries[userId] ?? "";

        const historyText = history.map(m => m.content).join(" ");
        const totalText   = summary + " " + historyText;

        return {
            userId,
            recentMessages : history.length,
            totalMessages  : this.getFull(userId).length,
            summaryChars   : summary.length,
            summaryTokens  : this._estimateTokens(summary),
            historyChars   : historyText.length,
            historyTokens  : this._estimateTokens(historyText),
            totalTokens    : this._estimateTokens(totalText),
        };
    }

    clear(userId) {
        this.histories[userId] = [];
        this.full[userId] = [];
        delete this.summaries[userId];
    }

    truncate(userId, keepCount = 0) {
        const all = this.getFull(userId);
        const n = Math.max(0, Math.min(all.length, Number(keepCount) || 0));
        const kept = all.slice(0, n);
        this.restore(userId, kept, "");
        return kept.length;
    }

    popLastTurn(userId) {
        const all = this.getFull(userId);
        let lastUserIdx = -1;
        for (let i = all.length - 1; i >= 0; i--) {
            if (all[i]?.role === "user") {
                lastUserIdx = i;
                break;
            }
        }
        if (lastUserIdx === -1) return null;
        const prompt = all[lastUserIdx].content;
        this.truncate(userId, lastUserIdx);
        return { prompt, index: lastUserIdx };
    }

    clearAll() {
        this.histories = {};
        this.full = {};
        this.summaries = {};
    }

    has(userId) {
        return !!this.histories[userId]?.length;
    }
}

module.exports = HistoryManager;
