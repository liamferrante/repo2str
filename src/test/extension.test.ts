import * as assert from 'assert';

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from 'vscode';
import { parseRestoreText } from '../core/restore';
// import * as myExtension from '../../extension';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('Sample test', () => {
		assert.strictEqual(-1, [1, 2, 3].indexOf(5));
		assert.strictEqual(-1, [1, 2, 3].indexOf(0));
	});

    test('Restore XML unescape decodes once', () => {
        const xml = [
            '<codebase_context>',
            '<source_files>',
            '<file>',
            '<file_path>repo/foo.txt</file_path>',
            '<file_content>',
            'case \'&amp;apos;\';',
            'case \'&amp;quot;\';',
            '</file_content>',
            '</file>',
            '</source_files>',
            '</codebase_context>'
        ].join('\n');

        const res = parseRestoreText(xml);
        assert.strictEqual(res.detectedFormat, 'xml');
        assert.strictEqual(res.entries.length, 1);
        assert.strictEqual(res.entries[0].rawContent, "case '&apos;';\ncase '&quot;';");
    });
});
