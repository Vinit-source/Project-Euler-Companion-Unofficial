// Problem tabs: one webview panel per problem (PLAN.md 5.7, 6.4 "Webview").
import * as vscode from 'vscode';
import type { ProblemService } from '../problems/service';

export class ProblemPanels implements vscode.Disposable {
	constructor(extensionUri: vscode.Uri, service: ProblemService, imageDir: string) {
		throw new Error('not implemented');
	}

	/** Opens the problem in its own tab, or reveals the existing tab. */
	open(id: number): Promise<void> {
		throw new Error('not implemented');
	}

	/** Problem id of the active problem tab, if a problem tab is active. */
	activeProblemId(): number | undefined {
		throw new Error('not implemented');
	}

	dispose(): void {
		throw new Error('not implemented');
	}
}
