import * as assert from 'assert';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

const EXTENSION_ID = 'TODO-publisher.euler-companion';

suite('Account features switched on (development only)', () => {
	test('a Solution File shows Run Solution and Submit Answer buttons', async function () {
		this.timeout(30_000);
		assert.strictEqual(process.env.EULER_COMPANION_DEV_FEATURES, 'sync,submit');
		const ext = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(ext);
		await ext.activate();
		assert.ok(
			(await vscode.commands.getCommands(true)).includes('eulerCompanion.submitAnswer'),
			'submit command missing',
		);

		const folder = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'euler-submit-')));
		const config = vscode.workspace.getConfiguration('eulerCompanion');
		try {
			const solution = path.join(folder, '0001-placeholder.py');
			await fsp.writeFile(solution, 'print("PLACEHOLDER")\n');
			await config.update('solutionsFolder', folder, vscode.ConfigurationTarget.Global);

			const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(solution));
			await vscode.window.showTextDocument(doc);
			let commands: string[] = [];
			for (let i = 0; i < 40 && !commands.includes('eulerCompanion.submitAnswer'); i++) {
				await new Promise((r) => setTimeout(r, 250));
				const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', doc.uri, 10);
				commands = (lenses ?? []).map((l) => l.command?.command ?? '');
			}
			assert.ok(commands.includes('eulerCompanion.runSolution'), `got: ${commands.join(', ')}`);
			assert.ok(commands.includes('eulerCompanion.submitAnswer'), `no Submit Answer button, got: ${commands.join(', ')}`);
		} finally {
			await config.update('solutionsFolder', undefined, vscode.ConfigurationTarget.Global);
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');
			await fsp.rm(folder, { recursive: true, force: true });
		}
	});
});
