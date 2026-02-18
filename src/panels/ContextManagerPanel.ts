import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import JSZip from 'jszip';
import { getRepoStructure } from '../repoScanner';
import { ExtensionSettings, GenerateRequest, ProgressData, FileRequest } from '../types';
import { OutputGenerator } from '../core/outputGenerator';
import { GitService } from '../core/gitService';
import {
    detectEol,
    normalizeEol,
    normalizeRestorePath,
    normalizeRestoreTextInput,
    parseProposedContent,
    parseRestoreText,
    RestoreDetectedFormat,
    RestoreNormalizedEol
} from '../core/restore';
import { WebviewHtmlTemplate } from './WebviewHtmlTemplate';

function normalizePosix(p: string): string {
    return path.posix.normalize(p);
}

function isChildOfUri(child: vscode.Uri, parent: vscode.Uri): boolean {
    if (child.scheme !== parent.scheme) {return false;}
    if (child.authority !== parent.authority) {return false;}

    const parentPath = normalizePosix(parent.path);
    const childPath = normalizePosix(child.path);

    if (childPath === parentPath) {return true;}

    const parentWithSlash = parentPath.endsWith('/') ? parentPath : parentPath + '/';
    return childPath.startsWith(parentWithSlash);
}

type RestoreItemStatus = 'create' | 'modify' | 'unchanged' | 'skipped';

interface RestorePreviewItem {
    path: string;
    status: RestoreItemStatus;
    detail?: string;
    defaultChecked: boolean;
    isBinary: boolean;
}

interface RestoreSessionItem {
    relPath: string;
    targetUri?: vscode.Uri;
    status: RestoreItemStatus;
    detail?: string;
    isBinary: boolean;
    proposedText?: string;
    proposedBytes?: Uint8Array;
    existingEol?: RestoreNormalizedEol;
}

interface RestoreSession {
    id: number;
    detectedFormat: RestoreDetectedFormat;
    repoRootInText?: string;
    items: Map<string, RestoreSessionItem>;
}

export class ContextManagerPanel {
    public static currentPanel: ContextManagerPanel | undefined;
    private readonly _panel: vscode.WebviewPanel;
    private _rootUri: vscode.Uri;
    private _generator: OutputGenerator;
    private _webviewHtmlTemplate: WebviewHtmlTemplate;
    private _isSingleFile: boolean;
    private _currentScanCancellationSource: vscode.CancellationTokenSource | null = null;
    private _currentGenerationCancellationSource: vscode.CancellationTokenSource | null = null;
    private _useGitIgnore: boolean = true;
    private _disposed: boolean = false;
    private readonly _disposables: vscode.Disposable[] = [];
    private _activeGenerationRequestId: number | null = null;

    private _restoreSession: RestoreSession | null = null;
    private _restoreSessionCounter: number = 0;

    private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, rootUri: vscode.Uri, isSingleFile: boolean) {
        this._panel = panel;
        this._rootUri = rootUri;
        this._isSingleFile = isSingleFile;
        this._generator = new OutputGenerator();
        this._webviewHtmlTemplate = new WebviewHtmlTemplate(extensionUri);

        this._panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'repo2str.svg');

        // Initialize HTML
        this._updateHtml();

        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
        this._panel.webview.onDidReceiveMessage(this._handleMessage.bind(this), null, this._disposables);
    }

    private async _updateHtml() {
        this._panel.webview.html = await this._webviewHtmlTemplate.getHtml(this._panel.webview);
    }

    public static createOrShow(extensionUri: vscode.Uri, rootUri: vscode.Uri, isSingleFile: boolean) {
        const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

        if (ContextManagerPanel.currentPanel) {
            ContextManagerPanel.currentPanel._panel.reveal(column);
            ContextManagerPanel.currentPanel._updateRoot(rootUri, isSingleFile);
            return;
        }

        const panel = vscode.window.createWebviewPanel(
            'repo2str.contextManager', 'REPO2STR', column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
                retainContextWhenHidden: true
            }
        );

        ContextManagerPanel.currentPanel = new ContextManagerPanel(panel, extensionUri, rootUri, isSingleFile);
    }

    private _updateRoot(newUri: vscode.Uri, isSingleFile: boolean) {
        this._rootUri = newUri;
        this._isSingleFile = isSingleFile;
        this._loadData(isSingleFile);
    }

    private _getSettings(): ExtensionSettings {
        const config = vscode.workspace.getConfiguration('repo2str');
        return {
            contentExclusionPatterns: config.get('contentExclusionPatterns') || [],
            excludeHiddenFromTree: config.get('excludeHiddenFromTree') || false,
            useExternalIcons: config.get('useExternalIcons', true)
        };
    }

    private _coerceFileUri(file: any): vscode.Uri | null {
        if (file?.uri && typeof file.uri === 'string') {
            try { return vscode.Uri.parse(file.uri); } catch { return null; }
        }
        return null;
    }

    private _getDefaultSaveUri(fileName: string): vscode.Uri {
        // Best practice: if root is not file-backed (remote/VFS), default to user home.
        try {
            if (this._rootUri.scheme === 'file') {
                return vscode.Uri.joinPath(this._rootUri, fileName);
            }
        } catch { /* ignore */ }
        return vscode.Uri.file(path.join(os.homedir(), fileName));
    }

    private _getRootName(uri: vscode.Uri): string {
        return uri.scheme === 'file'
            ? path.basename(uri.fsPath)
            : path.posix.basename(uri.path);
    }

    private _getRestoreBaseUri(): vscode.Uri {
        if (!this._isSingleFile) {return this._rootUri;}
        return this._rootUri.with({ path: path.posix.dirname(this._rootUri.path) });
    }

    private _toTargetUri(relPath: string): vscode.Uri {
        const segments = relPath.split('/').filter(s => s.length > 0);
        return vscode.Uri.joinPath(this._getRestoreBaseUri(), ...segments);
    }

    private _sameUriPath(a: vscode.Uri, b: vscode.Uri): boolean {
        return a.scheme === b.scheme &&
            a.authority === b.authority &&
            normalizePosix(a.path) === normalizePosix(b.path);
    }

    private async _handleDownloadOutput(data: any) {
        try {
            const text = (data?.text && typeof data.text === 'string') ? data.text : '';
            if (!text) {return;}
            const format = (data?.format === 'markdown' || data?.format === 'basic' || data?.format === 'xml') ? data.format : 'basic';

            const ext = format === 'markdown' ? 'md' : (format === 'xml' ? 'xml' : 'txt');

            let base = 'repo';
            try {
                // For non-file schemes, fsPath may be less meaningful but is still a stable string.
                base = path.basename(this._rootUri.fsPath || 'repo');
            } catch { /* ignore */ }

            const defaultName = `${base}.${ext}`;

            const uri = await vscode.window.showSaveDialog({
                defaultUri: this._getDefaultSaveUri(defaultName),
                filters: { 'Text Files': ['txt', 'md', 'xml'] }
            });
            if (!uri) {return;}

            await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
            this._panel.webview.postMessage({ command: 'toast', text: `Saved to ${path.basename(uri.fsPath)}` });
        } catch (e: any) {
            const msg = e?.message ? `Save failed: ${e.message}` : 'Save failed.';
            vscode.window.showErrorMessage(msg);
            this._panel.webview.postMessage({ command: 'toast', text: msg });
        }
    }

    private async _handleMessage(message: any) {
        const rootUri = this._rootUri;

        try {
            // Security: validate any incoming file URIs/paths
            if (message.data && Array.isArray(message.data.files)) {
                for (const file of message.data.files as FileRequest[]) {
                    const fileUri = this._coerceFileUri(file);
                    if (!fileUri) {throw new Error("Invalid file payload.");}

                    // Allow exact root (single-file case) or children (folder case)
                    if (!isChildOfUri(fileUri, rootUri)) {
                        console.error(`Security Block: ${fileUri.toString()}`);
                        throw new Error("Security Alert: Access denied.");
                    }
                }
            }

            switch (message.command) {
                case 'webviewReady':
                    this._loadData(this._isSingleFile);
                    return;

                case 'generate':
                    if (this._currentGenerationCancellationSource) {
                        try { this._currentGenerationCancellationSource.cancel(); } catch { /* ignore */ }
                        try { this._currentGenerationCancellationSource.dispose(); } catch { /* ignore */ }
                    }
                    const genCts = new vscode.CancellationTokenSource();
                    this._currentGenerationCancellationSource = genCts;
                    const requestId = (message?.data && typeof message.data.requestId === 'number') ? message.data.requestId : Date.now();
                    this._activeGenerationRequestId = requestId;

                    try {
                        const chunks = await this._generator.generateChunks(
                            message.data as GenerateRequest,
                            rootUri,
                            (c, t) => {
                                if (this._activeGenerationRequestId !== requestId) {return;}
                                this._panel.webview.postMessage({ command: 'generationProgress', requestId, current: c, total: t });
                            },
                            genCts.token
                        );

                        if (this._activeGenerationRequestId !== requestId) {return;}
                        if (chunks === null) {return;}

                        const MAX_CHUNK_CHARS = 200_000;
                        const wireChunks: string[] = [];
                        let totalChars = 0;

                        for (const chunk of chunks) {
                            if (!chunk || chunk.length === 0) {continue;}
                            for (let i = 0; i < chunk.length; i += MAX_CHUNK_CHARS) {
                                const part = chunk.slice(i, i + MAX_CHUNK_CHARS);
                                wireChunks.push(part);
                                totalChars += part.length;
                            }
                        }

                        await this._panel.webview.postMessage({
                            command: 'generationRenderStart',
                            requestId,
                            totalChars,
                            totalChunks: wireChunks.length
                        });

                        for (let i = 0; i < wireChunks.length; i++) {
                            if (genCts.token.isCancellationRequested) {return;}
                            if (this._activeGenerationRequestId !== requestId) {return;}

                            await this._panel.webview.postMessage({
                                command: 'generationRenderChunk',
                                requestId,
                                chunk: wireChunks[i],
                                index: i + 1,
                                total: wireChunks.length
                            });

                            if ((i + 1) % 10 === 0) {
                                await new Promise(resolve => setTimeout(resolve, 0));
                            }
                        }

                        if (!genCts.token.isCancellationRequested && this._activeGenerationRequestId === requestId) {
                            await this._panel.webview.postMessage({ command: 'generationRenderEnd', requestId });
                        }
                    } finally {
                        if (this._currentGenerationCancellationSource === genCts) {
                            try { genCts.dispose(); } catch { /* ignore */ }
                            this._currentGenerationCancellationSource = null;
                        }
                    }
                    return;

                case 'downloadOutput':
                    await this._handleDownloadOutput(message.data);
                    return;

                case 'exportZip':
                    await this._handleExportZip(message.data as GenerateRequest);
                    return;

                case 'cancel':
                    // Ignore stale cancels (e.g. if a new generation started).
                    if (typeof message.requestId === 'number' && this._activeGenerationRequestId !== message.requestId) {return;}

                    if (this._currentGenerationCancellationSource) {
                        try { this._currentGenerationCancellationSource.cancel(); } catch { /* ignore */ }
                        try { this._currentGenerationCancellationSource.dispose(); } catch { /* ignore */ }
                        this._currentGenerationCancellationSource = null;
                    }
                    const cancelledRequestId = typeof message.requestId === 'number' ? message.requestId : this._activeGenerationRequestId;
                    this._activeGenerationRequestId = null;
                    this._panel.webview.postMessage({ command: 'generationCancelled', requestId: cancelledRequestId });
                    return;

                case 'openFile': {
                    const fileUri = (message.uri && typeof message.uri === 'string')
                        ? vscode.Uri.parse(message.uri)
                        : null;

                    if (!fileUri) {throw new Error("Invalid file path.");}
                    if (!isChildOfUri(fileUri, rootUri)) {throw new Error("Security Alert: Access denied.");}

                    this._handleOpenFile(fileUri);
                    return;
                }

                case 'getGitStatus': {
                    // Git only makes sense for file-backed workspaces
                    if (this._isSingleFile || this._rootUri.scheme !== 'file') {
                        this._panel.webview.postMessage({ command: 'toast', text: 'Git status is only available for folders on the local filesystem.' });
                        return;
                    }
                    const modified = await GitService.getModifiedFiles(this._rootUri);
                    if (modified.length === 0) {this._panel.webview.postMessage({ command: 'toast', text: 'No Git changes found.' });}
                    else {this._panel.webview.postMessage({ command: 'gitStatusResult', modified });}
                    return;
                }

                case 'updateSettings': {
                    // Persist settings to Global (User) configuration
                    const config = vscode.workspace.getConfiguration('repo2str');
                    if (message.patterns) {await config.update('contentExclusionPatterns', message.patterns, vscode.ConfigurationTarget.Global);}
                    if (typeof message.excludeHiddenFromTree === 'boolean') {await config.update('excludeHiddenFromTree', message.excludeHiddenFromTree, vscode.ConfigurationTarget.Global);}
                    if (typeof message.useExternalIcons === 'boolean') {await config.update('useExternalIcons', message.useExternalIcons, vscode.ConfigurationTarget.Global);}

                    // Reload data to reflect changes
                    this._loadData(this._isSingleFile);
                    return;
                }

                case 'toggleGitIgnore':
                    if (typeof message.value === 'boolean') {
                        this._useGitIgnore = message.value;
                        this._loadData(this._isSingleFile);
                    }
                    return;

                case 'refresh': {
                    const requestId = typeof message.requestId === 'number' ? message.requestId : undefined;
                    this._loadData(this._isSingleFile, { showLoading: false, preserveState: true, requestId });
                    return;
                }

                case 'restorePreview':
                    await this._handleRestorePreview(message);
                    return;

                case 'restoreOpenDiff':
                    await this._handleRestoreOpenDiff(message);
                    return;

                case 'restoreApply':
                    await this._handleRestoreApply(message);
                    return;
            }
        } catch (err: any) {
            vscode.window.showErrorMessage("Error: " + err.message);

            // Decouple non-generation flows from generationCancelled
            if (message?.command === 'exportZip') {
                this._panel.webview.postMessage({ command: 'exportResult', ok: false, error: "Export failed: " + err.message });
                return;
            }
            if (message?.command === 'downloadOutput') {
                this._panel.webview.postMessage({ command: 'toast', text: "Save failed: " + err.message });
                return;
            }
            if (message?.command === 'restorePreview' || message?.command === 'restoreOpenDiff' || message?.command === 'restoreApply') {
                this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: "Restore failed: " + err.message });
                return;
            }

            // Only generation flows should impact generation UI state.
            if (message?.command === 'generate' || message?.command === 'cancel') {
                const requestId = (message?.data && typeof message.data.requestId === 'number')
                    ? message.data.requestId
                    : (typeof message?.requestId === 'number' ? message.requestId : undefined);
                this._panel.webview.postMessage({ command: 'generationCancelled', requestId });
            }
        }
    }

    private async _handleRestorePreview(message: any) {
        const text = (typeof message?.text === 'string')
            ? message.text
            : (typeof message?.data?.text === 'string' ? message.data.text : '');

        if (!text || text.trim().length === 0) {
            this._panel.webview.postMessage({ command: 'toast', text: 'Nothing to restore (output is empty).' });
            return;
        }

        const parseResult = parseRestoreText(text);
        const workspaceRootName = this._getRootName(this._rootUri);
        const rootNameCandidates = Array.from(new Set(
            [parseResult.repoRootInText, workspaceRootName].filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        ));

        const items = new Map<string, RestoreSessionItem>();
        const preview: RestorePreviewItem[] = [];
        let warningsCount = parseResult.warnings.length;

        // First, surface any per-entry parse errors as skipped items.
        for (const entry of parseResult.entries) {
            if (!entry.parseError) {continue;}

            const normalized = normalizeRestorePath(entry.rawPath, rootNameCandidates);
            const displayPath = normalized.ok ? normalized.relPath : (entry.rawPath || '(unknown path)');
            preview.push({
                path: displayPath,
                status: 'skipped',
                detail: entry.parseError,
                defaultChecked: false,
                isBinary: false
            });
        }

        const duplicates = new Map<string, number>();

        // Next, process valid entries (last occurrence wins).
        for (const entry of parseResult.entries) {
            if (entry.parseError) {continue;}

            const normalized = normalizeRestorePath(entry.rawPath, rootNameCandidates);
            if (!normalized.ok) {
                preview.push({
                    path: entry.rawPath || '(unknown path)',
                    status: 'skipped',
                    detail: normalized.reason,
                    defaultChecked: false,
                    isBinary: false
                });
                warningsCount++;
                continue;
            }

            const relPath = normalized.relPath;
            const dupCount = (duplicates.get(relPath) ?? 0) + 1;
            duplicates.set(relPath, dupCount);

            const contentRes = parseProposedContent(entry.rawContent ?? '');
            const proposed: RestoreSessionItem = {
                relPath,
                status: 'skipped',
                isBinary: contentRes.kind === 'binary',
            };

            if (contentRes.kind === 'binary') {
                proposed.proposedBytes = contentRes.bytes;
                proposed.detail = `Binary (${contentRes.expectedBytes.toLocaleString()} bytes)`;
            } else {
                proposed.proposedText = contentRes.text;
                if (contentRes.warnings.length > 0) {
                    proposed.detail = contentRes.warnings[0];
                    warningsCount += contentRes.warnings.length;
                }
            }

            if (dupCount > 1) {
                proposed.detail = proposed.detail
                    ? `${proposed.detail} (Duplicate path; last occurrence wins)`
                    : 'Duplicate path; last occurrence wins';
                warningsCount++;
            }

            items.set(relPath, proposed);
        }

        // Compare against disk to determine Create / Modify / Unchanged.
        const baseUri = this._getRestoreBaseUri();
        const decoder = new TextDecoder('utf-8');
        const encoder = new TextEncoder();

        for (const item of items.values()) {
            const targetUri = this._toTargetUri(item.relPath);

            if (!isChildOfUri(targetUri, baseUri)) {
                item.status = 'skipped';
                item.detail = 'Blocked: path is outside the workspace root.';
                warningsCount++;
                continue;
            }

            if (this._isSingleFile && !this._sameUriPath(targetUri, this._rootUri)) {
                item.status = 'skipped';
                item.detail = `Blocked: single-file restore can only write ${this._getRootName(this._rootUri)}.`;
                warningsCount++;
                continue;
            }

            item.targetUri = targetUri;

            let exists = false;
            try {
                await vscode.workspace.fs.stat(targetUri);
                exists = true;
            } catch {
                exists = false;
            }

            if (!exists) {
                item.status = 'create';
                continue;
            }

            if (item.isBinary && item.proposedBytes) {
                const currentBytes = await vscode.workspace.fs.readFile(targetUri);
                const same = Buffer.compare(Buffer.from(currentBytes), Buffer.from(item.proposedBytes)) === 0;
                item.status = same ? 'unchanged' : 'modify';
                continue;
            }

            const currentBytes = await vscode.workspace.fs.readFile(targetUri);
            const currentText = decoder.decode(currentBytes);
            const currentEol = detectEol(currentText);
            item.existingEol = currentEol;

            const proposedText = item.proposedText ?? '';
            const sameCanonical = normalizeRestoreTextInput(currentText) === normalizeRestoreTextInput(proposedText);
            if (sameCanonical) {
                item.status = 'unchanged';
                continue;
            }

            const normalizedProposed = normalizeEol(proposedText, currentEol);
            const bytesToWrite = encoder.encode(normalizedProposed);
            const sameBytes = Buffer.compare(Buffer.from(currentBytes), Buffer.from(bytesToWrite)) === 0;
            item.status = sameBytes ? 'unchanged' : 'modify';

            // Only surface EOL normalization as a detail when the file would be modified.
            // Webview textareas typically normalize line endings to LF, even if the source file is CRLF.
            if (!sameBytes && currentEol === '\r\n' && proposedText.includes('\n') && !proposedText.includes('\r\n')) {
                item.detail = item.detail ? `${item.detail} (Line endings normalized to CRLF)` : 'Line endings normalized to CRLF';
            }
        }

        // Build preview list and summary.
        let create = 0;
        let modify = 0;
        let unchanged = 0;
        let skipped = preview.length;

        const previewItemsFromSession: RestorePreviewItem[] = [];
        for (const item of items.values()) {
            if (item.status === 'create') {create++;}
            else if (item.status === 'modify') {modify++;}
            else if (item.status === 'unchanged') {unchanged++;}
            else if (item.status === 'skipped') {skipped++;}

            previewItemsFromSession.push({
                path: item.relPath,
                status: item.status,
                detail: item.detail,
                defaultChecked: item.status === 'create' || item.status === 'modify',
                isBinary: item.isBinary
            });
        }

        const statusOrder: Record<RestoreItemStatus, number> = { create: 0, modify: 1, unchanged: 2, skipped: 3 };
        const allPreviewItems = [...previewItemsFromSession, ...preview].sort((a, b) => {
            const sa = statusOrder[a.status] ?? 99;
            const sb = statusOrder[b.status] ?? 99;
            if (sa !== sb) {return sa - sb;}
            return a.path.localeCompare(b.path);
        });

        const sessionId = ++this._restoreSessionCounter;
        this._restoreSession = {
            id: sessionId,
            detectedFormat: parseResult.detectedFormat,
            repoRootInText: parseResult.repoRootInText,
            items
        };

        this._panel.webview.postMessage({
            command: 'restorePreviewResult',
            sessionId,
            detectedFormat: parseResult.detectedFormat,
            repoRootInText: parseResult.repoRootInText,
            summary: { create, modify, unchanged, skipped, warnings: warningsCount },
            items: allPreviewItems
        });
    }

    private async _handleRestoreOpenDiff(message: any) {
        const sessionId = typeof message?.sessionId === 'number'
            ? message.sessionId
            : (typeof message?.data?.sessionId === 'number' ? message.data.sessionId : NaN);

        const relPath = typeof message?.path === 'string'
            ? message.path
            : (typeof message?.data?.path === 'string' ? message.data.path : '');

        if (!this._restoreSession || this._restoreSession.id !== sessionId) {
            vscode.window.showErrorMessage('Restore preview expired. Run Restore Preview again.');
            return;
        }

        const item = this._restoreSession.items.get(relPath);
        if (!item || !item.targetUri) {
            vscode.window.showErrorMessage('Restore diff not available for this entry.');
            return;
        }

        if (item.isBinary) {
            vscode.window.showInformationMessage('Diff is not available for binary files.');
            return;
        }

        const leftUri = item.status === 'create'
            ? (await vscode.workspace.openTextDocument({ content: '' })).uri
            : item.targetUri;

        const rightDoc = await vscode.workspace.openTextDocument({ content: item.proposedText ?? '' });
        const title = `${item.status === 'create' ? 'Create' : 'Modify'}: ${relPath}`;
        await vscode.commands.executeCommand('vscode.diff', leftUri, rightDoc.uri, title);
    }

    private async _handleRestoreApply(message: any) {
        const sessionId = typeof message?.sessionId === 'number'
            ? message.sessionId
            : (typeof message?.data?.sessionId === 'number' ? message.data.sessionId : NaN);

        const selectedPaths: unknown[] = Array.isArray(message?.selectedPaths)
            ? message.selectedPaths
            : (Array.isArray(message?.data?.selectedPaths) ? message.data.selectedPaths : []);

        if (!this._restoreSession || this._restoreSession.id !== sessionId) {
            this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: 'Restore preview expired. Run Restore Preview again.' });
            return;
        }

        const selected = new Set(selectedPaths.filter((p: unknown): p is string => typeof p === 'string'));
        const toApply = Array.from(this._restoreSession.items.values())
            .filter(it => selected.has(it.relPath))
            .filter(it => it.status === 'create' || it.status === 'modify')
            .filter(it => !!it.targetUri);

        const createCount = toApply.filter(it => it.status === 'create').length;
        const modifyCount = toApply.filter(it => it.status === 'modify').length;

        if (toApply.length === 0) {
            this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: 'No Create/Modify files selected.' });
            return;
        }

        const affectedUris = new Set(toApply.map(it => it.targetUri!.toString()));
        const dirtyDocs = vscode.workspace.textDocuments.filter(d => d.isDirty && affectedUris.has(d.uri.toString()));
        if (dirtyDocs.length > 0) {
            const choice = await vscode.window.showWarningMessage(
                `${dirtyDocs.length} file(s) have unsaved changes. Restore will overwrite the on-disk version.`,
                { modal: true },
                'Proceed anyway',
                'Cancel'
            );
            if (choice !== 'Proceed anyway') {
                this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: 'Restore cancelled.' });
                return;
            }
        }

        const applyChoice = await vscode.window.showWarningMessage(
            `Restore will overwrite ${modifyCount} file(s) and create ${createCount} file(s).`,
            { modal: true },
            'Backup & Apply',
            'Apply without backup',
            'Cancel'
        );

        if (!applyChoice || applyChoice === 'Cancel') {
            this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: 'Restore cancelled.' });
            return;
        }

        const makeBackup = applyChoice === 'Backup & Apply';

        if (makeBackup) {
            const defaultName = `${this._getRootName(this._rootUri)}-repo2str-restore-backup.zip`;
            const backupUri = await vscode.window.showSaveDialog({
                defaultUri: this._getDefaultSaveUri(defaultName),
                filters: { 'Zip Files': ['zip'] }
            });

            if (!backupUri) {
                this._panel.webview.postMessage({ command: 'restoreApplyResult', ok: false, message: 'Backup cancelled.' });
                return;
            }

            const zip = new JSZip();
            const toBackup = toApply.filter(it => it.status === 'modify');
            const total = toBackup.length;
            let current = 0;
            this._panel.webview.postMessage({ command: 'restoreProgress', stage: 'Backing up', current: 0, total });

            for (const it of toBackup) {
                const bytes = await vscode.workspace.fs.readFile(it.targetUri!);
                zip.file(it.relPath, bytes);
                current++;
                if (current % 5 === 0 || current === total) {
                    this._panel.webview.postMessage({ command: 'restoreProgress', stage: 'Backing up', current, total });
                }
            }

            const buffer = await zip.generateAsync({ type: "nodebuffer" });
            await vscode.workspace.fs.writeFile(backupUri, buffer);
        }

        const encoder = new TextEncoder();

        const totalApply = toApply.length;
        let applied = 0;
        this._panel.webview.postMessage({ command: 'restoreProgress', stage: 'Applying', current: 0, total: totalApply });

        for (const it of toApply) {
            const targetUri = it.targetUri!;

            const segments = it.relPath.split('/').filter(Boolean);
            const parentUri = segments.length > 1
                ? vscode.Uri.joinPath(this._getRestoreBaseUri(), ...segments.slice(0, -1))
                : this._getRestoreBaseUri();

            await vscode.workspace.fs.createDirectory(parentUri);

            const bytesToWrite = it.isBinary && it.proposedBytes
                ? it.proposedBytes
                : encoder.encode(normalizeEol(it.proposedText ?? '', it.existingEol ?? '\n'));

            await vscode.workspace.fs.writeFile(targetUri, bytesToWrite);

            applied++;
            if (applied % 5 === 0 || applied === totalApply) {
                this._panel.webview.postMessage({ command: 'restoreProgress', stage: 'Applying', current: applied, total: totalApply });
            }
        }

        // Refresh tree after writes (recommended for restore UX).
        this._loadData(this._isSingleFile);

        this._panel.webview.postMessage({
            command: 'restoreApplyResult',
            ok: true,
            message: `Restored ${totalApply} file(s).`
        });
    }

    private async _loadData(
        isSingleFile: boolean,
        opts: { showLoading?: boolean; preserveState?: boolean; requestId?: number } = {}
    ) {
        if (this._currentScanCancellationSource) {
            try { this._currentScanCancellationSource.cancel(); } catch { /* ignore */ }
            try { this._currentScanCancellationSource.dispose(); } catch { /* ignore */ }
        }

        const myCts = new vscode.CancellationTokenSource();
        this._currentScanCancellationSource = myCts;

        const showLoading = opts.showLoading !== false;
        const preserveState = !!opts.preserveState;

        if (showLoading) {
            this._panel.webview.postMessage({ command: 'setLoading' });
        }

        const settings = this._getSettings();

        try {
            const data = await getRepoStructure(this._rootUri, {
                contentExclusionPatterns: settings.contentExclusionPatterns,
                excludePatternsFromTree: settings.excludeHiddenFromTree,
                useGitIgnore: this._useGitIgnore
            }, (progress: ProgressData) => {
                if (myCts.token.isCancellationRequested) {return;}
                this._panel.webview.postMessage({ command: 'updateProgress', progress });
            }, myCts.token);

            if (myCts.token.isCancellationRequested) {return;}

            this._panel.webview.postMessage({
                command: 'loadData',
                data,
                isSingleFile,
                canGit: !isSingleFile && this._rootUri.scheme === 'file',
                settings,
                preserveState,
                requestId: opts.requestId
            });
        } catch (error: any) {
            if (myCts.token.isCancellationRequested) {return;}
            const msg = error?.message ? String(error.message) : String(error);
            vscode.window.showErrorMessage('Error scanning repo: ' + msg);
            if (preserveState) {
                this._panel.webview.postMessage({ command: 'refreshError', requestId: opts.requestId, error: msg });
            }
        }
    }

    private async _handleOpenFile(fileUri: vscode.Uri) {
        try {
            const doc = await vscode.workspace.openTextDocument(fileUri);
            await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.One });
        } catch {
            vscode.window.showErrorMessage("Could not open file.");
        }
    }

    private async _handleExportZip(request: GenerateRequest) {
        let defaultName = 'repo.zip';
        try { defaultName = `${path.basename(this._rootUri.fsPath)}.zip`; } catch { }

        const uri = await vscode.window.showSaveDialog({
            defaultUri: this._getDefaultSaveUri(defaultName),
            filters: { 'Zip Files': ['zip'] }
        });

        // IMPORTANT: the webview disables buttons + shows overlay before sending exportZip.
        // If the user cancels the save dialog, we must re-enable + hide overlay.
        if (!uri) {
            this._panel.webview.postMessage({ command: 'exportResult', ok: false, cancelled: true });
            return;
        }

        const zip = new JSZip();
        const total = request.files.length;
        let current = 0;

        const toZipRelPath = (fileUri: vscode.Uri): string => {
            // zip paths must be forward-slashed
            const rel = path.posix.relative(this._rootUri.path, fileUri.path);
            return rel && rel.length > 0 ? rel : path.posix.basename(fileUri.path);
        };

        try {
            this._panel.webview.postMessage({ command: 'exportProgress', current: 0, total });

            for (const fileReq of request.files) {
                const fileUri = vscode.Uri.parse(fileReq.uri);

                const relPath = toZipRelPath(fileUri);

                if (fileReq.isDirectory) {
                    if (relPath && relPath.length > 0) {
                        zip.folder(relPath);
                    }
                } else if (fileReq.includeContent) {
                    try {
                        const content = await vscode.workspace.fs.readFile(fileUri);
                        zip.file(relPath, content);
                    } catch (e) {
                        console.error(`Failed to zip ${fileUri.toString()}`, e);
                    }
                } else {
                    // Structure only: empty placeholder keeps structure in zip
                    zip.file(relPath, "");
                }

                current++;
                if (current % 10 === 0) {
                    this._panel.webview.postMessage({ command: 'exportProgress', current, total });
                }
            }

            const buffer = await zip.generateAsync({ type: "nodebuffer" });
            await vscode.workspace.fs.writeFile(uri, buffer);

            this._panel.webview.postMessage({ command: 'toast', text: `Exported to ${path.basename(uri.fsPath)}` });
            this._panel.webview.postMessage({ command: 'exportResult', ok: true });
        } catch (e: any) {
            const msg = e?.message ? `Export failed: ${e.message}` : 'Export failed.';
            vscode.window.showErrorMessage(msg);
            this._panel.webview.postMessage({ command: 'exportResult', ok: false, error: msg });
        }
    }

    public dispose() {
        if (this._disposed) {return;}
        this._disposed = true;

        ContextManagerPanel.currentPanel = undefined;

        if (this._currentScanCancellationSource) {
            try { this._currentScanCancellationSource.cancel(); } catch { /* ignore */ }
            try { this._currentScanCancellationSource.dispose(); } catch { /* ignore */ }
        }
        if (this._currentGenerationCancellationSource) {
            try { this._currentGenerationCancellationSource.cancel(); } catch { /* ignore */ }
            try { this._currentGenerationCancellationSource.dispose(); } catch { /* ignore */ }
        }

        while (this._disposables.length) {
            try { this._disposables.pop()?.dispose(); } catch { /* ignore */ }
        }
    }
}
