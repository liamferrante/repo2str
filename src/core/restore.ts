export type RestoreDetectedFormat = 'xml' | 'markdown' | 'basic';

export type RestoreNormalizedEol = '\n' | '\r\n';

export interface RestoreParseWarning {
    message: string;
    path?: string;
}

export interface RestoreParsedEntry {
    rawPath: string;
    rawContent?: string;
    parseError?: string;
}

export interface RestoreParseResult {
    detectedFormat: RestoreDetectedFormat;
    repoRootInText?: string;
    entries: RestoreParsedEntry[];
    warnings: RestoreParseWarning[];
}

export type RestoreNormalizePathResult =
    | { ok: true; relPath: string }
    | { ok: false; reason: string };

function countSubstring(haystack: string, needle: string): number {
    if (!needle) {return 0;}
    let count = 0;
    let idx = 0;
    while (true) {
        const next = haystack.indexOf(needle, idx);
        if (next === -1) {break;}
        count++;
        idx = next + needle.length;
    }
    return count;
}

function countRegexMatches(text: string, re: RegExp): number {
    if (!re.global) {
        throw new Error('countRegexMatches requires a global RegExp');
    }
    let count = 0;
    for (const _ of text.matchAll(re)) {count++;}
    return count;
}

export function detectRestoreFormat(text: string): RestoreDetectedFormat {
    const haystack = text || '';

    const xmlScore =
        countSubstring(haystack, '<file_path>') +
        countSubstring(haystack, '<file_content>') +
        countSubstring(haystack, '<codebase_context>');

    const markdownScore =
        countRegexMatches(haystack, /^###\s+/gm) +
        countRegexMatches(haystack, /^`{3,}/gm) +
        countRegexMatches(haystack, /^##\s+Code\b/gm);

    const basicScore =
        countRegexMatches(haystack, /^repo:\s+/gm) +
        countRegexMatches(haystack, /^File Structure:\s*$/gm) +
        // Prefer headers that look like paths to avoid counting arbitrary `key:` lines.
        countRegexMatches(haystack, /^[^\s][^:\n]*\/[^:\n]*:\s*$/gm);

    const max = Math.max(xmlScore, markdownScore, basicScore);
    const candidates: RestoreDetectedFormat[] = [];
    if (xmlScore === max) {candidates.push('xml');}
    if (markdownScore === max) {candidates.push('markdown');}
    if (basicScore === max) {candidates.push('basic');}

    // Tie-breaker: XML > Markdown > Basic
    if (candidates.includes('xml')) {return 'xml';}
    if (candidates.includes('markdown')) {return 'markdown';}
    return 'basic';
}

export function normalizeRestoreTextInput(text: string): string {
    return (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function parseRestoreText(text: string): RestoreParseResult {
    const normalized = normalizeRestoreTextInput(text);
    const detectedFormat = detectRestoreFormat(normalized);

    switch (detectedFormat) {
        case 'xml':
            return parseXml(normalized);
        case 'markdown':
            return parseMarkdown(normalized);
        case 'basic':
            return parseBasic(normalized);
        default:
            return parseXml(normalized);
    }
}

function parseBasic(text: string): RestoreParseResult {
    const warnings: RestoreParseWarning[] = [];
    const entries: RestoreParsedEntry[] = [];

    const rootMatch = text.match(/^repo:\s*(.+)\s*$/m);
    const repoRootInText = rootMatch?.[1]?.trim() || undefined;

    const lines = text.split('\n');

    type Header = { lineIndex: number; rawPath: string };
    const headers: Header[] = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const m = line.match(/^([^\s].*?):\s*$/);
        if (!m) {continue;}
        const candidate = m[1];
        const isRootPrefixed = repoRootInText
            ? (candidate === repoRootInText || candidate.startsWith(`${repoRootInText}/`))
            : false;

        const fallbackAccept = !repoRootInText && candidate.includes('/');

        if (isRootPrefixed || fallbackAccept) {
            headers.push({ lineIndex: i, rawPath: candidate });
        }
    }

    for (let i = 0; i < headers.length; i++) {
        const start = headers[i];
        const endLineIndex = (i + 1 < headers.length) ? headers[i + 1].lineIndex : lines.length;

        const contentStart = start.lineIndex + 1;
        const content = lines.slice(contentStart, endLineIndex).join('\n');
        entries.push({ rawPath: start.rawPath, rawContent: content });
    }

    if (entries.length === 0) {
        warnings.push({ message: 'No file blocks found in Basic format.' });
    }

    return { detectedFormat: 'basic', repoRootInText, entries, warnings };
}

function parseMarkdown(text: string): RestoreParseResult {
    const warnings: RestoreParseWarning[] = [];
    const entries: RestoreParsedEntry[] = [];

    const rootMatch = text.match(/^#\s*Repository:\s*(.+)\s*$/m);
    const repoRootInText = rootMatch?.[1]?.trim() || undefined;

    const lines = text.split('\n');

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const headerMatch = line.match(/^###\s+(.+?)\s*$/);
        if (!headerMatch) {
            i++;
            continue;
        }

        const rawPath = headerMatch[1];
        const fenceLine = lines[i + 1];
        const fenceMatch = typeof fenceLine === 'string' ? fenceLine.match(/^(`{3,})(.*)$/) : null;
        if (!fenceMatch) {
            warnings.push({ message: 'Markdown parse warning: missing opening fence after file header.', path: rawPath });
            entries.push({ rawPath, parseError: 'Missing opening code fence after header.' });
            i++;
            continue;
        }

        const fence = fenceMatch[1];
        const contentStart = i + 2;
        let j = contentStart;
        while (j < lines.length && lines[j].trimEnd() !== fence) {j++;}

        if (j >= lines.length) {
            warnings.push({ message: 'Markdown parse error: missing closing code fence.', path: rawPath });
            entries.push({ rawPath, parseError: 'Missing closing code fence (truncated input?).' });
            break;
        }

        const rawContent = lines.slice(contentStart, j).join('\n');
        entries.push({ rawPath, rawContent });

        i = j + 1;
    }

    if (entries.length === 0) {
        warnings.push({ message: 'No file blocks found in Markdown format.' });
    }

    return { detectedFormat: 'markdown', repoRootInText, entries, warnings };
}

function parseXml(text: string): RestoreParseResult {
    const warnings: RestoreParseWarning[] = [];
    const entries: RestoreParsedEntry[] = [];

    // Find <file>...</file> blocks and then parse tags within each block so we can surface per-file errors.
    const fileBlockRe = /<file>([\s\S]*?)<\/file>/g;
    const blocks = Array.from(text.matchAll(fileBlockRe));

    const rawPathsForRootDetect: string[] = [];

    for (const b of blocks) {
        const block = b[1] ?? '';
        const pathMatch = block.match(/<file_path>([\s\S]*?)<\/file_path>/);
        const contentMatch = block.match(/<file_content>([\s\S]*?)<\/file_content>/);

        if (!pathMatch) {
            warnings.push({ message: 'XML parse warning: <file> block missing <file_path>.' });
            continue;
        }

        const rawPath = xmlUnescape(pathMatch[1] ?? '').trim();
        if (rawPath) {rawPathsForRootDetect.push(rawPath);}

        if (!contentMatch) {
            warnings.push({ message: 'XML parse error: missing <file_content>.', path: rawPath });
            entries.push({ rawPath, parseError: 'Missing <file_content> (truncated input?).' });
            continue;
        }

        let rawContent = xmlUnescape(contentMatch[1] ?? '');

        // Formatter noise: it always inserts a newline immediately inside <file_content> and before </file_content>.
        rawContent = stripOneSurroundingNewline(rawContent);

        entries.push({ rawPath, rawContent });
    }

    const repoRootInText = detectRootNameFromPaths(rawPathsForRootDetect);

    if (entries.length === 0) {
        warnings.push({ message: 'No file blocks found in XML format.' });
    }

    return { detectedFormat: 'xml', repoRootInText, entries, warnings };
}

function stripOneSurroundingNewline(content: string): string {
    let out = content;

    if (out.startsWith('\n')) {
        out = out.slice(1);
    }

    if (out.endsWith('\n')) {
        out = out.slice(0, -1);
    }

    return out;
}

function xmlUnescape(escaped: string): string {
    const s = escaped ?? '';
    if (!s.includes('&')) {return s;}

    let out = '';
    let i = 0;

    while (i < s.length) {
        const ch = s[i];
        if (ch !== '&') {
            out += ch;
            i++;
            continue;
        }

        const semi = s.indexOf(';', i + 1);
        if (semi === -1) {
            out += '&';
            i++;
            continue;
        }

        const entity = s.slice(i + 1, semi);
        let decoded: string | null = null;

        switch (entity) {
            case 'lt': decoded = '<'; break;
            case 'gt': decoded = '>'; break;
            case 'amp': decoded = '&'; break;
            case 'apos': decoded = '\''; break;
            case 'quot': decoded = '"'; break;
            default: {
                // Numeric character references: &#...; or &#x...;
                if (entity.startsWith('#x') || entity.startsWith('#X')) {
                    const hex = entity.slice(2);
                    const code = Number.parseInt(hex, 16);
                    if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
                        decoded = String.fromCodePoint(code);
                    }
                } else if (entity.startsWith('#')) {
                    const dec = entity.slice(1);
                    const code = Number.parseInt(dec, 10);
                    if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
                        decoded = String.fromCodePoint(code);
                    }
                }
            }
        }

        if (decoded === null) {
            // Preserve unknown entities verbatim.
            out += '&' + entity + ';';
        } else {
            out += decoded;
        }

        i = semi + 1;
    }

    return out;
}

function detectRootNameFromPaths(rawPaths: string[]): string | undefined {
    const counts = new Map<string, number>();
    for (const p of rawPaths) {
        const cleaned = stripWrappingQuotesOrBackticks(p.trim()).replace(/\\/g, '/').replace(/^\/+/, '');
        const first = cleaned.split('/').filter(Boolean)[0];
        if (!first) {continue;}
        counts.set(first, (counts.get(first) ?? 0) + 1);
    }
    let best: { name: string; count: number } | undefined;
    for (const [name, count] of counts) {
        if (!best || count > best.count) {best = { name, count };}
    }
    return best?.name;
}

function stripWrappingQuotesOrBackticks(raw: string): string {
    const s = raw.trim();
    if (s.length >= 2) {
        const first = s[0];
        const last = s[s.length - 1];
        if ((first === '"' && last === '"') || (first === '\'' && last === '\'') || (first === '`' && last === '`')) {
            return s.slice(1, -1);
        }
    }
    return s;
}

export function normalizeRestorePath(rawPath: string, rootNameCandidates: string[] = []): RestoreNormalizePathResult {
    let p = stripWrappingQuotesOrBackticks((rawPath ?? '').trim());
    p = p.replace(/\\/g, '/');
    p = p.replace(/^\/+/, '');

    for (const rootName of rootNameCandidates) {
        if (!rootName) {continue;}
        const rn = stripWrappingQuotesOrBackticks(rootName.trim());
        if (!rn) {continue;}
        if (p.startsWith(`${rn}/`)) {
            p = p.slice(rn.length + 1);
            break;
        }
    }

    p = p.replace(/\/{2,}/g, '/');
    p = p.replace(/^\.\//, '');

    if (!p) {return { ok: false, reason: 'Empty path.' };}
    if (p.includes('\0')) {return { ok: false, reason: 'Invalid path.' };}
    if (p.includes('://')) {return { ok: false, reason: 'Blocked: looks like a URI.' };}
    if (/^[A-Za-z]:\//.test(p)) {return { ok: false, reason: 'Blocked: looks like an absolute Windows path.' };}

    const parts = p.split('/').filter(Boolean);
    if (parts.length === 0) {return { ok: false, reason: 'Empty path.' };}
    if (parts.some(seg => seg === '..')) {return { ok: false, reason: 'Blocked: path traversal.' };}
    if (parts.some(seg => seg === '.git')) {return { ok: false, reason: 'Blocked: .git paths are not restorable.' };}

    const relPath = parts.join('/');
    return { ok: true, relPath };
}

export interface RestoreBinaryParseResult {
    kind: 'binary';
    bytes: Uint8Array;
    expectedBytes: number;
}

export interface RestoreTextParseResult {
    kind: 'text';
    text: string;
    warnings: string[];
}

export type RestoreContentParseResult = RestoreBinaryParseResult | RestoreTextParseResult;

export function parseProposedContent(rawContent: string): RestoreContentParseResult {
    const text = rawContent ?? '';
    const firstNewline = text.indexOf('\n');
    const firstLine = firstNewline === -1 ? text : text.slice(0, firstNewline);

    const markerMatch = firstLine.match(/^\[Binary file: base64-encoded,\s*(\d+)\s*bytes\]\s*$/);
    if (!markerMatch) {
        return { kind: 'text', text, warnings: [] };
    }

    const expectedBytes = Number(markerMatch[1]);
    const rest = firstNewline === -1 ? '' : text.slice(firstNewline + 1);
    const base64 = rest.replace(/\s+/g, '');

    const warnings: string[] = [];

    const looksValidBase64 =
        base64.length > 0 &&
        base64.length % 4 === 0 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(base64) &&
        !/=.+=/.test(base64);

    if (!looksValidBase64 || !Number.isFinite(expectedBytes) || expectedBytes < 0) {
        warnings.push('Binary marker detected but base64 payload is invalid; treating as text.');
        return { kind: 'text', text, warnings };
    }

    const buf = Buffer.from(base64, 'base64');
    if (buf.byteLength !== expectedBytes) {
        warnings.push('Binary marker detected but decoded byte count did not match; treating as text.');
        return { kind: 'text', text, warnings };
    }

    return { kind: 'binary', bytes: new Uint8Array(buf), expectedBytes };
}

export function detectEol(text: string): RestoreNormalizedEol {
    const s = text ?? '';
    let crlf = 0;
    let lf = 0;

    for (let i = 0; i < s.length; i++) {
        const ch = s.charCodeAt(i);
        if (ch === 13 /* \r */) {
            if (s.charCodeAt(i + 1) === 10 /* \n */) {
                crlf++;
                i++; // skip \n
            }
        } else if (ch === 10 /* \n */) {
            lf++;
        }
    }

    // Prefer the dominant newline style; do not treat a few embedded CRLF sequences as "file is CRLF".
    return (crlf > lf && crlf > 0) ? '\r\n' : '\n';
}

export function normalizeEol(text: string, eol: RestoreNormalizedEol): string {
    const unified = (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (eol === '\n') {return unified;}
    return unified.replace(/\n/g, '\r\n');
}
