import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProblemList, type ProblemSummary } from '../../../src/site/parse';
import {
	buildGroups,
	groupTooltip,
	problemTooltip,
	progressDescription,
	statusOf,
	type Group,
	type GroupId,
} from '../../../src/ui/treeModel';

const real = parseProblemList(readFileSync(join(__dirname, '..', '..', 'fixtures', 'minimal-problems.txt'), 'utf8'));
const none = new Set<number>();
const ids = (g: Group | undefined) => (g ? g.problems.map((p) => p.id) : undefined);
const find = (groups: Group[], id: GroupId) => groups.find((g) => g.id === id);
const p = (id: number, published: string, solvedBy = 1): ProblemSummary => ({ id, title: `Problem ${id}`, published, solvedBy });

describe('buildGroups', () => {
	it('orders groups In Progress, All, Recent, Solved', () => {
		const groups = buildGroups(real, new Set([1]), new Set([2]));
		expect(groups.map((g) => g.id)).toEqual(['inProgress', 'all', 'recent', 'solved']);
		expect(groups.map((g) => g.label)).toEqual(['In Progress', 'All', 'Recent', 'Solved']);
	});

	it('omits In Progress when no unsolved problem has a file, but keeps an empty Solved', () => {
		const groups = buildGroups(real, none, none);
		expect(groups.map((g) => g.id)).toEqual(['all', 'recent', 'solved']);
		expect(find(groups, 'solved')?.problems).toEqual([]);
		expect(find(groups, 'solved')?.solvedCount).toBe(0);
	});

	it('All lists every problem in number order', () => {
		const shuffled = [p(3, '2001-01-03 00:00:00'), p(1, '2001-01-01 00:00:00'), p(2, '2001-01-02 00:00:00')];
		expect(ids(find(buildGroups(shuffled, none, none), 'all'))).toEqual([1, 2, 3]);
		const all = find(buildGroups(real, none, none), 'all');
		expect(all?.problems).toHaveLength(1020);
		expect(ids(all)).toEqual(Array.from({ length: 1020 }, (_, i) => i + 1));
	});

	it('Recent holds the ten newest by publication date, newest first (real list)', () => {
		const recent = find(buildGroups(real, none, none), 'recent');
		expect(ids(recent)).toEqual([1020, 1019, 1018, 1017, 1016, 1015, 1014, 1013, 1012, 1011]);
	});

	it('Recent sorts by published, not by id, and breaks ties by higher id first', () => {
		const list = [
			p(1, '2020-01-01 00:00:00'),
			p(2, '2024-05-01 12:00:00'),
			p(3, '2024-05-01 12:00:00'),
			p(4, '2019-01-01 00:00:00'),
			p(5, '2025-01-01 00:00:00'),
		];
		expect(ids(find(buildGroups(list, none, none), 'recent'))).toEqual([5, 3, 2, 1, 4]);
	});

	it('Recent has every problem when there are fewer than ten', () => {
		const list = [p(1, '2001-01-01 00:00:00'), p(2, '2001-01-02 00:00:00')];
		expect(ids(find(buildGroups(list, none, none), 'recent'))).toEqual([2, 1]);
	});

	it('In Progress lists exactly the unsolved problems that have a file, in number order', () => {
		const groups = buildGroups(real, new Set([5]), new Set([900, 15, 5, 42]));
		expect(ids(find(groups, 'inProgress'))).toEqual([15, 42, 900]);
		expect(find(groups, 'inProgress')?.solvedCount).toBe(0);
	});

	it('a solved problem with a file is not In Progress', () => {
		const groups = buildGroups(real, new Set([7]), new Set([7]));
		expect(find(groups, 'inProgress')).toBeUndefined();
		expect(ids(find(groups, 'solved'))).toEqual([7]);
	});

	it('Solved lists only solved problems, in number order', () => {
		const groups = buildGroups(real, new Set([31, 7, 1020]), new Set([8]));
		expect(ids(find(groups, 'solved'))).toEqual([7, 31, 1020]);
	});

	it('ignores solved and file ids that are not in the list', () => {
		const groups = buildGroups(real, new Set([7, 99999]), new Set([88888]));
		expect(find(groups, 'inProgress')).toBeUndefined();
		expect(ids(find(groups, 'solved'))).toEqual([7]);
		expect(find(groups, 'all')?.solvedCount).toBe(1);
	});

	it('counts solved problems per group', () => {
		const groups = buildGroups(real, new Set([1, 2, 1020, 1015]), new Set([3, 4]));
		expect(find(groups, 'all')?.solvedCount).toBe(4);
		expect(find(groups, 'recent')?.solvedCount).toBe(2);
		expect(find(groups, 'solved')?.solvedCount).toBe(4);
		expect(find(groups, 'inProgress')?.solvedCount).toBe(0);
	});
});

describe('statusOf', () => {
	it('solved wins over having a file', () => {
		expect(statusOf(1, new Set([1]), new Set([1]))).toBe('solved');
		expect(statusOf(1, new Set([1]), none)).toBe('solved');
	});
	it('unsolved with a file is in progress', () => {
		expect(statusOf(1, none, new Set([1]))).toBe('inProgress');
	});
	it('otherwise untouched', () => {
		expect(statusOf(1, new Set([2]), new Set([3]))).toBe('untouched');
	});
});

describe('text', () => {
	it('progressDescription', () => {
		expect(progressDescription(0, 1020)).toBe('0 / 1020 solved');
		expect(progressDescription(12, 1020)).toBe('12 / 1020 solved');
	});

	it('groupTooltip', () => {
		const g: Group = { id: 'all', label: 'All', problems: real.slice(0, 18), solvedCount: 4 };
		expect(groupTooltip(g)).toBe('4 of 18 solved');
		const solved = find(buildGroups(real, none, none), 'solved');
		expect(solved && groupTooltip(solved)).toBe('0 of 0 solved');
	});

	it('problemTooltip uses en-US thousands separators', () => {
		expect(problemTooltip(p(15, '2002-04-19 18:00:00', 202071))).toBe('Solved by 202,071');
		expect(problemTooltip(p(1000, '2026-01-01 00:00:00', 999))).toBe('Solved by 999');
		expect(problemTooltip(p(1, '2001-10-05 17:00:00', 1234567))).toBe('Solved by 1,234,567');
	});

	it('no output string mentions difficulty or level', () => {
		const groups = buildGroups(real, new Set([1, 2, 3]), new Set([4, 5]));
		const strings = [
			...groups.map((g) => g.label),
			...groups.map(groupTooltip),
			...real.map(problemTooltip),
			progressDescription(3, real.length),
		];
		for (const s of strings) {
			expect(s).not.toMatch(/difficult|level|easy|medium|hard/i);
		}
	});
});
