'use strict';

/**
 * Built-in Web Search & Webpage Reader tools for HAN Autonomous.
 * Search provider priority (auto-fallback, zero extra dependencies):
 *   1. Tavily Search API  (if TAVILY_API_KEY is set in .env)
 *   2. Brave Search API   (if BRAVE_SEARCH_API_KEY is set in .env)
 *   3. Gemini Live Google Search Grounding (uses existing gemini-api-key in config.json — works reliably in ID)
 *   4. Wikipedia OpenSearch + DuckDuckGo fallback (safe try/catch for ISP-blocked regions)
 */
const { GoogleGenAI } = require('@google/genai');
const { loadConfig } = require('../utils/config');

const DEFAULT_TIMEOUT_MS = 12000;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const APP_USER_AGENT = 'Veril-Agent/2.0 (Node.js; +https://github.com/MuhRaihan001/veril-agent)';

function decodeEntities(str) {
    return String(str || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function stripTags(html) {
    return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        return await fetch(url, { ...opts, signal: ctrl.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function searchTavily(query, maxResults) {
    const res = await fetchWithTimeout('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            api_key: process.env.TAVILY_API_KEY,
            query,
            max_results: maxResults,
            search_depth: 'basic',
        }),
    });
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data = await res.json();
    return {
        provider: 'tavily',
        results: (data.results || []).slice(0, maxResults).map(r => ({
            title: r.title || '',
            url: r.url || '',
            snippet: r.content || '',
        })),
    };
}

async function searchBrave(query, maxResults) {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
    const res = await fetchWithTimeout(url, {
        headers: {
            'Accept': 'application/json',
            'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY,
        },
    });
    if (!res.ok) throw new Error(`Brave Search HTTP ${res.status}`);
    const data = await res.json();
    return {
        provider: 'brave',
        results: (data.web?.results || []).slice(0, maxResults).map(r => ({
            title: r.title || '',
            url: r.url || '',
            snippet: r.description || '',
        })),
    };
}

async function searchGeminiGoogle(query, maxResults) {
    const cfg = loadConfig();
    const apiKey = cfg['gemini-api-key'] || process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('No Gemini API key configured for Google Search grounding');

    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `Search the live web and provide concise, factual, up-to-date findings for: "${query}"`,
        config: {
            tools: [{ googleSearch: {} }],
        },
    });

    const summary = res.text || '';
    const meta = res.candidates?.[0]?.groundingMetadata || {};
    const chunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
    const results = [];
    const seen = new Set();

    for (const ch of chunks) {
        const web = ch?.web;
        if (!web?.uri || seen.has(web.uri)) continue;
        seen.add(web.uri);
        results.push({
            title: web.title || web.uri,
            url: web.uri,
            snippet: '',
        });
        if (results.length >= maxResults) break;
    }

    return {
        provider: 'google-search',
        summary,
        searchQueries: meta.webSearchQueries || [query],
        results,
    };
}

async function searchGoogleNewsRss(query, maxResults) {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`;
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': APP_USER_AGENT } });
    if (!res.ok) throw new Error(`Google News RSS HTTP ${res.status}`);
    const xml = await res.text();
    const results = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/gi;
    const tag = (block, name) => {
        const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i'));
        return m ? stripTags(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')) : '';
    };
    let m;
    while ((m = itemRe.exec(xml)) !== null && results.length < maxResults) {
        const title = tag(m[1], 'title');
        const link = tag(m[1], 'link');
        const snippet = tag(m[1], 'description');
        const pubDate = tag(m[1], 'pubDate');
        if (title && link) {
            results.push({ title, url: link, snippet, ...(pubDate ? { pubDate } : {}) });
        }
    }
    return { provider: 'google-news', results };
}

async function searchWikipedia(query, maxResults) {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${maxResults}&format=json`;
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': APP_USER_AGENT } });
    if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
    const data = await res.json();
    return {
        provider: 'wikipedia',
        results: (data.query?.search || []).map(item => ({
            title: item.title || '',
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || '').replace(/ /g, '_'))}`,
            snippet: stripTags(item.snippet || ''),
        })),
    };
}

async function performWebSearch(query, maxResults = 6) {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) throw new Error('query is required');
    const limit = Math.min(Math.max(Number(maxResults) || 6, 1), 10);
    const errors = [];

    if (process.env.TAVILY_API_KEY) {
        try {
            const r = await searchTavily(cleanQuery, limit);
            return { query: cleanQuery, ...r, count: r.results.length };
        } catch (e) { errors.push(`tavily: ${e.message}`); }
    }

    if (process.env.BRAVE_SEARCH_API_KEY) {
        try {
            const r = await searchBrave(cleanQuery, limit);
            return { query: cleanQuery, ...r, count: r.results.length };
        } catch (e) { errors.push(`brave: ${e.message}`); }
    }

    try {
        const r = await searchGeminiGoogle(cleanQuery, limit);
        return { query: cleanQuery, ...r, count: r.results.length };
    } catch (e) { errors.push(`google-search: ${e.message}`); }

    // Free, unblocked parallel fallback: Google News RSS + Wikipedia Search
    const [gn, wp] = await Promise.allSettled([
        searchGoogleNewsRss(cleanQuery, Math.max(4, limit)),
        searchWikipedia(cleanQuery, Math.min(3, limit)),
    ]);
    const combined = [
        ...(gn.status === 'fulfilled' ? gn.value.results : []),
        ...(wp.status === 'fulfilled' ? wp.value.results : []),
    ].slice(0, limit);

    if (combined.length > 0) {
        return { query: cleanQuery, provider: 'google-news+wikipedia', results: combined, count: combined.length };
    }

    throw new Error(`All web search providers failed: ${errors.join(' | ')}`);
}

async function readWebPage(url, maxChars = 10000) {
    const parsed = new URL(String(url || '').trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http:// and https:// URLs are supported.');
    }
    const res = await fetchWithTimeout(parsed.toString(), {
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html,text/plain,application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${parsed.toString()}`);

    const raw = await res.text();
    const cleaned = raw
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');

    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : '';
    const text = stripTags(cleaned);
    const limit = Math.min(Math.max(Number(maxChars) || 10000, 500), 20000);

    return {
        url: parsed.toString(),
        title,
        length: text.length,
        content: text.length > limit ? text.slice(0, limit) + '… [truncated]' : text,
    };
}

function registerWebTools(registry) {
    registry.register({
        name: 'web_search',
        description: 'Search the live web (via Google Search grounding) for up-to-date information, news, releases, prices, weather, or documentation. Use ONLY when the user asks to search the web or needs current/live info.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query keywords' },
                maxResults: { type: 'number', description: 'Maximum source links to return (default 6, max 10)' },
            },
            required: ['query'],
        },
        handler: async ({ query, maxResults = 6 }) => performWebSearch(query, maxResults),
    });

    registry.register({
        name: 'web_read_page',
        description: 'Fetch and extract clean readable text from a webpage URL (useful after web_search when full article/documentation details are needed).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                url: { type: 'string', description: 'Full http:// or https:// URL to read' },
                maxChars: { type: 'number', description: 'Max characters to return (default 10000)' },
            },
            required: ['url'],
        },
        handler: async ({ url, maxChars = 10000 }) => readWebPage(url, maxChars),
    });
}

module.exports = { registerWebTools, performWebSearch, readWebPage };
