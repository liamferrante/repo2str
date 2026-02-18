export class StateStore {
    constructor() {
        this.fileTreeData = []; // Hierarchical data
        this.flatList = []; // Flattened visible list for virtual scrolling
        this.sortState = { column: 'name', direction: 'asc' }; 
        this.settings = {
            useExternalIcons: true,
            excludeHiddenFromTree: false
        };
        this.previousText = "";
        this.activeGenerationRequestId = 0;
        this.activeRefreshRequestId = 0;
        this.isRegexMode = false;
        this.isGlobMode = false;
        this.useGitIgnore = true; 
    }

    reset() {
        this.fileTreeData = [];
        this.flatList = [];
    }
}

export const store = new StateStore();
