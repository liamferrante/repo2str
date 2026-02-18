import { store } from './state.js';
import { initializeEventListeners } from './events.js';
import { sortAndRender, updateStats, initVirtualScroll, updateParentFolders } from './treeRenderer.js';
import { showToast, updateTotalTokens } from './utils.js';
import { vscode } from './vscodeApi.js';
import { hideProgressOverlay, updateProgressOverlay } from './progressOverlay.js';
import { handleRestoreApplyResult, handleRestorePreviewResult, handleRestoreProgress, initializeRestorePanel } from './restorePanel.js';
import { hydrateIcons } from './icons.js';

// --- INITIALIZE ---
hydrateIcons();
initializeEventListeners();
initVirtualScroll(); // Initialize scroll listener
initializeRestorePanel();

// --- GLOBAL ERROR HANDLER ---
window.onerror = function (message) {
    console.error("UI Crash:", message);
    const sub = document.getElementById('loading-subtext');
    if (sub) sub.innerText = "Error: " + message;
};

// --- MESSAGE HANDLER ---
let activeRender = null;

function abortRender(requestId) {
    if (!activeRender) return;
    if (typeof requestId === 'number' && activeRender.requestId !== requestId) return;
    activeRender.aborted = true;
    activeRender.queue.length = 0;
}

document.getElementById('btn-cancel')?.addEventListener('click', () => {
    abortRender(store.activeGenerationRequestId);
});

function finalizeRenderIfDone() {
    if (!activeRender) return;
    if (activeRender.aborted) return;
    if (!activeRender.doneReceiving) return;
    if (activeRender.queue.length > 0) return;
    const requestId = activeRender.requestId;
    activeRender = null;
    endGeneration(true, requestId);
}

function startRender({ requestId, totalChars }) {
    const outputBox = document.getElementById('output-box');
    if (!(outputBox instanceof HTMLTextAreaElement)) return;

    activeRender = {
        requestId,
        totalChars: typeof totalChars === 'number' ? totalChars : 0,
        renderedChars: 0,
        doneReceiving: false,
        isRendering: false,
        aborted: false,
        queue: []
    };

    outputBox.value = '';
    updateProgressOverlay({ labelPrefix: 'Rendering', current: 0, total: activeRender.totalChars });
}

function pumpRender() {
    if (!activeRender) return;
    if (activeRender.isRendering) return;

    const outputBox = document.getElementById('output-box');
    if (!(outputBox instanceof HTMLTextAreaElement)) return;

    activeRender.isRendering = true;

    const step = () => {
        if (!activeRender) return;
        if (activeRender.aborted) {
            activeRender.isRendering = false;
            return;
        }
        if (activeRender.requestId !== store.activeGenerationRequestId) {
            activeRender.isRendering = false;
            return;
        }

        const frameStart = performance.now();
        const budgetMs = 8;
        while (activeRender.queue.length > 0 && (performance.now() - frameStart) < budgetMs) {
            const chunk = activeRender.queue.shift();
            if (!chunk) continue;
            outputBox.setRangeText(chunk, activeRender.renderedChars, activeRender.renderedChars, 'end');
            activeRender.renderedChars += chunk.length;
        }

        updateProgressOverlay({ labelPrefix: 'Rendering', current: activeRender.renderedChars, total: activeRender.totalChars });
        if (activeRender.doneReceiving && activeRender.queue.length === 0) {
            activeRender.isRendering = false;
            finalizeRenderIfDone();
            return;
        }

        if (activeRender.queue.length === 0) {
            activeRender.isRendering = false;
            return;
        }
        requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
}

function snapshotTreeState(nodes) {
    const map = new Map();
    const walk = (arr) => {
        (arr || []).forEach((n) => {
            const key = n && typeof n.uri === 'string' ? n.uri : null;
            if (key) {
                map.set(key, {
                    checked: !!n.checked,
                    includeContent: !!n.includeContent,
                    expanded: !!n.expanded
                });
            }
            if (n && n.children) walk(n.children);
        });
    };
    walk(nodes);
    return map;
}

function applyTreeState(nodes, prevMap, nextKeys) {
    const walk = (arr) => {
        (arr || []).forEach((n) => {
            const key = n && typeof n.uri === 'string' ? n.uri : null;
            if (key) nextKeys.add(key);

            const prev = key ? prevMap.get(key) : null;
            if (prev) {
                n.checked = prev.checked;
                n.includeContent = prev.includeContent;
                n.expanded = prev.expanded;
            } else {
                // New node: show it, but don't select it by default.
                n.checked = false;
                n.indeterminate = false;
                n.expanded = false;
            }

            if (n && n.children) walk(n.children);
        });
    };
    walk(nodes);
}

window.addEventListener('message', event => {
    const message = event.data;
    try {
        switch (message.command) {
            case 'setLoading':
                store.reset();
                const root = document.getElementById('tree-root');
                if (root) {
                    root.innerHTML = `
                        <div class="loading-container">
                            <div class="spinner large"></div>
                            <div class="loading-title">Scanning Repository...</div>
                            <div class="loading-details">
                                <span id="loading-item-count">0</span> items found
                            </div>
	                            <div id="loading-subtext" class="loading-subtext">Initializing...</div>
	                        </div>`;
                }
                const statsLeft = document.getElementById('stats-left');
                if (statsLeft) statsLeft.innerText = 'Initializing...';

                const outputBox = document.getElementById('output-box');
                if (outputBox instanceof HTMLTextAreaElement) outputBox.value = '';
                document.getElementById('guide-overlay')?.classList.remove('hidden');

                updateStats();
                break;

            case 'updateProgress':
                const countSpan = document.getElementById('loading-item-count');
                const subText = document.getElementById('loading-subtext');

                if (countSpan) countSpan.innerText = message.progress.itemsScanned.toLocaleString();
                if (subText) subText.innerText = message.progress.message;
                break;

            case 'loadData':
                {
                    const preserveState = !!message.preserveState;
                    const prevMap = preserveState ? snapshotTreeState(store.fileTreeData) : null;
                    const prevKeys = prevMap ? new Set(prevMap.keys()) : null;

                    store.reset();
                    const rootChildren = Array.isArray(message.data) ? message.data : [];

                    // Store data model
                    store.fileTreeData = rootChildren;

                    if (preserveState && prevMap && prevKeys && prevKeys.size > 0) {
                        const nextKeys = new Set();
                        applyTreeState(store.fileTreeData, prevMap, nextKeys);

                        let added = 0;
                        for (const k of nextKeys) {if (!prevKeys.has(k)) added++;}

                        let removed = 0;
                        for (const k of prevKeys) {if (!nextKeys.has(k)) removed++;}

                        showToast(`Refreshed (+${added}, -${removed})`);
                    }

                // IMPORTANT: derive folder checkbox states immediately so unrelated folders
                // don't "suddenly" flip to indeterminate on the first user click.
                updateParentFolders();

	                if (message.settings) {
	                    store.settings = message.settings;
	                    const patArea = document.getElementById('setting-patterns');
	                    if (patArea) patArea.value = (message.settings.contentExclusionPatterns || []).join(', ');

	                    const cbTree = document.getElementById('setting-exclude-tree');
	                    if (cbTree) cbTree.checked = message.settings.excludeHiddenFromTree;

	                    const cbIcons = document.getElementById('setting-external-icons');
	                    if (cbIcons) cbIcons.checked = message.settings.useExternalIcons !== false;
	                }

	                // Initial render: Setup the DOM structure for virtual scroll
	                const treeRoot = document.getElementById('tree-root');
	                if (treeRoot) treeRoot.innerHTML = '<div id="tree-phantom" class="tree-phantom"></div>';

                    const searchInput = document.getElementById('search-input');
                    const hasSearch = searchInput instanceof HTMLInputElement && !!searchInput.value;
                    if (hasSearch && typeof store.triggerSearchNow === 'function') {
                        store.triggerSearchNow();
                    } else {
	                    sortAndRender();
                        if (hasSearch && searchInput instanceof HTMLInputElement) {
                            searchInput.dispatchEvent(new Event('input'));
                        }
                    }
	                populateFilterMenu();

	                const canGit = typeof message.canGit === 'boolean' ? message.canGit : !message.isSingleFile;
	                document.getElementById('btn-git-mod')?.classList.toggle('hidden', !canGit);

	                if (message.isSingleFile) document.getElementById('btn-generate')?.click();
	                updateStats();

                    if (preserveState && typeof message.requestId === 'number' && message.requestId === store.activeRefreshRequestId) {
                        const btn = document.getElementById('btn-refresh-tree');
                        if (btn instanceof HTMLButtonElement) {
                            btn.disabled = false;
                            btn.classList.remove('spinning');
                        }
                    }
	                break;
                }

            case 'refreshError': {
                if (typeof message.requestId === 'number' && message.requestId !== store.activeRefreshRequestId) break;
                const btn = document.getElementById('btn-refresh-tree');
                if (btn instanceof HTMLButtonElement) {
                    btn.disabled = false;
                    btn.classList.remove('spinning');
                }
                if (message.error) showToast(`Refresh failed: ${message.error}`);
                break;
            }

            case 'generationProgress':
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                updateProgressOverlay({ labelPrefix: 'Generating', current: message.current, total: message.total });
                break;

            case 'generationRenderStart':
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                startRender({ requestId: message.requestId, totalChars: message.totalChars });
                break;

            case 'generationRenderChunk':
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                if (!activeRender || activeRender.requestId !== message.requestId) break;
                if (activeRender.aborted) break;
                if (typeof message.chunk === 'string' && message.chunk.length > 0) {
                    activeRender.queue.push(message.chunk);
                    pumpRender();
                }
                break;

            case 'generationRenderEnd':
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                if (!activeRender || activeRender.requestId !== message.requestId) break;
                activeRender.doneReceiving = true;
                pumpRender();
                finalizeRenderIfDone();
                break;

            case 'generationCancelled':
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                abortRender(message.requestId);
                endGeneration(false);
                break;

            case 'exportProgress': {
                updateProgressOverlay({ title: 'Exporting ZIP', labelPrefix: 'Exporting', current: message.current, total: message.total });
                break;
            }

            case 'exportResult': {
                // Hide export overlay and re-enable buttons (do NOT touch generation state)
                hideProgressOverlay({ title: 'Generating Context' });

                const btnExp = document.getElementById('btn-export');
                const btnGen = document.getElementById('btn-generate');
                if (btnExp) btnExp.disabled = false;
                if (btnGen) btnGen.disabled = false;

                updateStats();

                if (!message.ok && !message.cancelled && message.error) {
                    showToast(message.error);
                }
                break;
            }

            case 'receiveText':
                // Back-compat (older extension builds)
                if (typeof message.requestId === 'number' && message.requestId !== store.activeGenerationRequestId) break;
                {
                    const outputBox = document.getElementById('output-box');
                    if (outputBox instanceof HTMLTextAreaElement) outputBox.value = message.text;
                }
                endGeneration(true);
                break;

            case 'toast':
                showToast(message.text);
                break;

            case 'gitStatusResult':
                handleGitStatusResult(message.modified);
                break;

            case 'restorePreviewResult':
                handleRestorePreviewResult(message);
                break;

            case 'restoreProgress':
                handleRestoreProgress(message);
                break;

            case 'restoreApplyResult':
                handleRestoreApplyResult(message);
                break;
        }
    } catch (e) {
        console.error("Message Handler Error:", e);
    }
});

function endGeneration(success) {
    activeRender = null;
    document.getElementById('btn-generate')?.classList.remove('hidden');
    document.getElementById('btn-cancel')?.classList.add('hidden');
    hideProgressOverlay();

    const outputBox = document.getElementById('output-box');
    if (outputBox instanceof HTMLTextAreaElement) {
        outputBox.classList.remove('blur');
        if (!success) outputBox.value = store.previousText;
    }

    const currentVal = outputBox instanceof HTMLTextAreaElement ? outputBox.value : "";
    const guide = document.getElementById('guide-overlay');
    if (guide) {
        if (currentVal.length > 0) guide.classList.add('hidden');
        else guide.classList.remove('hidden');
    }

    updateStats();
    updateTotalTokens();
    window.dispatchEvent(new Event('repo2str:output-updated'));
}

function handleGitStatusResult(modifiedPaths) {
    if (!modifiedPaths || modifiedPaths.length === 0) return;

    const modifiedSet = new Set(
        modifiedPaths
            .filter(p => typeof p === 'string')
            .map(p => p.replace(/\\/g, '/'))
            .filter(p => p.length > 0)
    );

    // Flatten helper for traversal
    const traverse = (nodes) => {
        nodes.forEach(node => {
            node.checked = false;
            node.indeterminate = false;
            if (node.children) traverse(node.children);
        });
    };
    traverse(store.fileTreeData);

    let matchCount = 0;

    const markMatches = (nodes) => {
        nodes.forEach(node => {
            if (node.type === 'file' && modifiedSet.has(node.relativePath)) {
                node.checked = true;
                matchCount++;
            }
            if (node.children) markMatches(node.children);
        });
    };

    markMatches(store.fileTreeData);

    // Update parent checkbox states
    updateParentFolders();

    sortAndRender();
    showToast(`Selected ${matchCount} modified files.`);
}

function populateFilterMenu() {
    const list = document.getElementById('filter-list');
    if (!list) return;
    list.innerHTML = '';
    const extCounts = {};
    let binaryCount = 0;
    let binaryCheckedCount = 0;

    const traverse = (nodes) => {
        nodes.forEach(node => {
            if (node.type === 'file') {
                const ext = node.name.includes('.') ? node.name.split('.').pop().toLowerCase() : 'no-ext';
                extCounts[ext] = (extCounts[ext] || 0) + 1;
                if (node.isBinary) {
                    binaryCount++;
                    if (node.checked) binaryCheckedCount++;
                }
            }
            if (node.children) traverse(node.children);
        });
    };
    traverse(store.fileTreeData);

    // Binary filter (always present, first)
    {
        const div = document.createElement('label');
        div.className = 'filter-item';
        div.classList.add('binary-filter');
        const cb = document.createElement('input');
        cb.type = 'checkbox';

        if (binaryCount > 0) {
            if (binaryCheckedCount === 0) {
                cb.checked = false;
            } else if (binaryCheckedCount === binaryCount) {
                cb.checked = true;
            } else {
                cb.checked = false;
                cb.indeterminate = true;
            }
        } else {
            cb.checked = false;
        }

        const badge = document.createElement('span');
        badge.className = 'binary-label';
        badge.innerText = 'BIN';

        const label = document.createElement('span');
        label.innerText = `(${binaryCount})`;

        cb.addEventListener('change', (e) => {
            const isChecked = e.target.checked;

            const updateBinary = (nodes) => {
                nodes.forEach(node => {
                    if (node.type === 'file' && node.isBinary) {
                        node.checked = isChecked;
                    }
                    if (node.children) updateBinary(node.children);
                });
            };
            updateBinary(store.fileTreeData);

            updateParentFolders();
            sortAndRender();
        });

        div.appendChild(cb);
        div.appendChild(badge);
        div.appendChild(label);
        list.appendChild(div);
    }

    const sortedExts = Object.keys(extCounts).sort((a, b) => extCounts[b] - extCounts[a]);
    sortedExts.forEach(ext => {
        const div = document.createElement('label');
        div.className = 'filter-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        const label = document.createElement('span');
        label.innerText = ext === 'no-ext'
            ? `(no extension) (${extCounts[ext]})`
            : `.${ext} (${extCounts[ext]})`;

        cb.addEventListener('change', (e) => {
            const isChecked = e.target.checked;

            const updateExt = (nodes) => {
                nodes.forEach(node => {
                    if (node.type === 'file') {
                        const nodeExt = node.name.includes('.') ? node.name.split('.').pop().toLowerCase() : 'no-ext';
                        if (nodeExt === ext) node.checked = isChecked;
                    }
                    if (node.children) updateExt(node.children);
                });
            };
            updateExt(store.fileTreeData);

            updateParentFolders();
            sortAndRender();
        });
        div.appendChild(cb);
        div.appendChild(label);
        list.appendChild(div);
    });
}

// --- CRITICAL HANDSHAKE ---
vscode.postMessage({ command: 'webviewReady' });
