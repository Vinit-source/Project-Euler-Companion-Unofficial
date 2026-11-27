// Clickable actions above the first line of a Solution File: Run Solution, Submit Answer (when
// the submit feature is on) and Open Problem. The same commands are in the editor title bar.
import * as vscode from 'vscode';
import { inferProblemNumber } from '../solutions/files';

export interface SolutionLensSource {
	isSolutionFile(fsPath: string): boolean;
	submitEnabled: boolean;
}

export class SolutionLensProvider implements vscode.CodeLensProvider {
	private readonly emitter = new vscode.EventEmitter<void>();
	readonly onDidChangeCodeLenses = this.emitter.event;

	constructor(private readonly source: SolutionLensSource) {}

	/** Call when Solution Files appear or disappear, or the Solutions Folder changes. */
	refresh(): void {
		this.emitter.fire();
	}

	provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
		if (document.uri.scheme !== 'file' || !this.source.isSolutionFile(document.uri.fsPath)) {
			return [];
		}
		const id = inferProblemNumber(document.uri.fsPath);
		if (id === undefined) {
			return [];
		}
		const top = new vscode.Range(0, 0, 0, 0);
		const lenses: vscode.CodeLens[] = [];
		if (vscode.workspace.isTrusted) {
			lenses.push(
				new vscode.CodeLens(top, {
					title: '$(play) Run Solution',
					tooltip: 'Run this file and show its output',
					command: 'eulerCompanion.runSolution',
					arguments: [document.uri],
				}),
			);
		}
		if (this.source.submitEnabled) {
			lenses.push(
				new vscode.CodeLens(top, {
					title: '$(send) Submit Answer',
					tooltip: `Send your answer to Problem ${id} to Project Euler (asks you to confirm first)`,
					command: 'eulerCompanion.submitAnswer',
					arguments: [document.uri],
				}),
			);
		}
		lenses.push(
			new vscode.CodeLens(top, {
				title: '$(book) Open Problem',
				tooltip: `Show Problem ${id}`,
				command: 'eulerCompanion.openProblem',
				arguments: [id],
			}),
		);
		return lenses;
	}

	dispose(): void {
		this.emitter.dispose();
	}
}
