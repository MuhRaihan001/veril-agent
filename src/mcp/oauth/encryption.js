'use strict';

/**
 * AES-256-GCM authenticated encryption for OAuth tokens and client secrets.
 * Key is stored separately from config.json and data/*.json:
 *   1. process.env.HAN_ENCRYPTION_KEY (64-char hex or passphrase derived via scrypt)
 *   2. Dedicated key file at project root `.han-secret.key` (git-ignored, chmod 0600)
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { OAuthError } = require('./errors');

const DEFAULT_KEY_FILE = path.join(__dirname, '../../../.han-secret.key');
const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const KEY_LEN = 32;
const SCRYPT_SALT = 'veril-agent-oauth-v1';
const LEGACY_SCRYPT_SALT = 'han-autonomous-oauth-v1';

function deriveKey(raw, salt = SCRYPT_SALT) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
        return Buffer.from(trimmed, 'hex');
    }
    return crypto.scryptSync(trimmed, salt, KEY_LEN);
}

function getOrCreateKey({ keyFile = DEFAULT_KEY_FILE, envKey = process.env.HAN_ENCRYPTION_KEY, autoCreate = true, salt = SCRYPT_SALT } = {}) {
    if (envKey) {
        const key = deriveKey(envKey, salt);
        if (!key) throw new OAuthError('OAUTH_ENCRYPTION_KEY_ERROR', 'HAN_ENCRYPTION_KEY is empty.');
        return key;
    }

    if (fs.existsSync(keyFile)) {
        const raw = fs.readFileSync(keyFile, 'utf8').trim();
        const key = deriveKey(raw, salt);
        if (!key) {
            throw new OAuthError('OAUTH_ENCRYPTION_KEY_ERROR', `Key file ${path.basename(keyFile)} is empty or corrupt.`);
        }
        return key;
    }

    if (!autoCreate) {
        throw new OAuthError(
            'OAUTH_ENCRYPTION_KEY_ERROR',
            'Encryption key not found. Set HAN_ENCRYPTION_KEY or allow automatic .han-secret.key creation.'
        );
    }

    const generated = crypto.randomBytes(KEY_LEN);
    fs.writeFileSync(keyFile, generated.toString('hex') + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(keyFile, 0o600); } catch { /* Windows ignores POSIX chmod */ }
    return generated;
}

function encryptJson(value, keyOpts = {}) {
    const key = getOrCreateKey(keyOpts);
    const iv = crypto.randomBytes(IV_LEN);
    const cipher = crypto.createCipheriv(ALGO, key, iv);
    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
        v: 1,
        alg: ALGO,
        iv: iv.toString('base64'),
        tag: authTag.toString('base64'),
        data: encrypted.toString('base64'),
    };
}

function _decryptWithKey(envelope, key) {
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.data, 'base64');
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
}

function decryptJson(envelope, keyOpts = {}) {
    if (!envelope || typeof envelope !== 'object' || !envelope.iv || !envelope.tag || !envelope.data) {
        throw new OAuthError('OAUTH_ENCRYPTION_KEY_ERROR', 'Encrypted credential envelope is malformed.');
    }
    const key = getOrCreateKey({ ...keyOpts, autoCreate: false, salt: SCRYPT_SALT });
    try {
        return _decryptWithKey(envelope, key);
    } catch (err) {
        // Backward-compatible fallback for passphrases encrypted with the legacy salt
        try {
            const legacyKey = getOrCreateKey({ ...keyOpts, autoCreate: false, salt: LEGACY_SCRYPT_SALT });
            return _decryptWithKey(envelope, legacyKey);
        } catch {
            throw new OAuthError(
                'OAUTH_ENCRYPTION_KEY_ERROR',
                `Failed to decrypt credentials (wrong key or tampered data): ${err.message}`
            );
        }
    }
}

module.exports = {
    encryptJson,
    decryptJson,
    getOrCreateKey,
    deriveKey,
    DEFAULT_KEY_FILE,
};
