import { vscode } from './vscodeApi.js';
import { hideProgressOverlay, resetProgressOverlay, updateProgressOverlay } from './progressOverlay.js';
import { showToast } from './utils.js';
import { updateStats } from './treeRenderer.js';
import {
    ICON_CHECKBOX_INLINE,
    ICON_CREATE_INLINE,
    ICON_FILE_INLINE,
    ICON_MODIFY_INLINE,
    ICON_SKIPPED_INLINE,
    ICON_WARNING_INLINE
} from './icons.js';

const restoreState = {
    sessionId: null,
    items: [],
    desiredOpen: false,
    summary: null,
    pendingPreview: false,
    applying: false,
};

function getEls() {
    return {
        btnRestore: document.getElementById('btn-restore'),
        panel: document.getElementById('restore-panel'),
        meta: document.getElementById('restore-meta'),
        summary: document.getElementById('restore-summary'),
        list: document.getElementById('restore-items'),
        selected: document.getElementById('restore-selected'),
        btnApply: document.getElementById('btn-restore-apply'),
    };
}

function setRestoreVisible(visible) {
    const { panel } = getEls();
    panel?.classList.toggle('visible', visible);
}

function isRestoreVisible() {
    const { panel } = getEls();
    return !!panel?.classList.contains('visible');
}

function setRestoreActive(active) {
    restoreState.desiredOpen = !!active;
    const { btnRestore } = getEls();
    btnRestore?.classList.toggle('active', !!active);
    if (!active) setRestoreVisible(false);
}

function setBusyState({ pendingPreview, applying }) {
    restoreState.pendingPreview = !!pendingPreview;
    restoreState.applying = !!applying;

    const { btnApply } = getEls();
    if (btnApply) btnApply.disabled = restoreState.pendingPreview || restoreState.applying;
}

function renderSummary({ detectedFormat, repoRootInText, summary }) {
    const { meta, summary: summaryEl } = getEls();
    if (meta) {
        const rootLabel = repoRootInText ? `Root: ${repoRootInText}` : 'Root: (auto)';
        meta.innerText = `Format: ${String(detectedFormat).toUpperCase()} • ${rootLabel}`;
    }

    if (!summaryEl) return;

    const create = summary?.create ?? 0;
    const modify = summary?.modify ?? 0;
    const skipped = summary?.skipped ?? 0;
    const warnings = summary?.warnings ?? 0;
    const total = Array.isArray(restoreState.items) ? restoreState.items.length : (create + modify + skipped + (summary?.unchanged ?? 0));

    restoreState.summary = { total, create, modify, skipped, warnings };
    renderSummaryRow();
}

function renderSummaryRow() {
    const { summary: summaryEl } = getEls();
    if (!summaryEl || !restoreState.summary) return;

    const selected = getSelectedPaths().length;
    const { total, create, modify, skipped, warnings } = restoreState.summary;

    const groups = [
        { title: 'Files detected', icon: ICON_FILE_INLINE, value: total },
        { title: 'Selected to apply', icon: ICON_CHECKBOX_INLINE, value: selected },
        { title: 'Create', icon: ICON_CREATE_INLINE, value: create },
        { title: 'Modify', icon: ICON_MODIFY_INLINE, value: modify },
        { title: 'Skipped', icon: ICON_SKIPPED_INLINE, value: skipped },
        { title: 'Warnings', icon: ICON_WARNING_INLINE, value: warnings },
    ];

    summaryEl.innerHTML = groups.map((g, idx) => {
        const segment = `<div class="stat-group" title="${g.title}">${g.icon} <span>${g.value}</span></div>`;
        if (idx === 0) return segment;
        return `<span class="stat-separator">|</span>${segment}`;
    }).join('');
}

function renderItems(items) {
    const { list } = getEls();
    if (!list) return;

    list.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (const item of items) {
        const row = document.createElement('div');
        row.className = `restore-row ${item.status}`;
        row.dataset.path = item.path;
        row.dataset.status = item.status;
        row.dataset.isBinary = item.isBinary ? '1' : '0';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.dataset.path = item.path;
        cb.checked = !!item.defaultChecked;
        cb.disabled = item.status !== 'create' && item.status !== 'modify';
        cb.addEventListener('click', (e) => e.stopPropagation());

        const pathEl = document.createElement('div');
        pathEl.className = 'restore-path';
        pathEl.title = item.path;
        pathEl.innerText = item.path;

        const badge = document.createElement('div');
        badge.className = `restore-badge ${item.status}`;
        badge.innerText = item.status;

        const detail = document.createElement('div');
        detail.className = 'restore-detail';
        detail.title = item.detail || '';
        detail.innerText = item.detail || '';

        const diffBtn = document.createElement('button');
        diffBtn.className = 'icon-only-btn restore-diff-btn';
        diffBtn.type = 'button';
        diffBtn.title = item.isBinary ? 'Diff not available for binary files' : 'Open diff';
        diffBtn.disabled = item.status === 'skipped' || item.isBinary;
        diffBtn.dataset.action = 'diff';
        diffBtn.dataset.path = item.path;
        diffBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="4 4 10 4 10 10"></polyline></svg>`;

        row.appendChild(cb);
        row.appendChild(pathEl);
        row.appendChild(badge);
        row.appendChild(detail);
        row.appendChild(diffBtn);

        frag.appendChild(row);
    }

    list.appendChild(frag);
    updateSelectedCount();
}

function updateSelectedCount() {
    const { btnApply } = getEls();
    const selectedPaths = getSelectedPaths();
    if (btnApply) btnApply.disabled = selectedPaths.length === 0 || restoreState.pendingPreview || restoreState.applying;
    renderSummaryRow();
}

function getSelectedPaths() {
    const { list } = getEls();
    if (!list) return [];
    const cbs = Array.from(list.querySelectorAll('input[type="checkbox"][data-path]'));
    return cbs
        .filter(el => el instanceof HTMLInputElement && el.checked && !el.disabled)
        .map(el => el.dataset.path)
        .filter(p => typeof p === 'string' && p.length > 0);
}

export function initializeRestorePanel() {
    const { btnRestore, btnApply, list } = getEls();

    btnRestore?.addEventListener('click', () => {
        if (restoreState.desiredOpen || isRestoreVisible()) {
            setRestoreActive(false);
            if (restoreState.pendingPreview && !restoreState.applying) {
                setBusyState({ pendingPreview: false, applying: false });
                hideProgressOverlay();
            }
            return;
        }

        const outputBox = document.getElementById('output-box');
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        const text = outputBox.value;
        if (!text.trim()) return;

        setRestoreActive(true);
        setRestoreVisible(false);
        setBusyState({ pendingPreview: true, applying: false });

        resetProgressOverlay({ title: 'Restore Preview', labelPrefix: 'Parsing' });
        updateProgressOverlay({ title: 'Restore Preview', labelPrefix: 'Parsing', current: 0, total: 1 });

        vscode.postMessage({ command: 'restorePreview', text });
    });

    btnApply?.addEventListener('click', () => {
        if (restoreState.pendingPreview || restoreState.applying) return;
        if (typeof restoreState.sessionId !== 'number') {
            showToast('Run Restore Preview first.');
            return;
        }

        const selectedPaths = getSelectedPaths();
        if (selectedPaths.length === 0) {
            showToast('No files selected.');
            return;
        }

        setRestoreActive(false);
        setBusyState({ pendingPreview: false, applying: true });
        resetProgressOverlay({ title: 'Restoring Files', labelPrefix: 'Preparing' });
        updateProgressOverlay({ title: 'Restoring Files', labelPrefix: 'Preparing', current: 0, total: 1 });

        vscode.postMessage({ command: 'restoreApply', sessionId: restoreState.sessionId, selectedPaths });
    });

    list?.addEventListener('change', (e) => {
        const target = e.target;
        if (target instanceof HTMLInputElement && target.type === 'checkbox') {
            updateSelectedCount();
        }
    });

    list?.addEventListener('click', (e) => {
        const target = e.target;
        const actionBtn = target instanceof HTMLElement ? target.closest('button[data-action]') : null;
        if (actionBtn && actionBtn.dataset.action === 'diff') {
            const p = actionBtn.dataset.path;
            if (!p || typeof restoreState.sessionId !== 'number') return;
            vscode.postMessage({ command: 'restoreOpenDiff', sessionId: restoreState.sessionId, path: p });
            return;
        }

        const row = target instanceof HTMLElement ? target.closest('.restore-row') : null;
        if (!row) return;
        const p = row.dataset.path;
        const status = row.dataset.status;
        const isBinary = row.dataset.isBinary === '1';
        if (!p || typeof restoreState.sessionId !== 'number') return;
        if (status === 'skipped' || isBinary) return;

        vscode.postMessage({ command: 'restoreOpenDiff', sessionId: restoreState.sessionId, path: p });
    });
}

export function handleRestorePreviewResult(message) {
    setBusyState({ pendingPreview: false, applying: false });
    hideProgressOverlay();

    if (!message || typeof message.sessionId !== 'number') {
        showToast('Restore preview failed.');
        setRestoreActive(false);
        return;
    }

    restoreState.sessionId = message.sessionId;
    restoreState.items = Array.isArray(message.items) ? message.items : [];

    renderSummary({
        detectedFormat: message.detectedFormat,
        repoRootInText: message.repoRootInText,
        summary: message.summary
    });
    renderItems(restoreState.items);
    if (restoreState.desiredOpen) {
        setRestoreVisible(true);
    }

    updateStats();
}

export function handleRestoreProgress(message) {
    const stage = typeof message?.stage === 'string' ? message.stage : 'Working';
    const current = typeof message?.current === 'number' ? message.current : 0;
    const total = typeof message?.total === 'number' ? message.total : 0;

    updateProgressOverlay({ title: 'Restoring Files', labelPrefix: stage, current, total });
}

export function handleRestoreApplyResult(message) {
    setBusyState({ pendingPreview: false, applying: false });
    hideProgressOverlay();
    setRestoreActive(false);

    if (message?.message) {
        showToast(message.message);
    } else if (message?.ok) {
        showToast('Restore complete.');
    } else {
        showToast('Restore failed.');
    }

    updateStats();
}
