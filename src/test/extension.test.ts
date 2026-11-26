import * as assert from 'assert';
import * as vscode from 'vscode';

const EXTENSION_ID = 'TODO-publisher.euler-companion';

const EXPECTED_COMMANDS = [
	'eulerCompanion.openProblem',
	'eulerCompanion.createSolution',
	'eulerCompanion.runSolution',
	'eulerCompanion.refreshProblems',
	'eulerCompanion.markSolved',
	'eulerCompanion.markUnsolved',
	'eulerCompanion.signIn',
	'eulerCompanion.signOut',
	'eulerCompanion.syncProgress',
	'eulerCompanion.submitAnswer',
];

suite('Euler Companion smoke test', () => {
	test('activates and registers all ten commands', async () => {
		const ext = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(ext, `extension ${EXTENSION_ID} not found`);
		await ext.activate();
		assert.strictEqual(ext.isActive, true);
		const all = new Set(await vscode.commands.getCommands(true));
		for (const id of EXPECTED_COMMANDS) {
			assert.ok(all.has(id), `command ${id} is not registered`);
		}
	});
});
