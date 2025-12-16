/**
 * ICON LIBRARY
 * All UI icons live in `media/icons` and are referenced by URL (no inline SVG strings).
 */

const ICONS_DIR = new URL('../icons/', import.meta.url);
const BINARY_LABEL_HTML = `<span class="binary-label">BIN</span>`;
const ICON_BASE_URL = "https://unpkg.com/material-icon-theme@4.34.0/icons";

const EXTENSION_ICON_MAP = {
    "js": "javascript", "ts": "typescript", "json": "json", "css": "css", "html": "html",
    "md": "markdown", "py": "python", "go": "go", "rs": "rust", "java": "java", "c": "c",
    "cpp": "cpp", "php": "php", "rb": "ruby", "yml": "yaml", "xml": "xml"
};

const FILE_ICON_MAP = {
    "package.json": "nodejs",
    "tsconfig.json": "tsconfig",
    "readme.md": "readme",
    ".gitignore": "git",
    "dockerfile": "docker"
};

export function iconUrl(name) {
    const file = String(name || '').endsWith('.svg') ? String(name) : `${String(name)}.svg`;
    return new URL(file, ICONS_DIR).toString();
}

export function createIconImg(name, { size, className, alt } = {}) {
    const img = document.createElement('img');
    img.alt = alt ?? '';
    img.src = iconUrl(name);
    if (typeof size === 'number' && Number.isFinite(size)) {
        img.width = size;
        img.height = size;
    }
    if (className) img.className = className;
    return img;
}

export function hydrateIcons(root = document) {
    const scope = root instanceof Document ? root : (root instanceof HTMLElement ? root : document);
    const nodes = scope.querySelectorAll('img[data-icon]');
    nodes.forEach((img) => {
        if (!(img instanceof HTMLImageElement)) return;
        const name = img.dataset.icon;
        if (!name) return;

        const widthAttr = img.getAttribute('width');
        const heightAttr = img.getAttribute('height');
        const width = Number.parseInt(widthAttr || '16', 10);
        const height = Number.parseInt(heightAttr || String(width), 10);

        const span = document.createElement('span');
        span.className = 'ui-icon';
        span.dataset.icon = name;
        span.setAttribute('aria-hidden', 'true');
        span.style.setProperty('--ui-icon-url', `url("${iconUrl(name)}")`);
        span.style.width = `${Number.isFinite(width) ? width : 16}px`;
        span.style.height = `${Number.isFinite(height) ? height : 16}px`;

        img.replaceWith(span);
    });
}

export const ICON_EYE_OPEN = `<img src="${iconUrl('eye-open')}" alt="" width="16" height="16">`;
export const ICON_EYE_SLASH = `<img src="${iconUrl('eye-slash')}" alt="" width="16" height="16">`;
export const ICON_EYE_MIXED = `<img src="${iconUrl('eye-mixed')}" alt="" width="16" height="16">`;

export const ICON_FILE_INLINE = `<img src="${iconUrl('file')}" alt="" width="13" height="13">`;
export const ICON_CHECKBOX_INLINE = `<img src="${iconUrl('checkbox')}" alt="" width="13" height="13">`;
export const ICON_CREATE_INLINE = `<img src="${iconUrl('new-file')}" alt="" width="13" height="13">`;
export const ICON_MODIFY_INLINE = `<img src="${iconUrl('edit')}" alt="" width="13" height="13">`;
export const ICON_SKIPPED_INLINE = `<img src="${iconUrl('circle-slash')}" alt="" width="13" height="13">`;
export const ICON_WARNING_INLINE = `<img src="${iconUrl('warning')}" alt="" width="13" height="13">`;

function resolveExternalIconId(name) {
    const lowerName = String(name || '').toLowerCase();
    if (FILE_ICON_MAP[lowerName]) return FILE_ICON_MAP[lowerName];
    const parts = lowerName.split('.');
    if (parts.length > 1) {
        const ext = parts.pop();
        if (ext && EXTENSION_ICON_MAP[ext]) return EXTENSION_ICON_MAP[ext];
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

    const iconName = type === 'folder'
        ? (isOpenFolder ? 'folder-opened' : 'folder')
        : 'file';

    wrapper.appendChild(createIconImg(iconName, { alt: '' }));
    return wrapper;
}
