import { store } from './state.js';
import { sortAndRender, updateStats } from './treeRenderer.js';
import { cssPx, globToRegex, showToast, updateTotalTokens } from './utils.js';
import { vscode } from './vscodeApi.js';
import { resetProgressOverlay } from './progressOverlay.js';

export function initializeEventListeners() {
    // --- SEARCH ---
    let searchDebounceTimer;
    const searchInput = document.getElementById('search-input');
    const regexToggle = document.getElementById('regex-toggle');
    const globToggle = document.getElementById('glob-toggle');

    const syncSearchModeButtons = () => {
        regexToggle?.classList.toggle('active', store.isRegexMode);
        globToggle?.classList.toggle('active', store.isGlobMode);
    };

    syncSearchModeButtons();

    // Search UX: preserve folder expansion state across search sessions.
    let prevSearchQuery = '';
    let expandedSnapshot = null; // Map<key, boolean>

	    const snapshotExpanded = (nodes) => {
	        const map = new Map();
	        const walk = (arr) => {
	            (arr || []).forEach(n => {
	                const key = n.uri;
	                map.set(key, !!n.expanded);
	                if (n.children) walk(n.children);
	            });
	        };
	        walk(nodes);
        return map;
    };

	    const restoreExpanded = (nodes, map) => {
	        if (!map) return;
	        const walk = (arr) => {
	            (arr || []).forEach(n => {
	                const key = n.uri;
	                const prev = map.get(key);
	                if (typeof prev === 'boolean') n.expanded = prev;
	                if (n.children) walk(n.children);
	            });
	        };
        walk(nodes);
    };

    const clearHidden = (nodes) => {
        (nodes || []).forEach(n => {
            n.hidden = false;
            if (n.children) clearHidden(n.children);
        });
    };

    function triggerSearch() {
        if (!searchInput) return;
        const query = searchInput.value;
        searchInput.classList.remove('error');

        let regex;
        if (query) {
            try {
                if (store.isRegexMode) {
                    regex = new RegExp(query, 'i');
                } else if (store.isGlobMode) {
                    regex = globToRegex(query);
                }
            } catch (e) {
                searchInput.classList.add('error');
                return;
            }
        }

        // If clearing search, restore expansion snapshot
        if (!query) {
            if (prevSearchQuery && expandedSnapshot && store.fileTreeData) {
                clearHidden(store.fileTreeData);
                restoreExpanded(store.fileTreeData, expandedSnapshot);
                expandedSnapshot = null;
                prevSearchQuery = '';
                sortAndRender();
                return;
            }
            // If there wasn't an active search, still clear hidden and render
            if (store.fileTreeData) {
                clearHidden(store.fileTreeData);
                sortAndRender();
            }
            return;
        }

        // Starting a new search session: snapshot expansion state once
        if (!prevSearchQuery && store.fileTreeData) {
            expandedSnapshot = snapshotExpanded(store.fileTreeData);
        }
        prevSearchQuery = query;

        const applySearch = (nodes) => {
            let hasVisibleChild = false;

            for (const node of nodes) {
                let match = false;

                if (!query) {
                    node.hidden = false;
                    if (node.children) applySearch(node.children);
                    continue;
                }

                if ((store.isRegexMode || store.isGlobMode) && regex) {
                    match = regex.test(node.name);
                } else {
                    match = node.name.toLowerCase().includes(query.toLowerCase());
                }

                if (node.type === 'folder') {
                    const childrenVisible = node.children ? applySearch(node.children) : false;

                    if (match || childrenVisible) {
                        node.hidden = false;
                        if (childrenVisible) node.expanded = true;
                        hasVisibleChild = true;
                    } else {
                        node.hidden = true;
                    }
                } else {
                    if (match) {
                        node.hidden = false;
                        hasVisibleChild = true;
                    } else {
                        node.hidden = true;
                    }
                }
            }
            return hasVisibleChild;
        };

        if (store.fileTreeData) {
            applySearch(store.fileTreeData);
            sortAndRender();
        }
    }

    searchInput?.addEventListener('input', () => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(triggerSearch, 300);
    });

    regexToggle?.addEventListener('click', () => {
        store.isRegexMode = !store.isRegexMode;
        store.isGlobMode = false;
        syncSearchModeButtons();
        triggerSearch();
    });

    globToggle?.addEventListener('click', () => {
        store.isGlobMode = !store.isGlobMode;
        store.isRegexMode = false;
        syncSearchModeButtons();
        triggerSearch();
    });

    // --- SORTING ---
    document.getElementById('col-name')?.addEventListener('click', () => {
        handleHeaderClick('name');
    });
    document.getElementById('col-tokens')?.addEventListener('click', () => {
        handleHeaderClick('size');
    });

    function handleHeaderClick(column) {
        if (store.sortState.column === column) {
            store.sortState.direction = store.sortState.direction === 'asc' ? 'desc' : 'asc';
        } else {
            store.sortState.column = column;
            store.sortState.direction = column === 'size' ? 'desc' : 'asc';
        }

        const colName = document.getElementById('col-name');
        const colTokens = document.getElementById('col-tokens');
        if (!colName || !colTokens) return;

        const nameArrow = colName.querySelector('.sort-arrow');
        const tokenArrow = colTokens.querySelector('.sort-arrow');
        if (!nameArrow || !tokenArrow) return;

        colName.classList.remove('sorted');
        colTokens.classList.remove('sorted');
        nameArrow.innerText = "";
        tokenArrow.innerText = "";

        if (store.sortState.column === 'name') {
            colName.classList.add('sorted');
            nameArrow.innerText = store.sortState.direction === 'asc' ? '▲' : '▼';
        } else {
            colTokens.classList.add('sorted');
            tokenArrow.innerText = store.sortState.direction === 'asc' ? '▲' : '▼';
        }
        sortAndRender();
    }

    // --- FILTER DRAWER ---
    const filterDrawer = document.getElementById('filter-drawer');
    const btnToggleFilter = document.getElementById('btn-toggle-filter');

    const setFilterDrawerVisible = (visible) => {
        if (!filterDrawer || !btnToggleFilter) return;
        filterDrawer.classList.toggle('visible', visible);
        btnToggleFilter.classList.toggle('active', visible);
    };

    btnToggleFilter?.addEventListener('click', () => {
        const visible = !filterDrawer?.classList.contains('visible');
        setFilterDrawerVisible(visible);
    });

    // --- GIT ---
    document.getElementById('btn-git-mod')?.addEventListener('click', () => {
        vscode.postMessage({ command: 'getGitStatus' });
    });

    // --- GIT IGNORE TOGGLE ---
    const btnGitIgnore = document.getElementById('btn-toggle-gitignore');
    if (btnGitIgnore) {
        btnGitIgnore.addEventListener('click', (e) => {
            store.useGitIgnore = !store.useGitIgnore;
            const btn = e.currentTarget;
            btn.classList.toggle('active', store.useGitIgnore);
            vscode.postMessage({ command: 'toggleGitIgnore', value: store.useGitIgnore });
        });
    }

    // --- SETTINGS ---
    const settingsPanel = document.getElementById('settings-panel');
    const btnSettings = document.getElementById('btn-settings');

    const setSettingsVisible = (visible) => {
        settingsPanel?.classList.toggle('visible', visible);
        btnSettings?.classList.toggle('active', visible);
    };

    btnSettings?.addEventListener('click', () => {
        const isVisible = !!settingsPanel?.classList.contains('visible');
        setSettingsVisible(!isVisible);
    });

    document.getElementById('btn-save-settings')?.addEventListener('click', () => {
        const patternsEl = document.getElementById('setting-patterns');
        const excludeTreeEl = document.getElementById('setting-exclude-tree');
        const externalIconsEl = document.getElementById('setting-external-icons');
        if (!(patternsEl instanceof HTMLTextAreaElement)) return;
        if (!(excludeTreeEl instanceof HTMLInputElement)) return;
        if (!(externalIconsEl instanceof HTMLInputElement)) return;

        const rawPatterns = patternsEl.value;
        const patterns = rawPatterns.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const excludeTree = excludeTreeEl.checked;
        const externalIcons = externalIconsEl.checked;

        vscode.postMessage({
            command: 'updateSettings',
            patterns: patterns,
            excludeHiddenFromTree: excludeTree,
            useExternalIcons: externalIcons
        });
        setSettingsVisible(false);
    });

    // --- SIDE RESIZER LOGIC ---
    const sideResizer = document.getElementById('drag-resizer');
    const treePanel = document.querySelector('.tree-panel');
    let isResizingSide = false;
    const MIN_TREE_WIDTH = cssPx('--ui-tree-min-w', 240);
    const MIN_OUTPUT_WIDTH = cssPx('--ui-output-min-w', 320);
    const DEFAULT_TREE_WIDTH = cssPx('--ui-tree-w', 300);

    sideResizer?.addEventListener('mousedown', (e) => {
        isResizingSide = true;
        document.body.style.cursor = 'col-resize';
        e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
        if (isResizingSide) {
            if (!treePanel) return;
            const totalWidth = document.body.clientWidth;
            const maxTreeWidth = totalWidth - MIN_OUTPUT_WIDTH;
            const newWidth = Math.max(MIN_TREE_WIDTH, Math.min(e.clientX, maxTreeWidth));
            treePanel.style.width = `${newWidth}px`;
        }
    });

    document.addEventListener('mouseup', () => {
        if (isResizingSide) {
            isResizingSide = false;
            document.body.style.cursor = 'default';
        }
    });

    window.addEventListener('resize', () => {
        if (!treePanel) return;
        const totalWidth = document.body.clientWidth;
        const currentTreeWidth = parseFloat(getComputedStyle(treePanel).width) || DEFAULT_TREE_WIDTH;
        const maxTreeWidth = totalWidth - MIN_OUTPUT_WIDTH;
        if (currentTreeWidth > maxTreeWidth) {
            const newWidth = Math.max(MIN_TREE_WIDTH, maxTreeWidth);
            treePanel.style.width = `${newWidth}px`;
        }
    });

    // --- PAYLOAD HELPER ---
    const getPayload = () => {
        const payload = [];
        const collect = (nodes) => {
            nodes.forEach(node => {
                if (node.type === 'file' && node.checked) {
                    payload.push({
                        uri: node.uri,
                        includeContent: !!node.includeContent,
                        isBinary: !!node.isBinary
                    });
                }
                if (node.type === 'folder' && node.checked && (!node.children || node.children.length === 0)) {
                    payload.push({
                        uri: node.uri,
                        includeContent: false,
                        isDirectory: true
                    });
                }
                if (node.children) collect(node.children);
            });
        };
        if (store.fileTreeData) collect(store.fileTreeData);
        return payload;
    };

    // --- GENERATION ACTIONS ---
    document.getElementById('btn-generate')?.addEventListener('click', () => {
        const payload = getPayload();
        if (payload.length === 0) return;

        const promptEl = document.getElementById('prompt-input');
        const formatEl = document.getElementById('format-select');
        const outputEl = document.getElementById('output-box');
        if (!(promptEl instanceof HTMLTextAreaElement)) return;
        if (!(formatEl instanceof HTMLSelectElement)) return;
        if (!(outputEl instanceof HTMLTextAreaElement)) return;

        const prompt = promptEl.value;
        const format = formatEl.value;

        // Reset overlay UI to generation defaults (important after export uses same overlay)
        resetProgressOverlay({ title: 'Generating Context', labelPrefix: 'Generating' });

        store.previousText = outputEl.value;
        outputEl.value = '';
        document.getElementById('btn-generate')?.classList.add('hidden');
        document.getElementById('btn-cancel')?.classList.remove('hidden');
        document.getElementById('guide-overlay')?.classList.add('hidden');
        outputEl.classList.add('blur');

        store.activeGenerationRequestId += 1;
        const requestId = store.activeGenerationRequestId;

        vscode.postMessage({ command: 'generate', data: { requestId, files: payload, prompt: prompt, format: format } });
    });

    document.getElementById('btn-export')?.addEventListener('click', () => {
        const payload = getPayload();
        if (payload.length === 0) return;

        // Show progress UI for export (decoupled from generation)
        resetProgressOverlay({ title: 'Exporting ZIP', labelPrefix: 'Exporting' });

        // Prevent conflicting actions while export runs
        const btnExp = document.getElementById('btn-export');
        const btnGen = document.getElementById('btn-generate');
        if (btnExp) btnExp.disabled = true;
        if (btnGen) btnGen.disabled = true;

        vscode.postMessage({ command: 'exportZip', data: { files: payload } });
    });

    document.getElementById('btn-cancel')?.addEventListener('click', () => {
        vscode.postMessage({ command: 'cancel', requestId: store.activeGenerationRequestId });
    });

    document.getElementById('btn-copy')?.addEventListener('click', async () => {
        const textArea = document.getElementById('output-box');
        if (!(textArea instanceof HTMLTextAreaElement)) return;
        if (!textArea.value) return;
        try {
            await navigator.clipboard.writeText(textArea.value);
            showToast('Copied to clipboard');
        } catch (err) {
            textArea.select();
            document.execCommand('copy');
            showToast('Copied to clipboard');
        }
    });

    document.getElementById('btn-clear')?.addEventListener('click', () => {
        const output = document.getElementById('output-box');
        if (output instanceof HTMLTextAreaElement) output.value = '';
        document.getElementById('guide-overlay')?.classList.remove('hidden');

        updateTotalTokens();
        updateStats();
    });

    // Download should save what the user currently sees (no regeneration).
    document.getElementById('btn-download')?.addEventListener('click', () => {
        const textArea = document.getElementById('output-box');
        const text = textArea instanceof HTMLTextAreaElement ? textArea.value : "";
        if (!text.trim()) return;

        // Use format only to suggest extension/filters on save dialog
        const formatEl = document.getElementById('format-select');
        const format = formatEl instanceof HTMLSelectElement ? formatEl.value : 'xml';

        vscode.postMessage({ command: 'downloadOutput', data: { text, format } });
    });

    // --- PROMPT CONTROLS ---
    const promptContainer = document.getElementById('prompt-container');
    const promptInput = document.getElementById('prompt-input');
    const btnClearPrompt = document.getElementById('btn-clear-prompt');
    const btnExpandPrompt = document.getElementById('btn-expand-prompt');

    const resizePromptToContent = () => {
        if (!promptContainer || !promptInput) return;

        const isExpanded = promptContainer.classList.contains('expanded');
        if (isExpanded) {
            promptInput.style.height = '100%';
            promptInput.style.overflowY = 'auto';
            return;
        }

        promptInput.style.height = 'auto';
        const styles = getComputedStyle(promptInput);
        const lineHeight = parseFloat(styles.lineHeight) || 18;
        const paddingTop = parseFloat(styles.paddingTop) || 0;
        const paddingBottom = parseFloat(styles.paddingBottom) || 0;

        const minRows = 1;
        const maxRows = 6;
        const minHeight = (lineHeight * minRows) + paddingTop + paddingBottom;
        const maxHeight = (lineHeight * maxRows) + paddingTop + paddingBottom;

        const nextHeight = Math.min(Math.max(promptInput.scrollHeight, minHeight), maxHeight);
        promptInput.style.height = `${nextHeight}px`;
        promptInput.style.overflowY = 'auto';
    };

    btnClearPrompt?.addEventListener('click', () => {
        if (!promptInput) return;
        promptInput.value = '';
        resizePromptToContent();
    });

    btnExpandPrompt?.addEventListener('click', () => {
        if (!promptContainer || !btnExpandPrompt) return;
        const expanded = promptContainer.classList.toggle('expanded');
        btnExpandPrompt.classList.toggle('expanded', expanded);

        resizePromptToContent();
    });

    promptInput?.addEventListener('input', () => {
        resizePromptToContent();
    });

    requestAnimationFrame(() => resizePromptToContent());

    document.getElementById('output-box')?.addEventListener('input', (e) => {
        const target = e.target;
        if (!(target instanceof HTMLTextAreaElement)) return;
        const val = target.value;
        const guide = document.getElementById('guide-overlay');
        if (guide) {
            if (val.length > 0) guide.classList.add('hidden');
            else guide.classList.remove('hidden');
        }

        updateTotalTokens();
        updateStats();
    });

}
