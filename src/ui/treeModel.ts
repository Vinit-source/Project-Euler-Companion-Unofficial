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

const RECENT_COUNT = 10;

const LABELS: Record<GroupId, string> = {
	inProgress: 'In Progress',
	all: 'All',
	recent: 'Recent',
	solved: 'Solved',
};

const byNumber = (a: ProblemSummary, b: ProblemSummary): number => a.id - b.id;

/** Newest first; `published` is `YYYY-MM-DD HH:MM:SS`, so string order is time order. Ties: higher id first. */
const newestFirst = (a: ProblemSummary, b: ProblemSummary): number => {
	if (a.published !== b.published) {
		return a.published < b.published ? 1 : -1;
	}
	return b.id - a.id;
};

/** Groups in display order; `In Progress` omitted when empty. Recent = 10 newest by `published`, newest first. */
export function buildGroups(
	list: readonly ProblemSummary[],
	solved: ReadonlySet<number>,
	withFiles: ReadonlySet<number>,
): Group[] {
	const all = [...list].sort(byNumber);
	const make = (id: GroupId, problems: readonly ProblemSummary[]): Group => ({
		id,
		label: LABELS[id],
		problems,
		solvedCount: problems.reduce((n, p) => (solved.has(p.id) ? n + 1 : n), 0),
	});

	const groups: Group[] = [];
	const inProgress = all.filter((p) => statusOf(p.id, solved, withFiles) === 'inProgress');
	if (inProgress.length > 0) {
		groups.push(make('inProgress', inProgress));
	}
	groups.push(make('all', all));
	groups.push(make('recent', [...list].sort(newestFirst).slice(0, RECENT_COUNT)));
	groups.push(make('solved', all.filter((p) => solved.has(p.id))));
	return groups;
}

export function statusOf(id: number, solved: ReadonlySet<number>, withFiles: ReadonlySet<number>): ProblemStatus {
	if (solved.has(id)) {
		return 'solved';
	}
	return withFiles.has(id) ? 'inProgress' : 'untouched';
}

/** `12 / 1020 solved` */
export function progressDescription(solvedCount: number, total: number): string {
	return `${solvedCount} / ${total} solved`;
}

/** `4 of 18 solved` */
export function groupTooltip(g: Group): string {
	return `${g.solvedCount} of ${g.problems.length} solved`;
}

/** `Solved by 202,071` */
export function problemTooltip(p: ProblemSummary): string {
	return `Solved by ${p.solvedBy.toLocaleString('en-US')}`;
}
