import * as vscode from 'vscode';
import { resolveFeatures } from './features';

export const COMMAND_IDS = [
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
] as const;

export function activate(context: vscode.ExtensionContext): void {
	const features = resolveFeatures(context.extensionMode === vscode.ExtensionMode.Development, process.env);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.sync', features.sync);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.submit', features.submit);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.account', features.sync || features.submit);

	for (const id of COMMAND_IDS) {
		context.subscriptions.push(
			vscode.commands.registerCommand(id, () => {
				void vscode.window.showInformationMessage(`Euler Companion: ${id} is not implemented yet.`);
			}),
		);
	}
}

export function deactivate(): void {}
