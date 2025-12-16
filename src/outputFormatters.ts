export interface IOutputFormatter {
    formatHeader(rootName: string, filePaths: string[]): string;
    formatFile(relativePath: string, content: string): string;
    formatFooter(): string;
}

/**
 * BASIC FORMATTER
 * Simple list + `path:\ncontent` blocks. Minimal delimiters.
 */
export class BasicFormatter implements IOutputFormatter {
    formatHeader(rootName: string, filePaths: string[]): string {
        return `repo: ${rootName}\n\nFile Structure:\n${filePaths.join('\n')}\n\n`;
    }

    formatFile(relativePath: string, content: string): string {
        return `${relativePath}:\n${content}\n\n`;
    }

    formatFooter(): string { return ""; }
}

/**
 * XML FORMATTER (Recommended)
 */
export class XmlFormatter implements IOutputFormatter {
    formatHeader(rootName: string, filePaths: string[]): string {
        return `<codebase_context>\n<repository_structure>\n${filePaths.map(p => {
            const tag = p.endsWith('/') ? 'directory' : 'file';
            return `  <${tag} path="${this.escapeXml(p)}" />`;
        }).join('\n')}\n</repository_structure>\n<source_files>\n`;
    }

    formatFile(relativePath: string, content: string): string {
        return `
<file>
<file_path>${this.escapeXml(relativePath)}</file_path>
<file_content>
${this.escapeXml(content)}
</file_content>
</file>
`;
    }

    formatFooter(): string { return "</source_files>\n</codebase_context>"; }

    private escapeXml(unsafe: string): string {
        return unsafe.replace(/[<>&'"]/g, c => {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
                default: return c;
            }
        });
    }
}

/**
 * MARKDOWN FORMATTER
 * Uses dynamic fencing to remain valid even if the code contains backticks.
 */
export class MarkdownFormatter implements IOutputFormatter {
    formatHeader(rootName: string, filePaths: string[]): string {
        const paths = filePaths.map(p => `- ${p}`);
        return `# Repository: ${rootName}\n\n## File Structure\n${paths.join('\n')}\n\n## Code\n\n`;
    }

    formatFile(relativePath: string, content: string): string {
        const base = relativePath.split('/').pop() || relativePath;
        const ext = base.includes('.') && !base.startsWith('.') ? (base.split('.').pop() || '') : '';

        const matches = content.match(/`+/g);
        const maxBackticks = matches ? Math.max(...matches.map(m => m.length)) : 0;
        const fenceLength = Math.max(3, maxBackticks + 1);
        const fence = '`'.repeat(fenceLength);

        return `### ${relativePath}\n${fence}${ext}\n${content}\n${fence}\n\n`;
    }

    formatFooter(): string { return ""; }
}
