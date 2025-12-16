export interface RepoNode {
    name: string;
    uri: string;               // preserves scheme/authority for vscode.workspace.fs
    relativePath: string;
    type: 'file' | 'folder';
    children?: RepoNode[];
    isBinary?: boolean;
    isIgnored?: boolean;
    checked: boolean;
    indeterminate?: boolean;
    includeContent: boolean;
    tokenEstimate: number;
    expanded: boolean; // Required for virtual scrolling state
}

export interface ProgressData {
    message: string;
    itemsScanned: number;
}

export interface CrawlerOptions {
    contentExclusionPatterns: string[];
    excludePatternsFromTree: boolean;
    useGitIgnore: boolean;
}

export interface FileRequest {
    uri: string;        // authoritative location for vscode.workspace.fs reads
    includeContent: boolean;
    isBinary?: boolean;
    isDirectory?: boolean; // Structure-only entries (e.g., empty folders)
}

export interface GenerateRequest {
    files: FileRequest[];
    prompt?: string;
    format: 'basic' | 'xml' | 'markdown';
}

export interface ExtensionSettings {
    contentExclusionPatterns: string[];
    excludeHiddenFromTree: boolean;
    useExternalIcons: boolean;
}
