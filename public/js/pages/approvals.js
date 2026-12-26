import { $ } from '../services/api.js';
import { initApp } from '../core/app.js';
import { refreshApprovals } from '../components/approvals.js';

initApp();

$('refreshApprovalsBtn')?.addEventListener('click', refreshApprovals);
refreshApprovals();
