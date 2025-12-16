/**
 * Singleton for VS Code API
 * acquireVsCodeApi() can only be called once per session.
 * We export this instance for other modules to use.
 */
export const vscode = acquireVsCodeApi();
