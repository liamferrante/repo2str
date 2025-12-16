/**
 * ICON LIBRARY
 */
const OFFLINE_FILE_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M13.71 4.29L10.71 1.29L10 1H4L3 2V14L4 15H13L14 14V5L13.71 4.29ZM13 14H4V2H9V6H13V14ZM10 5V2L13 5H10Z" fill="currentColor"/></svg>`;
const BINARY_LABEL_HTML = `<span class="binary-label">BIN</span>`;
const OFFLINE_FOLDER_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.5 3H7.70996L6.85999 2.15002L6.51001 2H1.51001L1.01001 2.5V6.5V13.5L1.51001 14H14.51L15.01 13.5V9V3.5L14.5 3ZM13.99 11.49V13H1.98999V11.49V7.48999V7H6.47998L6.82996 6.84998L7.68994 5.98999H14V7.48999L13.99 11.49ZM13.99 5H7.48999L7.14001 5.15002L6.28003 6.01001H2V3.01001H6.29004L7.14001 3.85999L7.5 4.01001H14L13.99 5Z" fill="currentColor"/></svg>`;
const OFFLINE_FOLDER_OPEN_SVG = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.5 14H12.5L12.98 13.63L15.61 6.63L15.13 6H14V3.5L13.5 3H7.70996L6.84998 2.15002L6.5 2H1.5L1 2.5V13.5L1.5 14ZM2 3H6.29004L7.15002 3.84998L7.5 4H13V6H8.5L8.15002 6.15002L7.29004 7H3.5L3.03003 7.33997L2.03003 10.42L2 3ZM12.13 13H2.18994L3.85999 8H7.5L7.84998 7.84998L8.70996 7H14.5L12.13 13Z" fill="currentColor"/></svg>`;

// Eye Icons - MUST HAVE 'export'
export const ICON_EYE_OPEN = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
export const ICON_EYE_SLASH = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M1 1l22 22M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path></svg>`;
export const ICON_EYE_MIXED = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><line x1="8" y1="12" x2="16" y2="12"></line></svg>`;

// Footer Stats Icons
export const ICON_FILE_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>`;
export const ICON_CHECKBOX_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>`;
export const ICON_CREATE_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>`;
export const ICON_MODIFY_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path></svg>`;
export const ICON_SKIPPED_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M4.9 4.9l14.2 14.2"></path></svg>`;
export const ICON_WARNING_INLINE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86l-8.59 14.9A2 2 0 0 0 3.41 22h17.18a2 2 0 0 0 1.71-3.24l-8.59-14.9a2 2 0 0 0-3.42 0z"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg>`;

const ICON_BASE_URL = "https://unpkg.com/material-icon-theme@4.34.0/icons";
const EXTENSION_ICON_MAP = {
    "js": "javascript", "ts": "typescript", "json": "json", "css": "css", "html": "html",
    "md": "markdown", "py": "python", "go": "go", "rs": "rust", "java": "java", "c": "c",
    "cpp": "cpp", "php": "php", "rb": "ruby", "yml": "yaml", "xml": "xml"
};
const FILE_ICON_MAP = {
    "package.json": "nodejs", "tsconfig.json": "tsconfig", "readme.md": "readme",
    ".gitignore": "git", "dockerfile": "docker"
};

function resolveExternalIconId(name) {
    const lowerName = name.toLowerCase();
    if (FILE_ICON_MAP[lowerName]) return FILE_ICON_MAP[lowerName];
    const parts = lowerName.split('.');
    if (parts.length > 1) {
        const ext = parts.pop();
        if (EXTENSION_ICON_MAP[ext]) return EXTENSION_ICON_MAP[ext];
    }
    return 'file';
}

function getExternalFolderIconUrl(isOpen) {
    return `${ICON_BASE_URL}/${isOpen ? 'folder-open' : 'folder'}.svg`;
}

function getExternalFileIconUrl(filename) {
    const id = resolveExternalIconId(filename);
    return `${ICON_BASE_URL}/${id}.svg`;
}

export function createTreeNodeIcon(filename, type, useExternal, isOpenFolder = false, isBinary = false) {
    const wrapper = document.createElement('span');
    const forceOffline = type === 'file' && !!isBinary;
    wrapper.className = `node-icon ${(useExternal && !forceOffline) ? 'node-icon--external' : 'node-icon--offline'}`;
    if (type === 'file' && isBinary) wrapper.classList.add('node-icon--binary');

    if (type === 'file' && isBinary) {
        wrapper.innerHTML = BINARY_LABEL_HTML;
        return wrapper;
    }

    if (useExternal && !forceOffline) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = type === 'folder'
            ? getExternalFolderIconUrl(isOpenFolder)
            : getExternalFileIconUrl(filename);
        wrapper.appendChild(img);
        return wrapper;
    }

    if (type === 'folder') {
        wrapper.innerHTML = isOpenFolder ? OFFLINE_FOLDER_OPEN_SVG : OFFLINE_FOLDER_SVG;
    } else {
        wrapper.innerHTML = OFFLINE_FILE_SVG;
    }
    return wrapper;
}
