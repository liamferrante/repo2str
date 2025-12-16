function getProgressEls() {
    return {
        overlay: document.getElementById('gen-progress-overlay'),
        title: document.getElementById('gen-progress-title'),
        fill: document.getElementById('gen-progress-bar-fill'),
        percentText: document.getElementById('gen-percent'),
        countText: document.getElementById('gen-count'),
    };
}

export function resetProgressOverlay({ title, labelPrefix }) {
    const { overlay, title: titleEl, fill, percentText, countText } = getProgressEls();
    if (titleEl && typeof title === 'string') titleEl.innerText = title;
    if (fill) fill.style.width = '0%';
    if (percentText && typeof labelPrefix === 'string') percentText.innerText = `${labelPrefix}... 0%`;
    if (countText) countText.innerText = 'Initializing...';
    overlay?.classList.remove('hidden');
}

export function updateProgressOverlay({ title, labelPrefix, current, total }) {
    const safeTotal = typeof total === 'number' && total > 0 ? total : 0;
    const safeCurrent = typeof current === 'number' && current > 0 ? current : 0;
    const percent = safeTotal > 0 ? Math.round((safeCurrent / safeTotal) * 100) : 0;

    const { overlay, title: titleEl, fill, percentText, countText } = getProgressEls();
    if (titleEl && typeof title === 'string') titleEl.innerText = title;
    if (fill) fill.style.width = `${percent}%`;
    if (percentText && typeof labelPrefix === 'string') percentText.innerText = `${labelPrefix}... ${percent}%`;
    if (countText) countText.innerText = safeTotal > 0
        ? `${safeCurrent.toLocaleString()} / ${safeTotal.toLocaleString()}`
        : 'Initializing...';
    overlay?.classList.remove('hidden');
}

export function updateSecondaryProgressOverlay({ labelPrefix, current, total }) {
    // Back-compat: Stage 2 now reuses the primary bar in place (no layout shift).
    updateProgressOverlay({ labelPrefix, current, total });
}

export function hideProgressOverlay({ title } = {}) {
    const { overlay, title: titleEl } = getProgressEls();
    overlay?.classList.add('hidden');
    if (titleEl && typeof title === 'string') titleEl.innerText = title;
}
