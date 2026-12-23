const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadConfig } = require('../agents/utils/config');

const DATA_DIR = path.join(__dirname, '../../data');
const APPROVALS_FILE = path.join(DATA_DIR, 'approvals.json');
const AUDIT_LOG_FILE = path.join(__dirname, '../../.agent-audit.log');

const SHELL_BLOCKLIST = [
    /\brm\s+-rf\b/i,
    /\bformat\s+[a-z]:/i,
    /\bdel\s+\/[sq]/i,
    /\brd\s+\/[sq]/i,
    /\brmdir\s+\/[sq]/i,
    /\bdiskpart\b/i,
    /\bcacls\b/i,
    /\bicacls\b/i,
    /\bnet\s+user\b/i,
    /\bshutdown\b/i,
    /\breg\s+(delete|add)\b/i,
    /\bsfc\s+\/scannow\b/i,
];

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function writeAudit(entry) {
    try {
        const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
        fs.appendFileSync(AUDIT_LOG_FILE, line, 'utf8');
    } catch { /* non-fatal */ }
}

function readApprovals() {
    ensureDataDir();
    if (!fs.existsSync(APPROVALS_FILE)) return [];
    try {
        return JSON.parse(fs.readFileSync(APPROVALS_FILE, 'utf8'));
    } catch {
        return [];
    }
}

function saveApprovals(list) {
    ensureDataDir();
    fs.writeFileSync(APPROVALS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function isCommandBlocked(cmd) {
    return SHELL_BLOCKLIST.some(re => re.test(String(cmd || '')));
}

/**
 * Determine whether a tool call is allowed to run automatically,
 * blocked outright, or queued for human approval.
 */
function evaluatePolicy({ tool, args, autonomous = false }) {
    const cfg = loadConfig();
    const policy = cfg.autonomous?.policy || {};
    const autoApproveWrites = Boolean(policy.autoApproveWrites);
    const allowedTools = Array.isArray(policy.autoApproveTools) ? policy.autoApproveTools : [];
    const blockedTools = Array.isArray(policy.blockedTools) ? policy.blockedTools : [];

    if (blockedTools.includes(tool.name)) {
        return { decision: 'deny', reason: `Tool "${tool.name}" is explicitly blocked by policy.` };
    }

    if (tool.name === 'run_shell' && isCommandBlocked(args?.command)) {
        return { decision: 'deny', reason: `Shell command matched safety blocklist: ${args?.command}` };
    }

    const risk = typeof tool.resolveRiskLevel === 'function'
        ? tool.resolveRiskLevel(args)
        : (tool.riskLevel || 'write');

    if (risk === 'read' || allowedTools.includes(tool.name)) {
        return { decision: 'allow', risk };
    }

    if (risk === 'write' && (!autonomous || autoApproveWrites)) {
        return { decision: 'allow', risk };
    }

    return {
        decision: 'require_approval',
        risk,
        reason: `Tool "${tool.name}" has risk level "${risk}" and requires human approval in autonomous mode.`,
    };
}

function queueApproval({ toolName, args, source = 'autonomous', reason = '', goal = '' }) {
    const list = readApprovals();
    const record = {
        id: `apr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        toolName,
        args,
        source,
        reason,
        goal: String(goal || '').slice(0, 1000),
        status: 'pending',
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        result: null,
    };
    list.unshift(record);
    saveApprovals(list.slice(0, 200));
    writeAudit({ event: 'approval_queued', approvalId: record.id, toolName, source, reason });
    return record;
}

function listApprovals(statusFilter = null) {
    const list = readApprovals();
    return statusFilter ? list.filter(a => a.status === statusFilter) : list;
}

function getApproval(id) {
    return readApprovals().find(a => a.id === id) || null;
}

function updateApproval(id, patch) {
    const list = readApprovals();
    const idx = list.findIndex(a => a.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...patch };
    saveApprovals(list);
    return list[idx];
}

module.exports = {
    evaluatePolicy,
    queueApproval,
    listApprovals,
    getApproval,
    updateApproval,
    isCommandBlocked,
    writeAudit,
    AUDIT_LOG_FILE,
};
