import * as vscode from 'vscode';
import { randomBytes } from 'crypto';

export class WebviewHtmlTemplate {
    constructor(private extensionUri: vscode.Uri) {}

    private getNonce(): string {
        return randomBytes(16).toString('base64url');
    }

    public async getHtml(webview: vscode.Webview): Promise<string> {
        const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'js', 'webview.js'));
        const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'css', 'style.css'));
        const htmlUri = vscode.Uri.joinPath(this.extensionUri, 'media', 'index.html');

        const nonce = this.getNonce();

        // Read the HTML file
        const htmlBytes = await vscode.workspace.fs.readFile(htmlUri);
        let htmlContent = new TextDecoder().decode(htmlBytes);

        // Content Security Policy
        const csp = `<meta http-equiv="Content-Security-Policy" content="` +
            `default-src 'none'; ` +
            `script-src ${webview.cspSource} 'nonce-${nonce}'; ` +
            `style-src ${webview.cspSource}; ` +
            `style-src-attr 'unsafe-inline'; ` +
            `img-src ${webview.cspSource} data: https://unpkg.com;` +
        `">`;

        // Replacements
        htmlContent = htmlContent
            .replace('<!-- CSP_PLACEHOLDER -->', csp)
            .replace('STYLE_URI', cssUri.toString())
            .replace('JS_URI', jsUri.toString())
            .replace('NONCE_PLACEHOLDER', nonce);

        return htmlContent;
    }
}
