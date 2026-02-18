import { store } from './state.js';
import {
    createTreeNodeIcon,
    createIconImg,
    iconUrl,
    ICON_EYE_OPEN,
    ICON_EYE_SLASH,
    ICON_EYE_MIXED,
    ICON_FILE_INLINE,
    ICON_CHECKBOX_INLINE
} from './icons.js';
import { cssPx, formatTokens } from './utils.js';
import { vscode } from './vscodeApi.js';

let ROW_HEIGHT = 24;

// --- VIRTUALIZATION LOGIC ---

export function sortAndRender() {
    if (!store.fileTreeData) return;
    // Keep token/sort metrics in sync with checkbox + eye toggles.
    updateStats();
    store.fileTreeData = sortNodes([...store.fileTreeData]);
    rebuildFlatList();
    renderVirtualTree();
}

function rerenderAfterSelectionChange() {
    if (store.sortState.column === 'size') {
        sortAndRender();
    } else {
        updateStats();
        renderVirtualTree();
    }
}

function sortNodes(nodes) {
    if (!nodes || !Array.isArray(nodes)) return [];
    return nodes.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        let comparison = 0;
        if (store.sortState.column === 'name') {
            comparison = (a.name || "").localeCompare(b.name || "");
        } else {
            const aTokens = (typeof a.selectedTokenEstimate === 'number' ? a.selectedTokenEstimate : 0);
            const bTokens = (typeof b.selectedTokenEstimate === 'number' ? b.selectedTokenEstimate : 0);
            comparison = aTokens - bTokens;
            if (comparison === 0) {
                const aTotal = (a.tokenEstimate || 0);
                const bTotal = (b.tokenEstimate || 0);
                comparison = aTotal - bTotal;
            }
            if (comparison === 0) comparison = (a.name || "").localeCompare(b.name || "");
        }
        return store.sortState.direction === 'asc' ? comparison : -comparison;
    }).map(node => {
        if (node.children) node.children = sortNodes(node.children);
        return node;
    });
}

function rebuildFlatList() {
    store.flatList = [];

    const traverse = (nodes, depth) => {
        for (const node of nodes) {
            if (node.hidden) continue;

            store.flatList.push({ node, depth });
            if (node.type === 'folder' && node.expanded && node.children) {
                traverse(node.children, depth + 1);
            }
        }
    };

    traverse(store.fileTreeData, 0);

    const phantom = document.getElementById('tree-phantom');
    if (phantom) phantom.style.height = `${store.flatList.length * ROW_HEIGHT}px`;
}

let scrollDebounce;
export function initVirtualScroll() {
    ROW_HEIGHT = cssPx('--ui-row-h', 24);

    const root = document.getElementById('tree-root');
    if (!root) return;
    root.addEventListener('scroll', () => {
        if (scrollDebounce) cancelAnimationFrame(scrollDebounce);
        scrollDebounce = requestAnimationFrame(() => {
            renderVirtualTree();
        });
    });
}

function renderVirtualTree() {
    const root = document.getElementById('tree-root');
    const phantom = document.getElementById('tree-phantom');
    if (!root || !phantom) return;

    const scrollTop = root.scrollTop;
    const viewportHeight = root.clientHeight;

    const buffer = 5;
    const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - buffer);
    const endIndex = Math.min(store.flatList.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + buffer);

    const existingRows = root.querySelectorAll('.tree-row');
    existingRows.forEach(el => el.remove());

    const visibleItems = store.flatList.slice(startIndex, endIndex);

    const fragment = document.createDocumentFragment();

    visibleItems.forEach((item, index) => {
        const absoluteIndex = startIndex + index;
        const top = absoluteIndex * ROW_HEIGHT;
        const row = buildRowHtml(item.node, item.depth, top);
        fragment.appendChild(row);
    });

    root.appendChild(fragment);
}

function buildRowHtml(node, depth, top) {
    const div = document.createElement('div');
    div.className = 'tree-row';
    if (node.binaryWarning) div.classList.add('binary-warning');

    div.style.top = `${top}px`;
    div.style.setProperty('--depth', String(depth));

    let arrowEl;
    if (node.type === 'folder') {
        const arrowBtn = document.createElement('button');
        arrowBtn.type = 'button';
        arrowBtn.className = 'arrow-wrapper';
        arrowBtn.classList.toggle('expanded', !!node.expanded);

        const arrowIcon = createIconImg(node.expanded ? 'chevron-down' : 'chevron-right', { alt: '' });
        arrowBtn.appendChild(arrowIcon);

        arrowBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            node.expanded = !node.expanded;
            arrowIcon.src = iconUrl(node.expanded ? 'chevron-down' : 'chevron-right');
            rebuildFlatList();
            renderVirtualTree();
        });

        arrowEl = arrowBtn;
    } else {
        const spacer = document.createElement('span');
        spacer.className = 'arrow-spacer';
        arrowEl = spacer;
    }
    div.appendChild(arrowEl);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!node.checked;

    if (node.type === 'folder' && !node.checked) {
        if (node.indeterminate) checkbox.indeterminate = true;
    }

			    checkbox.onchange = (e) => {
			        const wasIndeterminate = node.type === 'folder' && !!node.indeterminate && !node.checked;
			        let checked = e.target.checked;
			        // Match eye-toggle behavior: clicking an indeterminate folder unchecks all.
			        if (wasIndeterminate && checked) {
			            checked = false;
			            e.target.checked = false;
			        }
			        e.target.indeterminate = false;
			        node.checked = checked;
			        node.indeterminate = false;
	
	        if (node.type === 'folder') {
	            toggleChildrenRecursive(node, checked);
	        }

		        updateParentsFromRoot();
		        rerenderAfterSelectionChange();
		    };
	    div.appendChild(checkbox);

	    const iconEl = createTreeNodeIcon(
	        node.name,
	        node.type,
	        store.settings.useExternalIcons,
	        node.type === 'folder' && !!node.expanded,
	        !!node.isBinary
	    );
	    if (node.isIgnored) iconEl.classList.add('ignored');
	    div.appendChild(iconEl);

    const labelSpan = document.createElement('span');
    labelSpan.className = 'label-text';
    if (node.isIgnored) labelSpan.classList.add('ignored');
    if (node.type === 'file') labelSpan.classList.add('file-label');
    labelSpan.innerText = node.name;

    if (node.type === 'file') {
        labelSpan.onclick = () => {
            vscode.postMessage({ command: 'openFile', uri: node.uri });
        };
    } else {
        labelSpan.onclick = () => {
            node.expanded = !node.expanded;
            rebuildFlatList();
            renderVirtualTree();
        };
    }
    div.appendChild(labelSpan);

	    const tokenBadge = document.createElement('span');
	    tokenBadge.className = 'token-badge';
	    if (node.type === 'folder') tokenBadge.classList.add('folder-badge');
	    const selectedTokens = typeof node.selectedTokenEstimate === 'number' ? node.selectedTokenEstimate : 0;
	    const totalTokensForNode = node.tokenEstimate || 0;
	    tokenBadge.title = `Selected: ${selectedTokens.toLocaleString()} tokens\nTotal: ${totalTokensForNode.toLocaleString()} tokens`;
	    const selectedSpan = document.createElement('span');
	    selectedSpan.className = 'token-selected';
	    selectedSpan.textContent = formatTokens(selectedTokens);
	    tokenBadge.appendChild(selectedSpan);
	    if (selectedTokens !== totalTokensForNode) {
	        const totalSpan = document.createElement('span');
	        totalSpan.className = 'token-total';
	        totalSpan.textContent = `(${formatTokens(totalTokensForNode)})`;
	        tokenBadge.appendChild(totalSpan);
	    }
	
	    div.appendChild(tokenBadge);

    const eyeEl = document.createElement('button');
    eyeEl.type = 'button';
    eyeEl.className = 'toggle-content-btn';

    if (node.type === 'file') {
        eyeEl.innerHTML = node.includeContent ? ICON_EYE_OPEN : ICON_EYE_SLASH;
        if (!node.includeContent) eyeEl.classList.add('slashed');
        if (node.isBinary) {
            eyeEl.title = node.includeContent
                ? 'Binary file (content will be base64-encoded)'
                : 'Binary file (content hidden by default)';
            if (node.binaryWarning) eyeEl.classList.add('binary-warning');
        }
    } else {
        const state = getFolderContentState(node);
        if (state === 'all') {
            eyeEl.innerHTML = ICON_EYE_OPEN;
        } else if (state === 'none') {
            eyeEl.innerHTML = ICON_EYE_SLASH;
            eyeEl.classList.add('slashed');
        } else {
            eyeEl.innerHTML = ICON_EYE_MIXED;
        }
        if (node.binaryWarning) {
            eyeEl.classList.add('binary-warning');
            eyeEl.title = 'Contains binary content that is included';
        }
    }

		    eyeEl.addEventListener('click', (e) => {
		        e.stopPropagation();
		        if (node.type === 'file') {
		            node.includeContent = !node.includeContent;
        } else {
            const state = getFolderContentState(node);
            const newState = (state === 'none') ? true : false;
		            setFolderContentRecursive(node, newState);
		        }
		        rerenderAfterSelectionChange();
		    });
	    div.appendChild(eyeEl);

    return div;
}

// --- STATE HELPERS ---

function toggleChildrenRecursive(node, checked) {
    if (node.children) {
        node.children.forEach(child => {
            child.checked = checked;
            child.indeterminate = false;
            toggleChildrenRecursive(child, checked);
        });
    }
}

function setFolderContentRecursive(node, include) {
    node.includeContent = include;
    if (node.children) {
        node.children.forEach(c => setFolderContentRecursive(c, include));
    }
}

function getFolderContentState(node) {
    if (!node.children) return 'none';
    const states = [];
    const collect = (n) => {
        if (n.type === 'file') states.push(n.includeContent);
        if (n.children) n.children.forEach(collect);
    };
    collect(node);

    if (states.every(s => s === true)) return 'all';
    if (states.every(s => s === false)) return 'none';
    return 'mixed';
}

function updateParentsFromRoot() {
    const process = (nodes) => {
        let allChecked = true;
        let someChecked = false;

        for (const node of nodes) {
            if (node.type === 'folder' && node.children && node.children.length > 0) {
                const childState = process(node.children);
                node.checked = childState.all;
                node.indeterminate = !childState.all && childState.some;
                if (node.checked) someChecked = true;
                if (node.indeterminate) someChecked = true;
                if (!node.checked) allChecked = false;
            } else {
                if (node.checked) someChecked = true;
                else allChecked = false;
            }
        }
        if (nodes.length === 0) return { all: false, some: false };
        return { all: allChecked, some: someChecked };
    };

    process(store.fileTreeData);
}

export function updateParentFolders() {
    updateParentsFromRoot();
}

export function updateStats() {
    let totalFiles = 0;
    let selectedItemCount = 0;
    let hiddenContentCount = 0;
    let totalTokens = 0;

    const estimateStructureTokens = (n) => {
        const relPath = (typeof n.relativePath === 'string' && n.relativePath.length > 0) ? n.relativePath : n.name;
        // Heuristic: 1 token ~= 3 chars + small constant for header/format overhead.
        return Math.ceil(relPath.length / 3) + 4;
    };

    const walk = (node) => {
        if (!node) return { tokens: 0, hasBinaryWarning: false };

        if (node.type === 'file') {
            totalFiles++;

            const tokens = node.checked
                ? (node.includeContent ? (node.tokenEstimate || 0) : estimateStructureTokens(node))
                : 0;
            node.selectedTokenEstimate = tokens;

            const hasBinaryWarning = !!node.isBinary && !!node.checked && !!node.includeContent;
            node.binaryWarning = hasBinaryWarning;

            if (node.checked) selectedItemCount++;
            if (node.checked && node.includeContent) {
                totalTokens += (node.tokenEstimate || 0);
            } else if (node.checked) {
                hiddenContentCount++;
                totalTokens += tokens;
            }
            return { tokens, hasBinaryWarning };
        }

        let sum = 0;
        let hasBinaryWarning = false;
        if (node.children) {
            for (const child of node.children) {
                const childRes = walk(child);
                sum += childRes.tokens;
                if (childRes.hasBinaryWarning) hasBinaryWarning = true;
            }
        }

        if ((!node.children || node.children.length === 0) && node.checked) {
            const structureTokens = estimateStructureTokens(node);
            selectedItemCount++;
            totalTokens += structureTokens;
            sum = structureTokens;
        }

        node.selectedTokenEstimate = sum;
        node.binaryWarning = hasBinaryWarning;

        return { tokens: sum, hasBinaryWarning };
    };

    for (const root of store.fileTreeData) walk(root);

    const left = document.getElementById('stats-left');
    if (left) {
        left.innerHTML = `
            <div class="stat-group" title="Total Files Found">
                ${ICON_FILE_INLINE} <span>${formatTokens(totalFiles)}</span>
            </div>
            <span class="stat-separator">|</span>
            <div class="stat-group" title="Selected Items">
                ${ICON_CHECKBOX_INLINE} <span>${formatTokens(selectedItemCount)}</span>
            </div>
            <span class="stat-separator">|</span>
            <div class="stat-group" title="Files with Content Hidden">
                ${ICON_EYE_SLASH} <span>${formatTokens(hiddenContentCount)}</span>
            </div>
        `;
    }

    const right = document.getElementById('stats-right');
    if (right) right.innerHTML = `<span class="stat-label">Tokens:</span> <span class="stat-value">${formatTokens(totalTokens)}</span>`;

    const btnGen = document.getElementById('btn-generate');
    const btnExp = document.getElementById('btn-export');

    if (btnGen) btnGen.disabled = selectedItemCount === 0;
    if (btnExp) btnExp.disabled = selectedItemCount === 0;

    const outputBox = document.getElementById('output-box');
    const hasContent = outputBox && outputBox.value.trim().length > 0;
    ['btn-download', 'btn-copy', 'btn-clear', 'btn-restore'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = !hasContent;
    });
}
