// The solved set (PLAN.md 5.8). Stored in globalState under PROGRESS_KEY. No `vscode`.
// Not registered for Settings Sync: the site is the authority, and Sync rebuilds it from there.
import { PROGRESS_KEY } from '../constants';
import { Emitter } from '../util';
import type { DisposableLike, MementoLike } from '../util';

export interface ProgressData {
	solved: number[];
	syncedAt?: number;
}

function isProblemId(n: unknown): n is number {
	return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}

/** Positive safe integers only, de-duplicated, sorted ascending. */
function normaliseIds(ids: readonly unknown[]): number[] {
	return [...new Set(ids.filter(isProblemId))].sort((a, b) => a - b);
}

function isTimestamp(n: unknown): n is number {
	return typeof n === 'number' && Number.isFinite(n);
}

export class ProgressStore {
	private readonly state: MementoLike;
	private readonly emitter = new Emitter<void>();

	/** Fires after any change to the solved set or syncedAt has been persisted. */
	readonly onDidChange: (listener: () => void) => DisposableLike = this.emitter.event;

	constructor(state: MementoLike) {
		this.state = state;
	}

	isSolved(id: number): boolean {
		return this.read().solved.includes(id);
	}

	/** Sorted ascending, no duplicates. */
	solvedIds(): number[] {
		return this.read().solved;
	}

	get syncedAt(): number | undefined {
		return this.read().syncedAt;
	}

	/** Hand Mark. An id that is not a positive safe integer is ignored (no-op, no event). */
	async markSolved(id: number): Promise<void> {
		if (!isProblemId(id)) {
			return;
		}
		const data = this.read();
		if (data.solved.includes(id)) {
			return;
		}
		await this.write({ ...data, solved: normaliseIds([...data.solved, id]) });
	}

	/** Removes a problem from the solved set. An invalid id is ignored (no-op, no event). */
	async markUnsolved(id: number): Promise<void> {
		if (!isProblemId(id)) {
			return;
		}
		const data = this.read();
		if (!data.solved.includes(id)) {
			return;
		}
		await this.write({ ...data, solved: data.solved.filter((n) => n !== id) });
	}

	/**
	 * Makes the solved set exactly `siteIds` (validated, de-duplicated, sorted) and records
	 * `syncedAt`; returns the previously solved ids the site does not list, sorted ascending.
	 * Always persists and fires, since syncedAt changes even when the set does not. A non-finite
	 * `syncedAt` is not stored.
	 */
	async replaceWithSite(siteIds: readonly number[], syncedAt: number): Promise<{ dropped: number[] }> {
		const before = this.read().solved;
		const solved = normaliseIds(siteIds);
		const site = new Set(solved);
		const dropped = before.filter((n) => !site.has(n));
		const next: ProgressData = { solved };
		if (isTimestamp(syncedAt)) {
			next.syncedAt = syncedAt;
		}
		await this.write(next);
		return { dropped };
	}

	/** Always returns fresh arrays and objects; a corrupt or missing value reads as empty. */
	private read(): ProgressData {
		const raw = this.state.get<unknown>(PROGRESS_KEY);
		if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
			return { solved: [] };
		}
		const record = raw as { solved?: unknown; syncedAt?: unknown };
		const solved = Array.isArray(record.solved) ? normaliseIds(record.solved) : [];
		const data: ProgressData = { solved };
		if (isTimestamp(record.syncedAt)) {
			data.syncedAt = record.syncedAt;
		}
		return data;
	}

	private async write(data: ProgressData): Promise<void> {
		const value: ProgressData = { solved: [...data.solved] };
		if (data.syncedAt !== undefined) {
			value.syncedAt = data.syncedAt;
		}
		await this.state.update(PROGRESS_KEY, value);
		this.emitter.fire();
	}
}
