'use strict';

/**
 * Daily Token Usage, Cost Estimator, and Budget Guardrail for Veril Agent.
 * Persists daily aggregates to `data/usage.json`.
 */
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../agents/utils/config');

const DATA_DIR = path.join(__dirname, '../../data');
const USAGE_FILE = path.join(DATA_DIR, 'usage.json');

// Approximate USD per 1M tokens [input, output]
const MODEL_PRICING_PER_1M = [
    { match: /gemini-2\.5-pro/i, input: 1.25, output: 10.0 },
    { match: /gemini-2\.5-flash/i, input: 0.15, output: 0.6 },
    { match: /gemini-2\.0-flash/i, input: 0.1, output: 0.4 },
    { match: /gemini/i, input: 0.15, output: 0.6 },
    { match: /claude-opus/i, input: 15.0, output: 75.0 },
    { match: /claude-sonnet/i, input: 3.0, output: 15.0 },
    { match: /claude-haiku/i, input: 0.8, output: 4.0 },
    { match: /claude/i, input: 3.0, output: 15.0 },
    { match: /gpt-4o-mini/i, input: 0.15, output: 0.6 },
    { match: /gpt-4o/i, input: 2.5, output: 10.0 },
    { match: /gpt-4\.1-mini/i, input: 0.4, output: 1.6 },
    { match: /gpt-4\.1/i, input: 2.0, output: 8.0 },
    { match: /o3-mini|o4-mini/i, input: 1.1, output: 4.4 },
    { match: /openai|gpt/i, input: 1.0, output: 4.0 },
];

function localDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function estimateCostUsd(provider, model, inputTokens = 0, outputTokens = 0, isLocal = false) {
    if (isLocal || provider === 'local' || provider === 'ollama') return 0;
    const key = `${provider || ''} ${model || ''}`;
    const entry = MODEL_PRICING_PER_1M.find(p => p.match.test(key));
    if (!entry) return 0;
    const cost = ((Number(inputTokens) || 0) / 1_000_000) * entry.input
        + ((Number(outputTokens) || 0) / 1_000_000) * entry.output;
    return Number(cost.toFixed(6));
}

function readStore(filePath = USAGE_FILE) {
    try {
        if (!fs.existsSync(filePath)) return { days: {} };
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return parsed && typeof parsed === 'object' && parsed.days ? parsed : { days: {} };
    } catch {
        return { days: {} };
    }
}

function writeStore(store, filePath = USAGE_FILE) {
    try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        // Keep last 90 days only
        const keys = Object.keys(store.days || {}).sort();
        if (keys.length > 90) {
            for (const old of keys.slice(0, keys.length - 90)) {
                delete store.days[old];
            }
        }
        const tmp = `${filePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
        try {
            fs.renameSync(tmp, filePath);
        } catch {
            fs.writeFileSync(filePath, JSON.stringify(store, null, 2), 'utf8');
            try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        }
    } catch { /* non-fatal */ }
}

function emptyDay(dateKey) {
    return {
        date: dateKey,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        byProvider: {},
    };
}

function recordUsage({ provider = 'unknown', model = 'unknown', inputTokens = 0, outputTokens = 0, totalTokens = null, isLocal = false, filePath = USAGE_FILE } = {}) {
    const inTok = Math.max(0, Math.floor(Number(inputTokens) || 0));
    const outTok = Math.max(0, Math.floor(Number(outputTokens) || 0));
    const totTok = totalTokens !== null && totalTokens !== undefined
        ? Math.max(inTok + outTok, Math.floor(Number(totalTokens) || 0))
        : inTok + outTok;

    const cost = estimateCostUsd(provider, model, inTok, outTok, isLocal);
    const store = readStore(filePath);
    const key = localDateKey();
    const day = store.days[key] || emptyDay(key);

    day.calls += 1;
    day.inputTokens += inTok;
    day.outputTokens += outTok;
    day.totalTokens += totTok;
    day.estimatedCostUsd = Number((day.estimatedCostUsd + cost).toFixed(6));

    const pKey = String(provider || 'unknown').toLowerCase();
    if (!day.byProvider[pKey]) {
        day.byProvider[pKey] = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 };
    }
    const pRec = day.byProvider[pKey];
    pRec.calls += 1;
    pRec.inputTokens += inTok;
    pRec.outputTokens += outTok;
    pRec.totalTokens += totTok;
    pRec.estimatedCostUsd = Number((pRec.estimatedCostUsd + cost).toFixed(6));

    store.days[key] = day;
    writeStore(store, filePath);

    return { inputTokens: inTok, outputTokens: outTok, totalTokens: totTok, estimatedCostUsd: cost, today: day };
}

function getTodayUsage(filePath = USAGE_FILE) {
    const store = readStore(filePath);
    const key = localDateKey();
    return store.days[key] || emptyDay(key);
}

function checkBudget({ config = null, autonomous = false, filePath = USAGE_FILE } = {}) {
    const cfg = config || loadConfig();
    const budget = cfg.autonomous?.budget || {};
    const today = getTodayUsage(filePath);

    const enforce = autonomous
        ? budget.enforceInAutonomous !== false
        : Boolean(budget.enforceInInteractive);

    if (!enforce) {
        return { allowed: true, today, budget };
    }

    const maxTokens = Number(budget.dailyMaxTokens || 0);
    if (maxTokens > 0 && today.totalTokens >= maxTokens) {
        return {
            allowed: false,
            reason: `Daily token budget exceeded (${today.totalTokens.toLocaleString()} / ${maxTokens.toLocaleString()} tokens).`,
            today,
            budget,
        };
    }

    const maxCost = Number(budget.dailyMaxCostUsd || 0);
    if (maxCost > 0 && today.estimatedCostUsd >= maxCost) {
        return {
            allowed: false,
            reason: `Daily cost budget exceeded ($${today.estimatedCostUsd.toFixed(4)} / $${maxCost.toFixed(2)}).`,
            today,
            budget,
        };
    }

    return { allowed: true, today, budget };
}

function getUsageSummary(days = 7, filePath = USAGE_FILE) {
    const store = readStore(filePath);
    const todayKey = localDateKey();
    const today = store.days[todayKey] || emptyDay(todayKey);
    const recentKeys = Object.keys(store.days || {}).sort().slice(-Math.max(1, Number(days) || 7));
    const history = recentKeys.map(k => store.days[k]);
    let budget = {};
    try { budget = loadConfig().autonomous?.budget || {}; } catch { /* ignore */ }
    return { today, history, budget };
}

module.exports = {
    estimateCostUsd,
    recordUsage,
    getTodayUsage,
    checkBudget,
    getUsageSummary,
    localDateKey,
    USAGE_FILE,
};
