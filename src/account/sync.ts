// Sync (PLAN.md 5.8, 6.4 "Sync"). No `vscode` import; the command layer shows notices.
// Never touches the filesystem: status lives only in ProgressStore (PLAN.md 5.8 "Status never
// touches files"). Never logs page contents or problem ids: member statistics may not be shared.
import { AUTO_SYNC_MIN_AGE_MS, SYNC_MIN_INTERVAL_MS } from '../constants';
import type { Logger } from '../log';
import { noopLogger } from '../log';
import type { ProgressStore } from '../progress/store';
import type { PeClient, SessionAccess } from '../site/client';
import { PageChangedError, SignedOutError } from '../site/errors';
import { isSignedIn, parseProgress } from '../site/parse';
import { paths } from '../site/urls';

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
	private readonly deps: SyncDeps;
	private readonly log: Logger;
	/** When this service last made (or was about to make) a request. In memory only. */
	private lastAttemptAt: number | undefined;

	constructor(deps: SyncDeps) {
		this.deps = deps;
		this.log = deps.log ?? noopLogger;
	}

	/**
	 * True when an automatic Sync is due: never synced, or the last sync (stored `syncedAt`, shared
	 * by every window) is at least AUTO_SYNC_MIN_AGE_MS old. A `syncedAt` in the future (clock moved
	 * back) counts as due. A manual Sync ignores this and keeps only the 60 s spacing.
	 */
	autoSyncDue(): boolean {
		const last = this.deps.progress.syncedAt;
		const now = this.deps.now();
		return last === undefined || last > now || now - last >= AUTO_SYNC_MIN_AGE_MS;
	}

	/**
	 * Refuses (without a request) within SYNC_MIN_INTERVAL_MS of the previous attempt or of the
	 * stored `syncedAt`. Otherwise one `getAuthed('/progress')` inside `session.withLock`, then
	 * `parseProgress` and `progress.replaceWithSite`. SignedOutError propagates to the caller.
	 * PageChangedError → `pageChanged`, previous data untouched.
	 *
	 * An attempt that ends in SignedOutError does not count toward the interval, so the command
	 * layer can sign in and repeat the sync once (PLAN.md 6.4 "When signed out"). Every other
	 * outcome (success, pageChanged, network failure) counts.
	 */
	async sync(): Promise<SyncOutcome> {
		const { client, session, progress, now } = this.deps;

		// Check and record synchronously, before any await, so a concurrent second call is refused.
		const t = now();
		const waitMs = this.waitMs(t);
		if (waitMs > 0) {
			this.log(`sync: refused, ${Math.ceil(waitMs / 1000)} s until the next sync is allowed`);
			return { kind: 'tooSoon', waitMs };
		}
		const previousAttemptAt = this.lastAttemptAt;
		this.lastAttemptAt = t;

		let body: string;
		try {
			const res = await session.withLock(() => client.getAuthed(paths.progress, session));
			body = res.body;
			if (!isSignedIn(body)) {
				throw new SignedOutError();
			}
		} catch (err) {
			if (err instanceof SignedOutError) {
				this.lastAttemptAt = previousAttemptAt;
				this.log('sync: not signed in');
			}
			throw err;
		}

		let parsed: { solved: number[]; total: number };
		try {
			parsed = parseProgress(body);
		} catch (err) {
			if (err instanceof PageChangedError) {
				this.log('sync: progress page not recognised; solved status left unchanged');
				return { kind: 'pageChanged' };
			}
			throw err;
		}

		const { dropped } = await progress.replaceWithSite(parsed.solved, now());
		this.log(`sync: ${parsed.solved.length} solved of ${parsed.total}, ${dropped.length} hand marks unmarked`);
		return { kind: 'synced', solvedCount: parsed.solved.length, total: parsed.total, dropped };
	}

	/** Milliseconds until a sync is allowed; 0 when allowed now. A timestamp in the future is ignored. */
	private waitMs(t: number): number {
		let wait = 0;
		for (const at of [this.lastAttemptAt, this.deps.progress.syncedAt]) {
			if (at === undefined) {
				continue;
			}
			const elapsed = t - at;
			if (elapsed >= 0 && elapsed < SYNC_MIN_INTERVAL_MS) {
				wait = Math.max(wait, SYNC_MIN_INTERVAL_MS - elapsed);
			}
		}
		return wait;
	}
}

/** Notice text for dropped Hand Marks, or undefined when none were dropped. */
export function droppedNotice(dropped: readonly number[]): string | undefined {
	if (dropped.length === 0) {
		return undefined;
	}
	return `Project Euler does not show these as solved, so they were unmarked: ${dropped.join(', ')}.`;
}
