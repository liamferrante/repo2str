import * as vscode from 'vscode';
import * as path from 'path';
import { GenerateRequest, FileRequest } from '../types';
import { IOutputFormatter, BasicFormatter, XmlFormatter, MarkdownFormatter } from '../outputFormatters';

export class OutputGenerator {
    private _wrapBase64(encoded: string, lineLength: number = 76): string {
        if (!encoded || encoded.length <= lineLength) {return encoded;}
        let out = '';
        for (let i = 0; i < encoded.length; i += lineLength) {
            out += encoded.slice(i, i + lineLength) + '\n';
        }
        return out.trimEnd();
    }

    public async generateChunks(
        request: GenerateRequest,
        rootUri: vscode.Uri,
        onProgress: (current: number, total: number) => void,
        token?: vscode.CancellationToken
    ): Promise<string[] | null> {

        const formatter = this._getFormatter(request.format);
        const chunks: string[] = [];
        const decoder = new TextDecoder('utf-8');

        // 1. Prompt
        let headerChunk = '';
        if (request.prompt && request.prompt.trim()) {
            headerChunk += `${request.prompt.trim()}\n\n`;
        }

        const rootName = this._getRootName(rootUri);

        // Precompute header paths as *relative display paths*, independent of local fsPaths
        const headerPaths = request.files.map(f => {
            const rel = this._toDisplayRelativePath(f, rootUri, rootName);
            return f.isDirectory ? (rel.endsWith('/') ? rel : `${rel}/`) : rel;
        });

        // 2. Header
        headerChunk += formatter.formatHeader(rootName, headerPaths);
        if (headerChunk.length > 0) {chunks.push(headerChunk);}

        // 3. Files
        const total = request.files.length;
        const batchSize = 10;
        let processed = 0;

        for (let i = 0; i < total; i += batchSize) {
            if (token?.isCancellationRequested) {return null;}

            const batch = request.files.slice(i, i + batchSize);
            const batchPromises = batch.map(async (req) => {
                if (token?.isCancellationRequested) {return "";}
                try {
                    if (req && req.includeContent && !req.isDirectory) {
                        const fileUri = this._toUri(req);
                        const relPath = this._toDisplayRelativePath(req, rootUri, rootName);
                        try {
                            const bytes = await vscode.workspace.fs.readFile(fileUri);
                            const content = req.isBinary
                                ? `[Binary file: base64-encoded, ${bytes.byteLength} bytes]\n${this._wrapBase64(Buffer.from(bytes).toString('base64'))}`
                                : decoder.decode(bytes);
                            return formatter.formatFile(relPath, content);
                        } catch (e: any) {
                            const msg = e?.message
                                ? `[Error reading file: ${relPath}] ${e.message}`
                                : `[Error reading file: ${relPath}]`;
                            return formatter.formatFile(relPath, msg);
                        }
                    }
                    return "";
                } finally {
                    processed++;
                    onProgress(processed, total);
                }
            });

            const results = await Promise.all(batchPromises);
            if (token?.isCancellationRequested) {return null;}
            const batchChunk = results.join("");
            if (batchChunk.length > 0) {chunks.push(batchChunk);}

            // Yield to event loop to allow cancellation check
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        // 4. Footer
        chunks.push(formatter.formatFooter());

        return chunks;
    }

    public async generate(
        request: GenerateRequest,
        rootUri: vscode.Uri,
        onProgress: (current: number, total: number) => void,
        token?: vscode.CancellationToken
    ): Promise<string | null> {
        const chunks = await this.generateChunks(request, rootUri, onProgress, token);
        if (chunks === null) {return null;}
        return chunks.join("");
    }

    private _toUri(req: FileRequest): vscode.Uri {
        return vscode.Uri.parse(req.uri);
    }

    private _getRootName(rootUri: vscode.Uri): string {
        return rootUri.scheme === 'file'
            ? path.basename(rootUri.fsPath)
            : path.posix.basename(rootUri.path);
    }

    private _toDisplayRelativePath(req: FileRequest, rootUri: vscode.Uri, rootName: string): string {
        const fileUri = this._toUri(req);

        // Prefer same-scheme/authority relative paths; fallback to fileUri.path if something is off.
        if (fileUri.scheme === rootUri.scheme && fileUri.authority === rootUri.authority) {
            const rel = path.posix.relative(rootUri.path, fileUri.path);
            if (!rel) {return rootName;}
            return path.posix.join(rootName, rel);
        }

        // Fallback (should not happen due to security checks)
        return path.posix.join(rootName, path.posix.basename(fileUri.path));
    }

    private _getFormatter(type: string): IOutputFormatter {
        switch (type) {
            case 'xml': return new XmlFormatter();
            case 'markdown': return new MarkdownFormatter();
            case 'basic': return new BasicFormatter();
            default: return new XmlFormatter();
        }
    }
}
