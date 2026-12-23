'use strict';

/**
 * Encrypted, multi-account OAuth token & client-credential store.
 * Separated completely from config.json and git-ignored under data/.
 * Each account is isolated under key `${providerId}::${accountId}`.
 */
const fs = require('fs');
const path = require('path');
const { encryptJson, decryptJson } = require('./encryption');

const DATA_DIR = path.join(__dirname, '../../../data');
const DEFAULT_TOKENS_FILE = path.join(DATA_DIR, 'oauth-tokens.enc.json');
const DEFAULT_CLIENTS_FILE = path.join(DATA_DIR, 'oauth-clients.enc.json');

function makeKey(providerId, accountId = 'default') {
    const p = String(providerId || '').trim().toLowerCase();
    const a = String(accountId || 'default').trim();
    if (!p) throw new Error('providerId is required');
    if (!a) throw new Error('accountId is required');
    return `${p}::${a}`;
}

class EncryptedStore {
    constructor(filePath, keyOpts = {}) {
        this.filePath = filePath;
        this.keyOpts = keyOpts;
    }

    _ensureDir() {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    }

    readAll() {
        if (!fs.existsSync(this.filePath)) return {};
        const raw = fs.readFileSync(this.filePath, 'utf8').trim();
        if (!raw) return {};
        const envelope = JSON.parse(raw);
        const data = decryptJson(envelope, this.keyOpts);
        return data && typeof data === 'object' ? data : {};
    }

    writeAll(obj) {
        this._ensureDir();
        const envelope = encryptJson(obj, this.keyOpts);
        const tmp = `${this.filePath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, this.filePath);
    }
}

class TokenStore {
    constructor({ tokensFile = DEFAULT_TOKENS_FILE, clientsFile = DEFAULT_CLIENTS_FILE, keyOpts = {} } = {}) {
        this.tokens = new EncryptedStore(tokensFile, keyOpts);
        this.clients = new EncryptedStore(clientsFile, keyOpts);
    }

    // ─── Tokens (Multi-Account Isolated) ────────────────────────────────────

    saveToken(providerId, accountId = 'default', tokenData = {}) {
        const key = makeKey(providerId, accountId);
        const all = this.tokens.readAll();
        const prev = all[key] || {};
        const now = Date.now();
        const expiresIn = Number(tokenData.expires_in ?? tokenData.expiresIn);
        const expiresAt = tokenData.expiresAt
            ? Number(tokenData.expiresAt)
            : (Number.isFinite(expiresIn) && expiresIn > 0 ? now + expiresIn * 1000 : prev.expiresAt || null);

        const record = {
            providerId: String(providerId).toLowerCase(),
            accountId: String(accountId || 'default'),
            label: tokenData.label || prev.label || accountId || 'default',
            accessToken: tokenData.access_token || tokenData.accessToken || prev.accessToken || '',
            refreshToken: tokenData.refresh_token || tokenData.refreshToken || prev.refreshToken || '',
            tokenType: tokenData.token_type || tokenData.tokenType || prev.tokenType || 'Bearer',
            scope: tokenData.scope !== undefined ? String(tokenData.scope) : (prev.scope || ''),
            expiresAt,
            obtainedAt: prev.obtainedAt || now,
            updatedAt: now,
            status: tokenData.status || 'connected',
            lastError: tokenData.lastError ?? null,
            accountInfo: tokenData.accountInfo || prev.accountInfo || null,
            mcpServerName: tokenData.mcpServerName || prev.mcpServerName || null,
        };

        all[key] = record;
        this.tokens.writeAll(all);
        return this.toPublicRecord(record);
    }

    getToken(providerId, accountId = 'default') {
        const key = makeKey(providerId, accountId);
        const all = this.tokens.readAll();
        return all[key] || null;
    }

    updateTokenStatus(providerId, accountId = 'default', { status, lastError = null }) {
        const key = makeKey(providerId, accountId);
        const all = this.tokens.readAll();
        if (!all[key]) return null;
        all[key] = {
            ...all[key],
            status,
            lastError,
            updatedAt: Date.now(),
        };
        this.tokens.writeAll(all);
        return this.toPublicRecord(all[key]);
    }

    deleteToken(providerId, accountId = 'default') {
        const key = makeKey(providerId, accountId);
        const all = this.tokens.readAll();
        if (!all[key]) return false;
        delete all[key];
        this.tokens.writeAll(all);
        return true;
    }

    /** Safe metadata for UI/CLI — NEVER exposes accessToken or refreshToken. */
    toPublicRecord(rec) {
        if (!rec) return null;
        const now = Date.now();
        const expiresInSec = rec.expiresAt ? Math.floor((rec.expiresAt - now) / 1000) : null;
        const expired = rec.expiresAt ? now >= rec.expiresAt : false;
        return {
            providerId: rec.providerId,
            accountId: rec.accountId,
            label: rec.label || rec.accountId,
            tokenType: rec.tokenType || 'Bearer',
            scopes: rec.scope ? rec.scope.split(/[\s,]+/).filter(Boolean) : [],
            scope: rec.scope || '',
            expiresAt: rec.expiresAt ? new Date(rec.expiresAt).toISOString() : null,
            expiresInSec,
            expired,
            hasAccessToken: Boolean(rec.accessToken),
            hasRefreshToken: Boolean(rec.refreshToken),
            status: rec.status || (expired && !rec.refreshToken ? 'expired' : 'connected'),
            lastError: rec.lastError || null,
            accountInfo: rec.accountInfo || null,
            mcpServerName: rec.mcpServerName || null,
            updatedAt: rec.updatedAt ? new Date(rec.updatedAt).toISOString() : null,
        };
    }

    listPublic(providerId = null) {
        const all = this.tokens.readAll();
        const filter = providerId ? String(providerId).toLowerCase() : null;
        return Object.values(all)
            .filter(r => !filter || r.providerId === filter)
            .map(r => this.toPublicRecord(r));
    }

    // ─── Client Credentials (Encrypted & Separated from config.json) ────────

    saveClientConfig(providerId, cfg = {}) {
        const p = String(providerId || '').trim().toLowerCase();
        if (!p) throw new Error('providerId is required');
        const all = this.clients.readAll();
        const prev = all[p] || {};
        const next = {
            providerId: p,
            clientId: cfg.clientId !== undefined ? String(cfg.clientId).trim() : (prev.clientId || ''),
            clientSecret: (cfg.clientSecret !== undefined && !String(cfg.clientSecret).includes('••••'))
                ? String(cfg.clientSecret).trim()
                : (prev.clientSecret || ''),
            redirectUri: cfg.redirectUri !== undefined ? String(cfg.redirectUri).trim() : (prev.redirectUri || ''),
            scopes: Array.isArray(cfg.scopes)
                ? cfg.scopes.map(s => String(s).trim()).filter(Boolean)
                : (typeof cfg.scopes === 'string'
                    ? cfg.scopes.split(/[\s,]+/).filter(Boolean)
                    : (prev.scopes || null)),
            authorizationUrl: cfg.authorizationUrl !== undefined ? String(cfg.authorizationUrl).trim() : (prev.authorizationUrl || ''),
            tokenUrl: cfg.tokenUrl !== undefined ? String(cfg.tokenUrl).trim() : (prev.tokenUrl || ''),
            mcpUrl: cfg.mcpUrl !== undefined ? String(cfg.mcpUrl).trim() : (prev.mcpUrl || ''),
            updatedAt: Date.now(),
        };
        all[p] = next;
        this.clients.writeAll(all);
        return this.toPublicClient(next);
    }

    getClientConfig(providerId) {
        const p = String(providerId || '').trim().toLowerCase();
        return this.clients.readAll()[p] || null;
    }

    toPublicClient(c) {
        if (!c) return null;
        return {
            providerId: c.providerId,
            clientId: c.clientId || '',
            hasClientSecret: Boolean(c.clientSecret),
            redirectUri: c.redirectUri || '',
            scopes: c.scopes || null,
            authorizationUrl: c.authorizationUrl || '',
            tokenUrl: c.tokenUrl || '',
            mcpUrl: c.mcpUrl || '',
            updatedAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : null,
        };
    }

    listPublicClients() {
        const all = this.clients.readAll();
        return Object.values(all).map(c => this.toPublicClient(c));
    }
}

module.exports = { TokenStore, EncryptedStore, makeKey, DEFAULT_TOKENS_FILE, DEFAULT_CLIENTS_FILE };
