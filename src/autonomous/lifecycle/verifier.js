'use strict';

/**
 * Dedicated Execution Verification Stage for Veril Autonomous.
 * Ensures a task is NEVER marked COMPLETED merely because the LLM returned text
 * or a tool call did not throw. Evaluates subtasks, expected output artifacts,
 * tool results, pending approvals, and response substance.
 */
const fs = require('fs');
const path = require('path');

const VERDICTS = Object.freeze({
    PASS: 'PASS',
    PARTIAL: 'PARTIAL',
    FAIL: 'FAIL',
    NEEDS_REVIEW: 'NEEDS_REVIEW',
});

const INCOMPLETE_RESPONSE_RE = /\[Reached maxSteps|\bunable to complete\b|\bcould not complete\b|\bfailed to execute\b/i;

function verifyExpectedFile(filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
        return { path: filePath, resolved, exists: false, valid: false, reason: 'File does not exist' };
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
        return { path: filePath, resolved, exists: true, valid: true, bytes: 0, note: 'directory' };
    }
    if (stat.size === 0) {
        return { path: filePath, resolved, exists: true, valid: false, bytes: 0, reason: 'File is empty (0 bytes)' };
    }
    if (/\.json$/i.test(resolved)) {
        try {
            JSON.parse(fs.readFileSync(resolved, 'utf8'));
        } catch (err) {
            return { path: filePath, resolved, exists: true, valid: false, bytes: stat.size, reason: `Invalid JSON: ${err.message}` };
        }
    }
    return { path: filePath, resolved, exists: true, valid: true, bytes: stat.size };
}

/**
 * Evaluate a task's execution outcome and return a structured verification report.
 */
function verifyTaskExecution(task, executionResult = {}) {
    const checks = [];
    const missingOutputs = [];

    // 1. Pending approvals check
    const pendingApprovals = Array.isArray(task.pendingApprovals) ? task.pendingApprovals : [];
    const hasPendingApproval = pendingApprovals.length > 0 || task.approvalStatus === 'pending';
    checks.push({
        name: 'approvals_resolved',
        passed: !hasPendingApproval,
        detail: hasPendingApproval ? `${pendingApprovals.length} pending approval(s) remain` : 'No blocking approvals',
    });

    // 2. Subtasks completeness check
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const completedSubtasks = subtasks.filter(s => s.status === 'COMPLETED').length;
    const failedSubtasks = subtasks.filter(s => s.status === 'FAILED').length;
    const allSubtasksDone = subtasks.length === 0 || (completedSubtasks === subtasks.length && failedSubtasks === 0);
    checks.push({
        name: 'subtasks_complete',
        passed: allSubtasksDone,
        detail: subtasks.length
            ? `${completedSubtasks}/${subtasks.length} subtasks completed (${failedSubtasks} failed)`
            : 'Single-stage execution',
    });

    // 3. Substantive output check
    const responseText = String(executionResult.response ?? task.response ?? '').trim();
    const hasResponse = responseText.length > 0 && !INCOMPLETE_RESPONSE_RE.test(responseText);
    checks.push({
        name: 'substantive_response',
        passed: hasResponse,
        detail: !responseText
            ? 'Empty response'
            : (INCOMPLETE_RESPONSE_RE.test(responseText) ? 'Response indicates incomplete execution' : `Response present (${responseText.length} chars)`),
    });

    // 4. Tool execution errors check
    const toolRuns = Array.isArray(executionResult.toolRuns)
        ? executionResult.toolRuns
        : (Array.isArray(task.toolRuns) ? task.toolRuns : []);
    const unresolvedToolErrors = toolRuns.filter(t => t && t.ok === false && !t.pendingApproval && !t.declined);
    checks.push({
        name: 'no_unresolved_tool_errors',
        passed: unresolvedToolErrors.length === 0,
        detail: unresolvedToolErrors.length
            ? `${unresolvedToolErrors.length} tool error(s): ${unresolvedToolErrors.map(t => t.name).join(', ')}`
            : `${toolRuns.length} tool run(s) clean`,
    });

    // 5. Expected output artifacts check
    const expectedOutputs = [
        ...(Array.isArray(task.expectedOutputs) ? task.expectedOutputs : []),
        ...subtasks.flatMap(s => (Array.isArray(s.expectedOutputs) ? s.expectedOutputs : [])),
    ];
    const uniqueExpected = [...new Set(expectedOutputs.filter(Boolean))];
    const artifactResults = uniqueExpected.map(verifyExpectedFile);
    for (const a of artifactResults) {
        if (!a.valid) missingOutputs.push(`${a.path} (${a.reason})`);
    }
    if (uniqueExpected.length > 0) {
        checks.push({
            name: 'expected_outputs_valid',
            passed: missingOutputs.length === 0,
            detail: missingOutputs.length
                ? `Missing/invalid outputs: ${missingOutputs.join(', ')}`
                : `All ${uniqueExpected.length} expected output(s) verified`,
        });
    }

    // Determine final verdict
    let verdict = VERDICTS.PASS;
    if (hasPendingApproval) {
        verdict = VERDICTS.NEEDS_REVIEW;
    } else if (missingOutputs.length > 0 || (!hasResponse && completedSubtasks === 0) || (failedSubtasks > 0 && completedSubtasks === 0)) {
        verdict = VERDICTS.FAIL;
    } else if (!allSubtasksDone || unresolvedToolErrors.length > 0 || !hasResponse) {
        verdict = completedSubtasks > 0 ? VERDICTS.PARTIAL : VERDICTS.FAIL;
    }

    const passedCount = checks.filter(c => c.passed).length;
    const score = checks.length ? Number((passedCount / checks.length).toFixed(2)) : 1;

    return {
        verdict,
        score,
        verifiedAt: new Date().toISOString(),
        checks,
        missingOutputs,
        summary: checks.filter(c => !c.passed).map(c => c.detail).join('; ') || 'All verification checks passed.',
    };
}

module.exports = {
    VERDICTS,
    verifyExpectedFile,
    verifyTaskExecution,
};
