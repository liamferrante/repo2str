import { store } from './state.js';
import { sortAndRender, updateStats } from './treeRenderer.js';
import { cssPx, globToRegex, showToast, updateTotalTokens } from './utils.js';
import { vscode } from './vscodeApi.js';
import { resetProgressOverlay } from './progressOverlay.js';
import { iconUrl } from './icons.js';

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

    // Allow other modules to re-apply the current search immediately (e.g. after refresh/reload).
    store.triggerSearchNow = triggerSearch;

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

    // --- REFRESH TREE ---
    const btnRefreshTree = document.getElementById('btn-refresh-tree');
    if (btnRefreshTree instanceof HTMLButtonElement) {
        btnRefreshTree.addEventListener('click', () => {
            const requestId = Date.now();
            store.activeRefreshRequestId = requestId;
            btnRefreshTree.disabled = true;
            btnRefreshTree.classList.add('spinning');
            vscode.postMessage({ command: 'refresh', requestId });
        });
    }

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
        window.dispatchEvent(new Event('repo2str:output-updated'));
    });

    // Download should save what the user currently sees (no regeneration).
    document.getElementById('btn-download')?.addEventListener('click', () => {
        const textArea = document.getElementById('output-box');
        const text = textArea instanceof HTMLTextAreaElement ? textArea.value : "";
        if (!text.trim()) return;

        // Use format only to suggest extension/filters on save dialog
        const formatEl = document.getElementById('format-select');
        const format = formatEl instanceof HTMLSelectElement ? formatEl.value : 'basic';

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

        positionOutputActions();
        if (!isFindVisible()) return;
        positionFindBar();
        positionFindOverlay();
        syncFindOverlayScroll();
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

        const iconEl = btnExpandPrompt.querySelector('[data-icon]');
        if (iconEl instanceof HTMLElement) {
            const name = expanded ? 'chevron-down' : 'chevron-right';
            iconEl.dataset.icon = name;
            if (iconEl instanceof HTMLImageElement) {
                iconEl.src = iconUrl(name);
            } else {
                iconEl.style.setProperty('--ui-icon-url', `url("${iconUrl(name)}")`);
            }
        }

        resizePromptToContent();
    });

    promptInput?.addEventListener('input', () => {
        resizePromptToContent();
    });

    requestAnimationFrame(() => resizePromptToContent());

    // --- OUTPUT FIND (Ctrl/Cmd+F) ---
    const outputBox = document.getElementById('output-box');
    const findBar = document.getElementById('output-find-bar');
    const findInput = document.getElementById('output-find-input');
    const findCount = document.getElementById('output-find-count');
    const findPrev = document.getElementById('output-find-prev');
    const findNext = document.getElementById('output-find-next');
    const findClose = document.getElementById('output-find-close');
    const findOverlay = document.getElementById('output-find-overlay');
    const findOverlayContent = document.getElementById('output-find-overlay-content');
    const outputActions = document.getElementById('output-actions');
    const btnOutputSearch = document.getElementById('btn-output-search');
    const btnOutputUndo = document.getElementById('btn-output-undo');
    const btnOutputRedo = document.getElementById('btn-output-redo');

    const findState = {
        query: '',
        matches: [],
        index: -1,
    };

    const isFindVisible = () => !!findBar && !findBar.classList.contains('hidden');

    const computeOutputRightPad = () => {
        if (!(outputBox instanceof HTMLTextAreaElement)) return cssPx('--space-4', 16);
        const desiredGap = cssPx('--space-3', 12);
        const minRight = cssPx('--space-4', 16);
        const scrollbarW = Math.max(0, outputBox.offsetWidth - outputBox.clientWidth);
        return Math.max(minRight, scrollbarW + desiredGap);
    };

    const syncOutputUndoRedo = () => {
        if (!(btnOutputUndo instanceof HTMLButtonElement)) return;
        if (!(btnOutputRedo instanceof HTMLButtonElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;

        const activeEl = document.activeElement;
        const shouldRestoreFocus = activeEl instanceof HTMLElement && activeEl !== outputBox;

        const selectionStart = outputBox.selectionStart;
        const selectionEnd = outputBox.selectionEnd;
        const scrollTop = outputBox.scrollTop;
        const scrollLeft = outputBox.scrollLeft;

        if (shouldRestoreFocus) {
            try { outputBox.focus({ preventScroll: true }); } catch { outputBox.focus(); }
        }

        let canUndo = false;
        let canRedo = false;
        try { canUndo = document.queryCommandEnabled('undo'); } catch { /* noop */ }
        try { canRedo = document.queryCommandEnabled('redo'); } catch { /* noop */ }

        btnOutputUndo.disabled = !canUndo;
        btnOutputRedo.disabled = !canRedo;

        try { outputBox.setSelectionRange(selectionStart, selectionEnd); } catch { /* noop */ }
        outputBox.scrollTop = scrollTop;
        outputBox.scrollLeft = scrollLeft;

        if (shouldRestoreFocus) {
            try { activeEl.focus({ preventScroll: true }); } catch { activeEl.focus(); }
        }
    };

    const positionOutputActions = () => {
        if (!(outputActions instanceof HTMLElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        const topPad = cssPx('--space-2', 8);
        const rightPad = computeOutputRightPad();
        outputActions.style.top = `${outputBox.offsetTop + topPad}px`;
        outputActions.style.right = `${rightPad}px`;
    };

    const positionFindBar = () => {
        if (!(findBar instanceof HTMLElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        const topPad = cssPx('--space-2', 8);
        const rightPad = computeOutputRightPad();
        const actionsWidth = outputActions instanceof HTMLElement ? outputActions.offsetWidth : 0;
        const gapToActions = cssPx('--space-2', 8);
        const findRight = rightPad + actionsWidth + gapToActions;
        findBar.style.top = `${outputBox.offsetTop + topPad}px`;
        findBar.style.right = `${findRight}px`;
    };

    const positionFindOverlay = () => {
        if (!(findOverlay instanceof HTMLElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        const style = getComputedStyle(outputBox);
        const borderTop = parseFloat(style.borderTopWidth) || 0;
        const borderLeft = parseFloat(style.borderLeftWidth) || 0;
        findOverlay.style.top = `${outputBox.offsetTop + borderTop}px`;
        findOverlay.style.left = `${outputBox.offsetLeft + borderLeft}px`;
        findOverlay.style.width = `${outputBox.clientWidth}px`;
        findOverlay.style.height = `${outputBox.clientHeight}px`;
    };

    const syncFindOverlayScroll = () => {
        if (!(findOverlayContent instanceof HTMLElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        findOverlayContent.style.transform = `translate(${-outputBox.scrollLeft}px, ${-outputBox.scrollTop}px)`;
    };

    const clearFindOverlay = () => {
        if (findOverlay instanceof HTMLElement) findOverlay.classList.add('hidden');
        if (findOverlayContent instanceof HTMLElement) findOverlayContent.textContent = '';
    };

    const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const computeMatches = (text, query) => {
        const q = String(query || '');
        if (!q) return [];
        const out = [];
        try {
            const re = new RegExp(escapeRegExp(q), 'gi');
            let m;
            while ((m = re.exec(text)) !== null) {
                out.push(m.index);
                if (m.index === re.lastIndex) re.lastIndex += 1;
            }
        } catch {
            return [];
        }
        return out;
    };

    const updateFindUi = () => {
        if (!findCount) return;
        const total = findState.matches.length;
        const current = total === 0 ? 0 : Math.min(findState.index + 1, total);
        findCount.innerText = `${current}/${total}`;
        if (findBar) findBar.classList.toggle('no-matches', !!findState.query && total === 0);
        if (findPrev instanceof HTMLButtonElement) findPrev.disabled = total === 0;
        if (findNext instanceof HTMLButtonElement) findNext.disabled = total === 0;
    };

    const renderFindOverlay = () => {
        if (!(findOverlay instanceof HTMLElement)) return;
        if (!(findOverlayContent instanceof HTMLElement)) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;

        if (!isFindVisible() || !findState.query || findState.index < 0 || findState.matches.length === 0) {
            clearFindOverlay();
            return;
        }

        positionFindOverlay();
        findOverlay.classList.remove('hidden');

        const text = outputBox.value || '';
        const total = findState.matches.length;
        const safeIndex = ((findState.index % total) + total) % total;
        const currentStart = findState.matches[safeIndex];
        const currentEnd = currentStart + findState.query.length;

        const maxMarks = 1500;
        const maxCharsForAll = 250000;
        const highlightAll = total <= maxMarks && text.length <= maxCharsForAll;

        if (!highlightAll) {
            const mark = document.createElement('mark');
            mark.className = 'current';
            mark.textContent = text.slice(currentStart, currentEnd);
            findOverlayContent.replaceChildren(
                document.createTextNode(text.slice(0, currentStart)),
                mark,
                document.createTextNode(text.slice(currentEnd))
            );
            syncFindOverlayScroll();
            return;
        }

        const frag = document.createDocumentFragment();
        let cursor = 0;
        for (const start of findState.matches) {
            const end = start + findState.query.length;
            if (start < cursor) continue;
            frag.appendChild(document.createTextNode(text.slice(cursor, start)));
            const mark = document.createElement('mark');
            mark.textContent = text.slice(start, end);
            if (start === currentStart) mark.className = 'current';
            frag.appendChild(mark);
            cursor = end;
        }
        frag.appendChild(document.createTextNode(text.slice(cursor)));
        findOverlayContent.replaceChildren(frag);
        syncFindOverlayScroll();
    };

    const scrollTextareaToIndex = (ta, index) => {
        if (!(ta instanceof HTMLTextAreaElement)) return;
        const text = ta.value || '';
        const clamped = Math.min(Math.max(index, 0), text.length);

        const style = getComputedStyle(ta);
        const lineHeight = parseFloat(style.lineHeight) || 18;
        const paddingTop = parseFloat(style.paddingTop) || 0;

        let lines = 0;
        for (let i = 0; i < clamped; i += 1) {
            if (text.charCodeAt(i) === 10) lines += 1; // '\n'
        }

        const caretTop = paddingTop + (lines * lineHeight);
        const viewTop = ta.scrollTop;
        const viewBottom = viewTop + ta.clientHeight;
        if (caretTop < viewTop || caretTop > (viewBottom - lineHeight)) {
            ta.scrollTop = Math.max(0, caretTop - (ta.clientHeight / 2));
        }
    };

    const selectMatch = (matchIndex) => {
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        if (!findState.query) return;
        if (!findState.matches.length) return;
        const total = findState.matches.length;
        const idx = ((matchIndex % total) + total) % total;
        const start = findState.matches[idx];
        const end = start + findState.query.length;
        findState.index = idx;
        try { outputBox.focus({ preventScroll: true }); } catch { outputBox.focus(); }
        outputBox.setSelectionRange(start, end, 'forward');
        scrollTextareaToIndex(outputBox, start);
        if (findInput instanceof HTMLInputElement) {
            try { findInput.focus({ preventScroll: true }); } catch { findInput.focus(); }
        }
        updateFindUi();
        renderFindOverlay();
    };

    const refreshMatches = ({ jumpToFirst = false, select = true } = {}) => {
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        if (!(findInput instanceof HTMLInputElement)) return;

        const q = findInput.value || '';
        findState.query = q;
        findState.matches = computeMatches(outputBox.value || '', q);

        if (findState.matches.length === 0) {
            findState.index = -1;
            updateFindUi();
            clearFindOverlay();
            return;
        }

        if (jumpToFirst || findState.index < 0 || findState.index >= findState.matches.length) {
            findState.index = 0;
        }

        if (select) {
            selectMatch(findState.index);
        } else {
            updateFindUi();
            renderFindOverlay();
        }
    };

    const openFind = () => {
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        if (!(findInput instanceof HTMLInputElement)) return;
        if (!findBar) return;

        positionOutputActions();
        positionFindBar();
        findBar.classList.remove('hidden');
        if (btnOutputSearch instanceof HTMLButtonElement) btnOutputSearch.classList.add('active');

        const hasSelection = outputBox.selectionStart !== outputBox.selectionEnd;
        if (hasSelection) {
            const selected = outputBox.value.slice(outputBox.selectionStart, outputBox.selectionEnd);
            const trimmed = (selected || '').trim();
            if (trimmed && trimmed.length <= 120 && !trimmed.includes('\n')) {
                findInput.value = trimmed;
            }
        }

        findInput.focus();
        findInput.select();
        refreshMatches({ jumpToFirst: true, select: true });
    };

    const closeFind = () => {
        if (!findBar) return;
        findBar.classList.add('hidden');
        clearFindOverlay();
        if (btnOutputSearch instanceof HTMLButtonElement) btnOutputSearch.classList.remove('active');
        if (outputBox instanceof HTMLTextAreaElement) outputBox.focus();
    };

    const toggleFind = () => {
        if (isFindVisible()) closeFind();
        else openFind();
    };

    window.addEventListener('resize', () => {
        positionOutputActions();
        if (!isFindVisible()) return;
        positionFindBar();
        positionFindOverlay();
        syncFindOverlayScroll();
    });

    window.addEventListener('keydown', (e) => {
        const isFind = (e.key === 'f' || e.key === 'F') && (e.ctrlKey || e.metaKey) && !e.altKey;
        if (!isFind) return;
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        if (document.activeElement !== outputBox && document.activeElement !== findInput) return;
        e.preventDefault();
        e.stopPropagation();
        toggleFind();
    }, true);

    if (findInput instanceof HTMLInputElement) {
        findInput.addEventListener('input', () => {
            refreshMatches({ jumpToFirst: true, select: true });
        });

        findInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeFind();
                return;
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                selectMatch(findState.index + (e.shiftKey ? -1 : 1));
            }
        });
    }

    if (findPrev) {
        findPrev.addEventListener('click', () => selectMatch(findState.index - 1));
    }
    if (findNext) {
        findNext.addEventListener('click', () => selectMatch(findState.index + 1));
    }
    if (findClose) {
        findClose.addEventListener('click', () => closeFind());
    }

    if (btnOutputSearch) {
        btnOutputSearch.addEventListener('click', () => toggleFind());
    }

    const execOutputCommand = (command) => {
        if (!(outputBox instanceof HTMLTextAreaElement)) return;
        try { outputBox.focus({ preventScroll: true }); } catch { outputBox.focus(); }
        try { document.execCommand(command); } catch { /* noop */ }
        const guide = document.getElementById('guide-overlay');
        if (guide) guide.classList.toggle('hidden', (outputBox.value || '').length > 0);
        positionOutputActions();
        if (isFindVisible()) positionFindBar();
        syncOutputUndoRedo();
        updateTotalTokens();
        updateStats();
        if (isFindVisible()) refreshMatches({ jumpToFirst: false, select: false });
        if (isFindVisible() && findInput instanceof HTMLInputElement) {
            try { findInput.focus({ preventScroll: true }); } catch { findInput.focus(); }
        }
    };

    if (btnOutputUndo) {
        btnOutputUndo.addEventListener('click', () => execOutputCommand('undo'));
    }
    if (btnOutputRedo) {
        btnOutputRedo.addEventListener('click', () => execOutputCommand('redo'));
    }

    window.addEventListener('repo2str:output-updated', () => {
        positionOutputActions();
        syncOutputUndoRedo();
        if (!isFindVisible()) return;
        positionFindBar();
        refreshMatches({ jumpToFirst: false, select: false });
    });

    outputBox?.addEventListener('scroll', () => {
        if (isFindVisible()) syncFindOverlayScroll();
    });

    if (outputBox instanceof HTMLTextAreaElement && typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
            positionOutputActions();
            if (!isFindVisible()) return;
            positionFindBar();
            positionFindOverlay();
            syncFindOverlayScroll();
        });
        ro.observe(outputBox);
    }

    outputBox?.addEventListener('input', (e) => {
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

        positionOutputActions();
        syncOutputUndoRedo();
        if (isFindVisible()) {
            positionFindBar();
            refreshMatches({ jumpToFirst: false, select: false });
        }
    });

}
