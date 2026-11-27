// TreeDataProvider for the sidebar list (PLAN.md 5.7).
import * as vscode from 'vscode';
import { problemLabel } from '../render/page';
import type { ProblemSummary } from '../site/parse';
import type { Group, GroupId, ProblemStatus } from './treeModel';
import { buildGroups, groupTooltip, problemTooltip, progressDescription, statusOf } from './treeModel';

export type TreeNode = { type: 'group'; id: GroupId } | { type: 'problem'; group: GroupId; problem: ProblemSummary };

export interface ProblemTreeSource {
	list(): readonly ProblemSummary[] | undefined;
	/** Called when the view becomes visible and has no list yet, or the list is stale. */
	ensureList(): Promise<void>;
	solved(): ReadonlySet<number>;
	withFiles(): ReadonlySet<number>;
}

interface Built {
	list: readonly ProblemSummary[];
	solved: ReadonlySet<number>;
	withFiles: ReadonlySet<number>;
	groups: Map<GroupId, Group>;
	groupNodes: TreeNode[];
	/** Problem nodes per group, built on first expansion. */
	children: Map<GroupId, TreeNode[]>;
}

function statusIcon(status: ProblemStatus): vscode.ThemeIcon {
	switch (status) {
		case 'solved':
			return new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
		case 'inProgress':
			return new vscode.ThemeIcon('edit', new vscode.ThemeColor('charts.yellow'));
		default:
			return new vscode.ThemeIcon('circle-outline');
	}
}

export class ProblemTreeProvider implements vscode.TreeDataProvider<TreeNode> {
	private readonly source: ProblemTreeSource;
	private readonly emitter = new vscode.EventEmitter<TreeNode | undefined | void>();
	private built: Built | undefined;
	private loading: Promise<void> | undefined;

	constructor(source: ProblemTreeSource) {
		this.source = source;
	}

	readonly onDidChangeTreeData: vscode.Event<TreeNode | undefined | void> = this.emitter.event;

	refresh(): void {
		this.built = undefined;
		this.emitter.fire(undefined);
	}

	getTreeItem(node: TreeNode): vscode.TreeItem {
		if (node.type === 'group') {
			const group = this.build()?.groups.get(node.id);
			const item = new vscode.TreeItem(group?.label ?? node.id, vscode.TreeItemCollapsibleState.Collapsed);
			item.id = `group:${node.id}`;
			item.contextValue = 'group';
			if (group) {
				item.tooltip = groupTooltip(group);
			}
			return item;
		}
		const p = node.problem;
		const built = this.build();
		const solved = built?.solved ?? this.source.solved();
		const withFiles = built?.withFiles ?? this.source.withFiles();
		const status = statusOf(p.id, solved, withFiles);
		const item = new vscode.TreeItem(problemLabel(p.id, p.title), vscode.TreeItemCollapsibleState.None);
		item.id = `${node.group}:${p.id}`;
		item.iconPath = statusIcon(status);
		item.tooltip = problemTooltip(p);
		item.contextValue = status === 'solved' ? 'problemSolved' : 'problemUnsolved';
		item.command = { command: 'eulerCompanion.openProblem', title: 'Open Problem', arguments: [p.id] };
		return item;
	}

	getChildren(node?: TreeNode): vscode.ProviderResult<TreeNode[]> {
		const built = this.build();
		if (!built) {
			if (!node) {
				this.requestList();
			}
			return [];
		}
		if (!node) {
			return built.groupNodes;
		}
		if (node.type !== 'group') {
			return [];
		}
		let children = built.children.get(node.id);
		if (!children) {
			const group = built.groups.get(node.id);
			children = (group?.problems ?? []).map((problem): TreeNode => ({ type: 'problem', group: node.id, problem }));
			built.children.set(node.id, children);
		}
		return children;
	}

	getParent(node: TreeNode): vscode.ProviderResult<TreeNode> {
		if (node.type === 'group') {
			return undefined;
		}
		const existing = this.build()?.groupNodes.find((g) => g.type === 'group' && g.id === node.group);
		return existing ?? { type: 'group', id: node.group };
	}

	/** Header text for TreeView.description, e.g. `12 / 1020 solved`; undefined before the list loads. */
	description(): string | undefined {
		const built = this.build();
		if (!built) {
			return undefined;
		}
		const all = built.groups.get('all');
		return progressDescription(all?.solvedCount ?? 0, built.list.length);
	}

	/** Groups are built once per refresh and reused until the next `refresh()`. */
	private build(): Built | undefined {
		if (this.built) {
			return this.built;
		}
		const list = this.source.list();
		if (!list) {
			return undefined;
		}
		const solved = this.source.solved();
		const withFiles = this.source.withFiles();
		const groups = buildGroups(list, solved, withFiles);
		this.built = {
			list,
			solved,
			withFiles,
			groups: new Map(groups.map((g) => [g.id, g])),
			groupNodes: groups.map((g): TreeNode => ({ type: 'group', id: g.id })),
			children: new Map(),
		};
		return this.built;
	}

	/** Asks the source for the list; at most one request in flight. Errors are the source's to report. */
	private requestList(): void {
		if (this.loading) {
			return;
		}
		let request: Promise<void>;
		try {
			request = this.source.ensureList();
		} catch {
			return;
		}
		this.loading = request.then(
			() => undefined,
			() => undefined,
		);
		void this.loading.then(() => {
			this.loading = undefined;
		});
	}
}
