import { $, escapeHtml, api } from '../services/api.js';
import { pushEvent } from '../core/state.js';

let customApprovalHandler = null;

export function setApprovalHandler(fn) {
  customApprovalHandler = fn;
}

export function buildClientDiffFromTool(toolName, args) {
  if (!args) return null;
  if (toolName === 'edit_file' && typeof args.target === 'string' && typeof args.replacement === 'string') {
    const delLines = args.target.replace(/\r\n/g, '\n').split('\n');
    const addLines = args.replacement.replace(/\r\n/g, '\n').split('\n');
    const lines = [
      ...delLines.map(t => ({ type: 'del', text: t })),
      ...addLines.map(t => ({ type: 'add', text: t })),
    ];
    return {
      filePath: args.filePath || args.path || '',
      isNewFile: false,
      added: addLines.length,
      removed: delLines.length,
      truncated: lines.length > 100,
      lines: lines.slice(0, 100),
    };
  }
  if (toolName === 'write_file' && typeof args.content === 'string') {
    const addLines = args.content.replace(/\r\n/g, '\n').split('\n');
    return {
      filePath: args.filePath || args.path || '',
      isNewFile: true,
      added: addLines.length,
      removed: 0,
      truncated: addLines.length > 80,
      lines: addLines.slice(0, 80).map(t => ({ type: 'add', text: t })),
    };
  }
  return null;
}

export function renderDiffPreviewHtml(diff) {
  if (!diff || !Array.isArray(diff.lines) || !diff.lines.length) return '';
  const fileLabel = escapeHtml(diff.filePath || 'file');
  const newBadge = diff.isNewFile ? '<span class="badge ok">New</span>' : '';
  const rows = diff.lines.map(l => {
    const prefix = l.type === 'add' ? '+ ' : (l.type === 'del' ? '- ' : '  ');
    return `<div class="diff-line ${escapeHtml(l.type)}">${prefix}${escapeHtml(l.text)}</div>`;
  }).join('');
  const truncNote = diff.truncated ? '<div class="diff-line ctx">… diff truncated …</div>' : '';
  return `
    <div class="diff-box">
      <div class="diff-head">
        <span class="truncate" title="${fileLabel}">${fileLabel}</span>
        <span class="diff-stats">
          ${newBadge}
          ${diff.added ? `<span class="text-success">+${diff.added}</span>` : ''}
          ${diff.removed ? `<span class="text-danger">-${diff.removed}</span>` : ''}
        </span>
      </div>
      <div class="diff-body">${rows}${truncNote}</div>
    </div>`;
}

export function renderApprovalCard(a) {
  const diffHtml = a.diff ? renderDiffPreviewHtml(a.diff) : `<pre>${escapeHtml(JSON.stringify(a.args, null, 2))}</pre>`;
  return `
    <div class="approval-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <strong class="mono" style="font-size:12px;color:var(--warning);">${escapeHtml(a.toolName)}</strong>
        <span class="badge warn">${escapeHtml(a.status)}</span>
      </div>
      <div class="list-item-sub">${escapeHtml(a.source)} · ${new Date(a.createdAt).toLocaleTimeString('id-ID', { hour12: false })}</div>
      ${diffHtml}
      ${a.status === 'pending' ? `
        <div style="display:flex;gap:6px;">
          <button class="btn sm primary" data-apr="${escapeHtml(a.id)}" data-act="approve">Approve &amp; Run</button>
          <button class="btn sm danger" data-apr="${escapeHtml(a.id)}" data-act="reject">Reject</button>
        </div>` : ''}
    </div>`;
}

export function bindApprovalButtons(container, onDone = null) {
  if (!container) return;
  container.querySelectorAll('[data-apr]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.apr;
      const act = btn.dataset.act;
      const parentActions = btn.parentElement;
      if (parentActions) {
        parentActions.querySelectorAll('[data-apr]').forEach(b => { b.disabled = true; });
      } else {
        btn.disabled = true;
      }
      btn.textContent = act === 'approve' ? 'Running…' : 'Rejecting…';

      if (typeof customApprovalHandler === 'function') {
        await customApprovalHandler({ id, act, btn });
        return;
      }

      try {
        const res = await api('POST', `/api/approvals/${encodeURIComponent(id)}/${act}`, {});
        pushEvent(`Approval ${res.approval.toolName} → ${res.approval.status}`, res.approval.status.includes('fail') ? 'err' : 'info');
      } catch (err) {
        pushEvent(`Approval error: ${err.message}`, 'err');
      }
      await refreshApprovals();
      if (typeof onDone === 'function') onDone();
    });
  });
}

export async function refreshApprovals() {
  try {
    const [pendingData, allData] = await Promise.all([
      api('GET', '/api/approvals?status=pending'),
      api('GET', '/api/approvals'),
    ]);
    const pending = pendingData.approvals || [];
    const all = allData.approvals || [];

    if ($('navApprovalBadge')) {
      $('navApprovalBadge').textContent = String(pending.length);
      $('navApprovalBadge').className = pending.length ? 'nav-badge warn' : 'nav-badge';
    }
    if ($('approvalTopBtn')) {
      $('approvalTopBtn').style.display = pending.length ? 'inline-flex' : 'none';
      if ($('approvalTopCount')) $('approvalTopCount').textContent = String(pending.length);
    }
    if ($('inspApprovalsWrap')) {
      $('inspApprovalsWrap').style.display = pending.length ? 'block' : 'none';
      if ($('inspAprCount')) $('inspAprCount').textContent = String(pending.length);
      if ($('inspApprovalsList')) {
        $('inspApprovalsList').innerHTML = pending.map(renderApprovalCard).join('');
        bindApprovalButtons($('inspApprovalsList'));
      }
    }
    const pageList = $('approvalsPageList') || $('approvalsList');
    if (pageList) {
      pageList.innerHTML = all.length
        ? all.map(renderApprovalCard).join('')
        : '<div class="empty-state">No approvals recorded yet.</div>';
      bindApprovalButtons(pageList);
    }
    return { pending, all };
  } catch { return { pending: [], all: [] }; }
}
