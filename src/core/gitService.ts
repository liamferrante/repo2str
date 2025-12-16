import * as cp from 'child_process';
import * as vscode from 'vscode';

export class GitService {
    static async getModifiedFiles(rootUri: vscode.Uri): Promise<string[]> {
        const rootPath = rootUri.fsPath;
        return new Promise((resolve) => {
            cp.execFile('git', ['status', '--porcelain', '-z'], { cwd: rootPath }, (err, stdout) => {
                if (err) {
                    resolve([]);
                    return;
                }
                
                // -z output uses NUL as separator, and does not quote paths.
                // It is much safer for parsing programmatic output.
                const modifiedPaths: string[] = [];
                const parts = stdout.split('\0');
                
                for (let i = 0; i < parts.length; i++) {
                    const part = parts[i];
                    if (!part || part.trim().length === 0) {continue;}

                    // Status code is first 2 chars (e.g., " M", "??", "R ")
                    const status = part.substring(0, 2);
                    let rawPath = part.substring(3);

                    if (status.includes('R') || status.includes('C')) {
                        // For renames in -z mode:
                        // ENTRY: "R  orig_path\0new_path"
                        // The loop will encounter "R  orig" at index i
                        // The next element (index i+1) is the new_path
                        if (i + 1 < parts.length) {
                            rawPath = parts[++i]; // Skip next part and use it as path
                        }
                    }

                    if (rawPath) {
                        // Repo-relative paths, normalized to forward slashes
                        modifiedPaths.push(rawPath.replace(/\\/g, '/'));
                    }
                }
                
                resolve(modifiedPaths);
            });
        });
    }
}
