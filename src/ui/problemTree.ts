// TreeDataProvider for the sidebar list (PLAN.md 5.7).
import * as vscode from 'vscode';
import type { ProblemSummary } from '../site/parse';
import type { GroupId } from './treeModel';

export type TreeNode = { type: 'group'; id: GroupId } | { type: 'problem'; group: GroupId; problem: ProblemSummary };

export interface ProblemTreeSource {
	list(): readonly ProblemSummary[] | undefined;
	/** Called when the view becomes visible and has no list yet, or the list is stale. */
	ensureList(): Promise<void>;
	solved(): ReadonlySet<number>;
	withFiles(): ReadonlySet<number>;
}

export class ProblemTreeProvider implements vscode.TreeDataProvider<TreeNode> {
	constructor(source: ProblemTreeSource) {
		throw new Error('not implemented');
	}
	readonly onDidChangeTreeData: vscode.Event<TreeNode | undefined | void> = () => {
		throw new Error('not implemented');
	};
	refresh(): void {
		throw new Error('not implemented');
	}
	getTreeItem(node: TreeNode): vscode.TreeItem {
		throw new Error('not implemented');
	}
	getChildren(node?: TreeNode): vscode.ProviderResult<TreeNode[]> {
		throw new Error('not implemented');
	}
	getParent(node: TreeNode): vscode.ProviderResult<TreeNode> {
		throw new Error('not implemented');
	}
	/** Header text for TreeView.description, e.g. `12 / 1020 solved`; undefined before the list loads. */
	description(): string | undefined {
		throw new Error('not implemented');
	}
}
