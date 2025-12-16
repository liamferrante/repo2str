export function cssPx(varName, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
}

export function globToRegex(glob) {
    try {
        const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&'); 
        return new RegExp(escaped.replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
    } catch (e) { return null; }
}

export function formatTokens(n) {
    if (!n) return '0';
    if (n < 1000) return String(n);
    
    // REQ 1: Capitals B, M, K
    if (n >= 1_000_000_000) {
        return (n / 1_000_000_000).toFixed(1) + 'B';
    }
    if (n >= 1_000_000) {
        return (n / 1_000_000).toFixed(1) + 'M';
    }
    // 1k to 999.9k
    return (n / 1000).toFixed(1) + 'K';
}

export function showToast(message) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerText = message;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }, 2500); 
}

export function updateTotalTokens() {
    const outputBox = document.getElementById('output-box');
    const outputVal = outputBox instanceof HTMLTextAreaElement ? outputBox.value : "";
    const totalLen = outputVal.length; 
    
    // Heuristic: 1 token ~= 3 chars
    const estTokens = Math.ceil(totalLen / 3);
    
    const el = document.getElementById('total-token-count');
    // REQ 2: Apply K/M/B formatting to Total Tokens
    if (el) el.innerHTML = `Total Tokens: <b>${formatTokens(estTokens)}</b>`;
}
