const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '../../data');
const MEMORY_FILE = path.join(DATA_DIR, 'memory.json');
const MAX_MEMORIES = 500;

function ensureStore() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(MEMORY_FILE)) {
        fs.writeFileSync(MEMORY_FILE, '[]', 'utf8');
    }
}

function loadAll() {
    ensureStore();
    try {
        const parsed = JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveAll(items) {
    ensureStore();
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(items.slice(0, MAX_MEMORIES), null, 2), 'utf8');
}

function remember({ key = '', content, tags = [], source = 'agent' }) {
    if (!content || !String(content).trim()) {
        throw new Error('Memory content is required.');
    }
    const items = loadAll();
    const now = new Date().toISOString();
    const cleanKey = String(key || '').trim();
    const cleanTags = Array.isArray(tags) ? tags.map(t => String(t).toLowerCase().trim()).filter(Boolean) : [];

    // Update existing memory if key matches
    if (cleanKey) {
        const existingIdx = items.findIndex(m => m.key === cleanKey);
        if (existingIdx !== -1) {
            items[existingIdx] = {
                ...items[existingIdx],
                content: String(content).trim(),
                tags: cleanTags.length ? cleanTags : items[existingIdx].tags,
                source,
                updatedAt: now,
            };
            saveAll(items);
            return items[existingIdx];
        }
    }

    const entry = {
        id: `mem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        key: cleanKey || null,
        content: String(content).trim(),
        tags: cleanTags,
        source,
        createdAt: now,
        updatedAt: now,
    };
    items.unshift(entry);
    saveAll(items);
    return entry;
}

function recall(query = '', limit = 10) {
    const items = loadAll();
    const q = String(query || '').toLowerCase().trim();
    if (!q) return items.slice(0, limit);

    const terms = q.split(/\s+/).filter(Boolean);
    const scored = items
        .map(item => {
            const haystack = `${item.key || ''} ${item.content} ${(item.tags || []).join(' ')}`.toLowerCase();
            let score = 0;
            for (const t of terms) {
                if (haystack.includes(t)) score += 1;
                if (item.key && item.key.toLowerCase().includes(t)) score += 2;
                if ((item.tags || []).includes(t)) score += 2;
            }
            return { item, score };
        })
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map(x => x.item);
}

function listMemories(limit = 30) {
    return loadAll().slice(0, limit);
}

function forget(id) {
    const items = loadAll();
    const next = items.filter(m => m.id !== id && m.key !== id);
    if (next.length === items.length) return false;
    saveAll(next);
    return true;
}

function getMemoryContextString(limit = 8) {
    const recent = listMemories(limit);
    if (recent.length === 0) return '';
    return recent
        .map(m => `- ${m.key ? `[${m.key}] ` : ''}${m.content}`)
        .join('\n');
}

module.exports = {
    remember,
    recall,
    listMemories,
    forget,
    getMemoryContextString,
    MEMORY_FILE,
};
