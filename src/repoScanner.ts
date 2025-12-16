import * as vscode from 'vscode';
import * as path from 'path';
import ignore from 'ignore';
import { minimatch } from 'minimatch';
import { isBinaryFile } from 'isbinaryfile';
import { RepoNode, CrawlerOptions, ProgressData } from './types';

interface IgnoreRule {
    manager: any;
    root: string; // POSIX relative path from repo root to the folder containing this .gitignore ("" for repo root)
}

function getNameFromUri(u: vscode.Uri): string {
    return u.scheme === 'file' ? path.basename(u.fsPath) : path.posix.basename(u.path);
}

function toBuffer(bytes: Uint8Array): Buffer {
    return Buffer.isBuffer(bytes)
        ? bytes
        : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

class AsyncLimiter {
    private _activeCount = 0;
    private readonly _queue: Array<() => void> = [];

    constructor(private readonly _maxConcurrency: number) {}

    private async _acquire(token?: vscode.CancellationToken): Promise<void> {
        if (token?.isCancellationRequested) {throw new Error('Cancelled');}

        if (this._activeCount < this._maxConcurrency) {
            this._activeCount++;
            return;
        }

        await new Promise<void>((resolve) => {
            this._queue.push(resolve);
        });

        if (token?.isCancellationRequested) {
            // Permit was transferred to us; return it.
            this._release();
            throw new Error('Cancelled');
        }
    }

    private _release(): void {
        const next = this._queue.shift();
        if (next) {
            // Transfer permit directly to the next waiter.
            next();
            return;
        }
        this._activeCount = Math.max(0, this._activeCount - 1);
    }

    public async run<T>(fn: () => Promise<T>, token?: vscode.CancellationToken): Promise<T> {
        await this._acquire(token);
        try {
            return await fn();
        } finally {
            this._release();
        }
    }
}

async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    const limit = Math.max(1, Math.floor(concurrency));
    const results: R[] = new Array(items.length);
    let nextIndex = 0;

    const workers = Array.from({ length: Math.min(limit, items.length) }, () => (async () => {
        while (true) {
            const index = nextIndex++;
            if (index >= items.length) {return;}
            results[index] = await mapper(items[index], index);
        }
    })());

    await Promise.all(workers);
    return results;
}

export async function getRepoStructure(
    rootUri: vscode.Uri,
    options: CrawlerOptions,
    onProgress?: (data: ProgressData) => void,
    token?: vscode.CancellationToken
): Promise<RepoNode[]> {

    try {
        if (token && token.isCancellationRequested) {throw new Error("Cancelled");}

        const fileReadLimiter = new AsyncLimiter(8);

        const stat = await vscode.workspace.fs.stat(rootUri);

        // Single File Case
        if ((stat.type & vscode.FileType.Directory) === 0) {
            const name = getNameFromUri(rootUri);
            let size = stat.size;
            let isBin = false;

            try {
                const result = await fileReadLimiter.run(async () => {
                    const bytes = await vscode.workspace.fs.readFile(rootUri);
                    return {
                        size: bytes.byteLength,
                        isBinary: await isBinaryFile(toBuffer(bytes), bytes.byteLength)
                    };
                }, token);
                size = result.size;
                isBin = result.isBinary;
            } catch (e: any) {
                if (e?.message === 'Cancelled') {throw e;}
                isBin = true;
            }

            const tokens = Math.ceil(size / 3);
            if (onProgress) {onProgress({ message: "Processing single file...", itemsScanned: 1 });}

            return [{
                name,
                uri: rootUri.toString(),
                relativePath: name,
                type: 'file',
                isBinary: isBin,
                checked: !isBin,
                indeterminate: false,
                includeContent: !isBin,
                tokenEstimate: tokens,
                isIgnored: false,
                expanded: false
            }];
        }

        const rootEntries = await vscode.workspace.fs.readDirectory(rootUri);
        const rootDirs = rootEntries.filter(([name, type]) =>
            (type & vscode.FileType.Directory) && name !== '.git'
        );

        const totalRootDirs = rootDirs.length;
        let processedRootDirs = 0;
        let totalItemsScanned = 0;

        const report = () => {
            if (token && token.isCancellationRequested) {return;}
            if (!onProgress) {return;}
            onProgress({
                message: `Scanning root folder ${processedRootDirs} of ${totalRootDirs}`,
                itemsScanned: totalItemsScanned
            });
        };

        const onRootDirFinished = () => {
            processedRootDirs++;
            report();
        };

        const incrementItemCount = () => {
            totalItemsScanned++;
            report();
        };

        const children = await crawlDirectory(
            rootUri,
            rootUri,
            [],
            options,
            incrementItemCount,
            onRootDirFinished,
            fileReadLimiter,
            token
        );

        // Wrap children in a visible root folder node so the tree shows the repo folder itself.
        const rootName = getNameFromUri(rootUri);
        const totalTokens = children.reduce((sum, n) => sum + (n.tokenEstimate || 0), 0);

        const rootNode: RepoNode = {
            name: rootName,
            uri: rootUri.toString(),
            relativePath: rootName,
            type: 'folder',
            children,
            checked: true,
            indeterminate: false,
            includeContent: true,
            tokenEstimate: totalTokens,
            isIgnored: false,
            expanded: true
        };

        return [rootNode];
    } catch (error: any) {
        if (error.message === "Cancelled") {throw error;}
        console.error("Root scan error:", error);
        return [];
    }
}

async function crawlDirectory(
    currentUri: vscode.Uri,
    rootUri: vscode.Uri,
    ignoreStack: IgnoreRule[],
    options: CrawlerOptions,
    onItemFound: () => void,
    onRootDirFinished: () => void,
    fileReadLimiter: AsyncLimiter,
    token?: vscode.CancellationToken
): Promise<RepoNode[]> {
    if (token && token.isCancellationRequested) {throw new Error("Cancelled");}

    const isRootDir = currentUri.path === rootUri.path;

    // POSIX-relative path from repo root to this directory ("" at repo root)
    const relativeToRoot = path.posix.relative(rootUri.path, currentUri.path);

    // 1) Process local .gitignore (stack)
    // Always parse .gitignore so we can still *display* ignored files when "Use .gitignore rules" is disabled.
    const currentIgnoreStack = [...ignoreStack];
    try {
        const gitignoreUri = vscode.Uri.joinPath(currentUri, '.gitignore');
        const bytes = await vscode.workspace.fs.readFile(gitignoreUri);
        const content = new TextDecoder('utf-8').decode(bytes);
        const ig = ignore().add(content);

        // IMPORTANT: store rule root as POSIX relative path ("" for repo root)
        currentIgnoreStack.push({ manager: ig, root: relativeToRoot });
    } catch {
        // No .gitignore or read error
    }

    let entries: [string, vscode.FileType][];
    try {
        entries = await vscode.workspace.fs.readDirectory(currentUri);
    } catch {
        return [];
    }

    const results = await mapWithConcurrency(entries, 32, async ([name, type]) => {
        if (token && token.isCancellationRequested) {throw new Error("Cancelled");}
        if (name === '.git') {return null;}

        // Skip Symlinks
        if (type & vscode.FileType.SymbolicLink) {return null;}

        const entryUri = vscode.Uri.joinPath(currentUri, name);
        const entryForwardPath = path.posix.relative(rootUri.path, entryUri.path); // POSIX

        // 2) Check GitIgnore Status (POSIX-safe, root-safe)
        let matchesGitIgnore = false;
        for (const rule of currentIgnoreStack) {
            // Ensure nested .gitignore rules only apply within their subtree.
            // Without this, path.posix.relative(rule.root, entryForwardPath) can contain ".."
            // which can lead to unexpected ignores.
            if (rule.root && rule.root.length > 0) {
                const rootPrefix = rule.root.endsWith('/') ? rule.root : (rule.root + '/');
                if (entryForwardPath !== rule.root && !entryForwardPath.startsWith(rootPrefix)) {continue;}
            }

            // If rule.root is "" (repo root), the path tested should be entryForwardPath as-is.
            const relToRule = rule.root
                ? path.posix.relative(rule.root, entryForwardPath)
                : entryForwardPath;

            const testPath = relToRule && relToRule.length > 0 ? relToRule : name;
            if (testPath && rule.manager.ignores(testPath)) {
                matchesGitIgnore = true;
                break;
            }
        }

        if (matchesGitIgnore && options.useGitIgnore) {
            if (isRootDir && (type & vscode.FileType.Directory)) {onRootDirFinished();}
            return null;
        }

        if (type & vscode.FileType.Directory) {
            const children = await crawlDirectory(
                entryUri,
                rootUri,
                currentIgnoreStack,
                options,
                onItemFound,
                onRootDirFinished,
                fileReadLimiter,
                token
            );

            const folderTokens = children.reduce((sum, child) => sum + (child.tokenEstimate || 0), 0);
            const node: RepoNode = {
                name,
                uri: entryUri.toString(),
                relativePath: entryForwardPath,
                type: 'folder',
                children,
                checked: !matchesGitIgnore,
                indeterminate: false,
                includeContent: true,
                tokenEstimate: folderTokens,
                isIgnored: matchesGitIgnore,
                expanded: false
            };

            if (isRootDir) {onRootDirFinished();}
            return node;
        }

        onItemFound();

        const matchedExclusion = options.contentExclusionPatterns.some(pattern =>
            minimatch(entryForwardPath, pattern, { dot: true, nocase: true, matchBase: true })
        );

        if (matchedExclusion && options.excludePatternsFromTree) {
            return null;
        }

        let isBinary = false;
        let size = 0;
        try {
            const result = await fileReadLimiter.run(async () => {
                const bytes = await vscode.workspace.fs.readFile(entryUri);
                return {
                    size: bytes.byteLength,
                    isBinary: await isBinaryFile(toBuffer(bytes), bytes.byteLength)
                };
            }, token);
            size = result.size;
            isBinary = result.isBinary;
        } catch (e: any) {
            if (e?.message === 'Cancelled') {throw e;}
            isBinary = true;
            try {
                const entryStat = await vscode.workspace.fs.stat(entryUri);
                size = entryStat.size;
            } catch {
                size = 0;
            }
        }

        let includeContent = !isBinary;
        if (includeContent && matchedExclusion) {includeContent = false;}

        const tokenEstimate = Math.ceil(size / 3);

        return {
            name,
            uri: entryUri.toString(),
            relativePath: entryForwardPath,
            type: 'file',
            isBinary,
            checked: !isBinary && !matchesGitIgnore,
            indeterminate: false,
            includeContent,
            tokenEstimate,
            isIgnored: matchesGitIgnore,
            expanded: false
        };
    });

    const nodes = results.filter((n): n is RepoNode => !!n);

    return nodes.sort((a, b) => {
        if (a.type === b.type) {return a.name.localeCompare(b.name);}
        return a.type === 'folder' ? -1 : 1;
    });
}
