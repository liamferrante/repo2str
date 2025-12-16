import * as vscode from 'vscode';
import { ContextManagerPanel } from './panels/ContextManagerPanel';

export function activate(context: vscode.ExtensionContext) {
    
    const disposable = vscode.commands.registerCommand('repo2str.open', async (uri?: vscode.Uri) => {
        let rootUri: vscode.Uri | undefined;
        let isSingleFile = false;

        // 1. Determine Context (Explorer click vs Command Palette)
        if (uri) {
            try {
                // Use workspace.fs instead of fs.lstatSync for remote/virtual support
                const stat = await vscode.workspace.fs.stat(uri);
                rootUri = uri;
                isSingleFile = (stat.type & vscode.FileType.Directory) === 0;
            } catch (e) {
                vscode.window.showErrorMessage("Error accessing path: " + e);
                return;
            }
        } 
        else if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
            if (vscode.workspace.workspaceFolders.length === 1) {
                rootUri = vscode.workspace.workspaceFolders[0].uri;
            } else {
                const picked = await vscode.window.showWorkspaceFolderPick({
                    placeHolder: "Select a workspace folder to scan",
                });
                if (!picked) {return;}
                rootUri = picked.uri;
            }
        } 
        else {
            vscode.window.showErrorMessage("REPO2STR: Please open a folder or workspace first.");
            return;
        }

        // 2. Launch Panel
        if (rootUri) {
            ContextManagerPanel.createOrShow(context.extensionUri, rootUri, isSingleFile);
        }
    });

    context.subscriptions.push(disposable);
}

export function deactivate() {}
