import { describe, expect, it } from 'vitest';
import { ProgressStore } from '../../../src/progress/store';
import { PROGRESS_KEY } from '../../../src/constants';
import { MemoryMemento } from '../../../src/util';

function setup(): { state: MemoryMemento; store: ProgressStore; events: () => number } {
	const state = new MemoryMemento();
	const store = new ProgressStore(state);
	let count = 0;
	store.onDidChange(() => count++);
	return { state, store, events: () => count };
}

describe('ProgressStore', () => {
	it('starts empty', () => {
		const { store } = setup();
		expect(store.solvedIds()).toEqual([]);
		expect(store.isSolved(1)).toBe(false);
		expect(store.syncedAt).toBeUndefined();
	});

	it('adds and removes hand marks, firing the change event each time', async () => {
		const { store, events } = setup();
		await store.markSolved(10);
		await store.markSolved(2);
		await store.markSolved(1);
		expect(store.solvedIds()).toEqual([1, 2, 10]);
		expect(store.isSolved(2)).toBe(true);
		expect(events()).toBe(3);

		await store.markUnsolved(2);
		expect(store.solvedIds()).toEqual([1, 10]);
		expect(store.isSolved(2)).toBe(false);
		expect(events()).toBe(4);
	});

	it('de-duplicates and fires no event when nothing changes', async () => {
		const { store, events } = setup();
		await store.markSolved(5);
		await store.markSolved(5);
		expect(store.solvedIds()).toEqual([5]);
		expect(events()).toBe(1);

		await store.markUnsolved(6);
		expect(events()).toBe(1);
	});

	it('ignores invalid ids without writing or firing', async () => {
		const { state, store, events } = setup();
		for (const id of [0, -3, 2.5, NaN, Infinity, 2 ** 60]) {
			await store.markSolved(id);
			await store.markUnsolved(id);
		}
		expect(store.solvedIds()).toEqual([]);
		expect(state.get(PROGRESS_KEY)).toBeUndefined();
		expect(events()).toBe(0);
	});

	it('fires only after the change has been persisted', async () => {
		const { state, store } = setup();
		const seen: boolean[] = [];
		store.onDidChange(() => seen.push(new ProgressStore(state).isSolved(7)));
		await store.markSolved(7);
		expect(seen).toEqual([true]);
	});

	it('persists through a fresh instance on the same memento', async () => {
		const { state, store } = setup();
		await store.markSolved(3);
		await store.markSolved(1);
		await store.replaceWithSite([1, 3, 4], 1234);
		const again = new ProgressStore(state);
		expect(again.solvedIds()).toEqual([1, 3, 4]);
		expect(again.syncedAt).toBe(1234);
	});

	it('handles concurrent marks without losing any', async () => {
		const { store } = setup();
		await Promise.all([store.markSolved(4), store.markSolved(9), store.markSolved(1)]);
		expect(store.solvedIds()).toEqual([1, 4, 9]);
	});

	it('replacing with the site list reports exactly the hand marks that were dropped', async () => {
		const { store, events } = setup();
		await store.markSolved(1);
		await store.markSolved(7);
		await store.markSolved(31);
		const before = events();
		const result = await store.replaceWithSite([1, 2], 5000);
		expect(result).toEqual({ dropped: [7, 31] });
		expect(store.solvedIds()).toEqual([1, 2]);
		expect(store.syncedAt).toBe(5000);
		expect(events()).toBe(before + 1);
	});

	it('validates, de-duplicates and sorts the site list', async () => {
		const { store } = setup();
		await store.markSolved(8);
		const result = await store.replaceWithSite([10, 2, 2, -1, 0, 3.5, 1], 1);
		expect(store.solvedIds()).toEqual([1, 2, 10]);
		expect(result.dropped).toEqual([8]);
	});

	it('still fires and updates syncedAt when the site set is unchanged', async () => {
		const { store, events } = setup();
		await store.markSolved(1);
		await store.replaceWithSite([1], 100);
		const before = events();
		const result = await store.replaceWithSite([1], 200);
		expect(result.dropped).toEqual([]);
		expect(store.syncedAt).toBe(200);
		expect(events()).toBe(before + 1);
	});

	it('keeps syncedAt across later hand marks', async () => {
		const { store } = setup();
		await store.replaceWithSite([1], 42);
		await store.markSolved(2);
		await store.markUnsolved(1);
		expect(store.syncedAt).toBe(42);
		expect(store.solvedIds()).toEqual([2]);
	});

	it.each([
		['a string', 'garbage'],
		['null', null],
		['a number', 7],
		['an array', [1, 2]],
		['solved not an array', { solved: 'x' }],
		['missing solved', { syncedAt: 5 }],
	])('reads corrupt stored data (%s) as empty', async (_label, value) => {
		const state = new MemoryMemento();
		await state.update(PROGRESS_KEY, value);
		const store = new ProgressStore(state);
		expect(store.solvedIds()).toEqual([]);
	});

	it('keeps only valid ids from partly corrupt stored data', async () => {
		const state = new MemoryMemento();
		await state.update(PROGRESS_KEY, {
			solved: [3, -1, 2.5, '4', NaN, 3, 1e20, 10, 2, null],
			syncedAt: 'yesterday',
		});
		const store = new ProgressStore(state);
		expect(store.solvedIds()).toEqual([2, 3, 10]);
		expect(store.syncedAt).toBeUndefined();
	});

	it('does not mutate the array it hands out', async () => {
		const { store } = setup();
		await store.markSolved(1);
		store.solvedIds().push(99);
		expect(store.solvedIds()).toEqual([1]);
	});
});
