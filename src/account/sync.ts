// Sync (PLAN.md 5.8, 6.4 "Sync"). No `vscode` import; the command layer shows notices.
import type { Logger } from '../log';
import type { ProgressStore } from '../progress/store';
import type { PeClient, SessionAccess } from '../site/client';

export interface LockedSession extends SessionAccess {
	withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export type SyncOutcome =
	| { kind: 'synced'; solvedCount: number; total: number; dropped: number[] }
	| { kind: 'tooSoon'; waitMs: number }
	| { kind: 'pageChanged' };

export interface SyncDeps {
	client: Pick<PeClient, 'getAuthed'>;
	session: LockedSession;
	progress: ProgressStore;
	now: () => number;
	log?: Logger;
}

export class SyncService {
	constructor(deps: SyncDeps) {
		throw new Error('not implemented');
	}

	/**
	 * Refuses (without a request) within SYNC_MIN_INTERVAL_MS of the previous attempt or of the
	 * stored `syncedAt`. Otherwise one `getAuthed('/progress')` inside `session.withLock`, then
	 * `parseProgress` and `progress.replaceWithSite`. SignedOutError propagates to the caller.
	 * PageChangedError → `pageChanged`, previous data untouched.
	 */
	sync(): Promise<SyncOutcome> {
		throw new Error('not implemented');
	}
}

/** Notice text for dropped Hand Marks, or undefined when none were dropped. */
export function droppedNotice(dropped: readonly number[]): string | undefined {
	throw new Error('not implemented');
}
