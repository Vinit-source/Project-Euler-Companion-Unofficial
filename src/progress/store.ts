// The solved set (PLAN.md 5.8). Stored in globalState under PROGRESS_KEY. No `vscode`.
import type { DisposableLike, MementoLike } from '../util';

export interface ProgressData {
	solved: number[];
	syncedAt?: number;
}

export class ProgressStore {
	constructor(state: MementoLike) {
		throw new Error('not implemented');
	}

	/** Fires after any change to the solved set or syncedAt. */
	readonly onDidChange: (listener: () => void) => DisposableLike = () => {
		throw new Error('not implemented');
	};

	isSolved(id: number): boolean {
		throw new Error('not implemented');
	}

	/** Sorted ascending, no duplicates. */
	solvedIds(): number[] {
		throw new Error('not implemented');
	}

	get syncedAt(): number | undefined {
		throw new Error('not implemented');
	}

	markSolved(id: number): Promise<void> {
		throw new Error('not implemented');
	}

	markUnsolved(id: number): Promise<void> {
		throw new Error('not implemented');
	}

	/** Makes the solved set exactly `siteIds`; returns the previously solved ids the site does not list. */
	replaceWithSite(siteIds: readonly number[], syncedAt: number): Promise<{ dropped: number[] }> {
		throw new Error('not implemented');
	}
}
