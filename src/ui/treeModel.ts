// Pure model behind the sidebar list (PLAN.md 5.7). No `vscode`.
import type { ProblemSummary } from '../site/parse';

export type GroupId = 'inProgress' | 'all' | 'recent' | 'solved';
export type ProblemStatus = 'solved' | 'inProgress' | 'untouched';

export interface Group {
	id: GroupId;
	label: string; // 'In Progress' | 'All' | 'Recent' | 'Solved'
	problems: readonly ProblemSummary[];
	solvedCount: number;
}

/** Groups in display order; `In Progress` omitted when empty. Recent = 10 newest by `published`, newest first. */
export function buildGroups(
	list: readonly ProblemSummary[],
	solved: ReadonlySet<number>,
	withFiles: ReadonlySet<number>,
): Group[] {
	throw new Error('not implemented');
}

export function statusOf(id: number, solved: ReadonlySet<number>, withFiles: ReadonlySet<number>): ProblemStatus {
	throw new Error('not implemented');
}

/** `12 / 1020 solved` */
export function progressDescription(solvedCount: number, total: number): string {
	throw new Error('not implemented');
}

/** `4 of 18 solved` */
export function groupTooltip(g: Group): string {
	throw new Error('not implemented');
}

/** `Solved by 202,071` */
export function problemTooltip(p: ProblemSummary): string {
	throw new Error('not implemented');
}
