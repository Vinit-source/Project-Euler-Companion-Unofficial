import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { droppedNotice, SyncService } from '../../../src/account/sync';
import type { LockedSession } from '../../../src/account/sync';
import { PROGRESS_KEY, SYNC_MIN_INTERVAL_MS } from '../../../src/constants';
import { ProgressStore } from '../../../src/progress/store';
import type { Cookies, PeResponse } from '../../../src/site/client';
import { NetworkError, PageChangedError, SignedOutError } from '../../../src/site/errors';
import { parseProgress } from '../../../src/site/parse';
import { MemoryMemento } from '../../../src/util';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const PROGRESS = fixture('progress.html');
const MISMATCH = fixture('progress-count-mismatch.html');
const SIGNED_OUT = fixture('signed-out.html');

const T0 = 1_700_000_000_000;

function fakeClock(start = T0): { now: () => number; advance: (ms: number) => void } {
	let t = start;
	return {
		now: () => t,
		advance: (ms) => {
			t += ms;
		},
	};
}

type Reply = string | Error;

class FakeSession implements LockedSession {
	inLock = false;
	lockCalls = 0;
	read(): Promise<Cookies | undefined> {
		return Promise.resolve({ '__Host-PHPSESSID': 'fake' });
	}
	write(): Promise<void> {
		return Promise.resolve();
	}
	async withLock<T>(fn: () => Promise<T>): Promise<T> {
		this.lockCalls++;
		this.inLock = true;
		try {
			return await fn();
		} finally {
			this.inLock = false;
		}
	}
}

class FakeClient {
	calls: string[] = [];
	calledInLock: boolean[] = [];
	sessions: unknown[] = [];
	private replies: Reply[];
	constructor(
		private readonly session: FakeSession,
		...replies: Reply[]
	) {
		this.replies = replies;
	}
	getAuthed(path: string, session: unknown): Promise<PeResponse> {
		this.calls.push(path);
		this.calledInLock.push(this.session.inLock);
		this.sessions.push(session);
		const reply = this.replies.length > 1 ? this.replies.shift() : this.replies[0];
		if (reply === undefined) {
			throw new Error('no reply configured');
		}
		if (reply instanceof Error) {
			return Promise.reject(reply);
		}
		return Promise.resolve({ status: 200, url: 'https://projecteuler.net/progress', body: reply, contentType: 'text/html' });
	}
}

interface Setup {
	service: SyncService;
	client: FakeClient;
	session: FakeSession;
	progress: ProgressStore;
	state: MemoryMemento;
	clock: ReturnType<typeof fakeClock>;
	logs: string[];
}

async function setup(
	opts: { replies?: Reply[]; seed?: { solved: number[]; syncedAt?: number } } = {},
): Promise<Setup> {
	const state = new MemoryMemento();
	if (opts.seed) {
		await state.update(PROGRESS_KEY, opts.seed);
	}
	const progress = new ProgressStore(state);
	const session = new FakeSession();
	const client = new FakeClient(session, ...(opts.replies ?? [PROGRESS]));
	const clock = fakeClock();
	const logs: string[] = [];
	const service = new SyncService({ client, session, progress, now: clock.now, log: (l) => logs.push(l) });
	return { service, client, session, progress, state, clock, logs };
}

describe('SyncService.sync', () => {
	it('replaces the solved set with the fixture progress page (1, 7, 15 of 20)', async () => {
		const s = await setup();
		const outcome = await s.service.sync();
		expect(outcome).toEqual({ kind: 'synced', solvedCount: 3, total: 20, dropped: [] });
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
		expect(s.progress.syncedAt).toBe(T0);
		expect(s.client.calls).toEqual(['/progress']);
	});

	it('unmarks a Hand Mark the site does not list and names it in dropped and the notice', async () => {
		const s = await setup({ seed: { solved: [1, 31] } });
		await s.progress.markSolved(40);
		const outcome = await s.service.sync();
		expect(outcome).toEqual({ kind: 'synced', solvedCount: 3, total: 20, dropped: [31, 40] });
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
		if (outcome.kind !== 'synced') {
			throw new Error('expected synced');
		}
		expect(droppedNotice(outcome.dropped)).toBe(
			'Project Euler does not show these as solved, so they were unmarked: 31, 40.',
		);
	});

	it('makes exactly one request, inside session.withLock, passing the session', async () => {
		const s = await setup();
		await s.service.sync();
		expect(s.session.lockCalls).toBe(1);
		expect(s.client.calls).toHaveLength(1);
		expect(s.client.calledInLock).toEqual([true]);
		expect(s.client.sessions[0]).toBe(s.session);
	});

	it('refuses a second sync inside 60 s without a request, with the exact wait', async () => {
		const s = await setup();
		await s.service.sync();
		s.clock.advance(10_000);
		expect(await s.service.sync()).toEqual({ kind: 'tooSoon', waitMs: 50_000 });
		expect(s.client.calls).toHaveLength(1);
		expect(s.session.lockCalls).toBe(1);
	});

	it('allows a sync once 60 s have passed', async () => {
		const s = await setup();
		await s.service.sync();
		s.clock.advance(SYNC_MIN_INTERVAL_MS);
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.client.calls).toHaveLength(2);
	});

	it('refuses a concurrent second call without a request', async () => {
		const s = await setup();
		const [a, b] = await Promise.all([s.service.sync(), s.service.sync()]);
		expect(a.kind).toBe('synced');
		expect(b).toEqual({ kind: 'tooSoon', waitMs: SYNC_MIN_INTERVAL_MS });
		expect(s.client.calls).toHaveLength(1);
	});

	it('refuses when the stored syncedAt is recent (new service, no request)', async () => {
		const s = await setup({ seed: { solved: [1], syncedAt: T0 - 5_000 } });
		expect(await s.service.sync()).toEqual({ kind: 'tooSoon', waitMs: 55_000 });
		expect(s.client.calls).toHaveLength(0);
		expect(s.session.lockCalls).toBe(0);
	});

	it('ignores a stored syncedAt in the future (clock changed)', async () => {
		const s = await setup({ seed: { solved: [], syncedAt: T0 + 3_600_000 } });
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.progress.syncedAt).toBe(T0);
	});

	it('PageChangedError (count mismatch) returns pageChanged and leaves previous data intact', async () => {
		expect(() => parseProgress(MISMATCH)).toThrow(PageChangedError);
		const s = await setup({ replies: [MISMATCH], seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		expect(await s.service.sync()).toEqual({ kind: 'pageChanged' });
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('pageChanged still counts toward the 60 s interval', async () => {
		const s = await setup({ replies: [MISMATCH] });
		await s.service.sync();
		s.clock.advance(1_000);
		expect((await s.service.sync()).kind).toBe('tooSoon');
		expect(s.client.calls).toHaveLength(1);
	});

	it('SignedOutError from the client propagates and leaves data intact', async () => {
		const s = await setup({ replies: [new SignedOutError()], seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('a signed-out 200 page throws SignedOutError (not pageChanged) and leaves data intact', async () => {
		// parseProgress alone would call this page "changed"; the signed-in check must come first.
		expect(() => parseProgress(SIGNED_OUT)).toThrow(PageChangedError);
		const s = await setup({ replies: [SIGNED_OUT], seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('SignedOutError from the client does not count: an immediate second sync makes the request', async () => {
		const s = await setup({ replies: [new SignedOutError(), PROGRESS] });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.client.calls).toHaveLength(2);
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
	});

	it('a signed-out 200 page does not count: an immediate second sync makes the request', async () => {
		const s = await setup({ replies: [SIGNED_OUT, PROGRESS] });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.client.calls).toHaveLength(2);
	});

	it('SignedOutError restores the previous attempt time rather than clearing it', async () => {
		const s = await setup({ replies: [MISMATCH, new SignedOutError()] });
		expect((await s.service.sync()).kind).toBe('pageChanged');
		s.clock.advance(SYNC_MIN_INTERVAL_MS);
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		// The previous counted attempt was 60 s ago, so a further sync is allowed; and an attempt
		// 10 s after a counted one would still be refused.
		expect(s.client.calls).toHaveLength(2);
		s.clock.advance(-50_000);
		expect((await s.service.sync()).kind).toBe('tooSoon');
		expect(s.client.calls).toHaveLength(2);
	});

	it('NetworkError propagates, leaves data intact and still counts toward the interval', async () => {
		const s = await setup({ replies: [new NetworkError(), PROGRESS], seed: { solved: [2], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(NetworkError);
		expect(s.progress.solvedIds()).toEqual([2]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
		s.clock.advance(1_000);
		expect((await s.service.sync()).kind).toBe('tooSoon');
		expect(s.client.calls).toHaveLength(1);
	});

	it('logs only counts: no page contents and no problem ids', async () => {
		const s = await setup({ seed: { solved: [31] } });
		await s.service.sync();
		expect(s.logs.length).toBeGreaterThan(0);
		expect(s.logs.some((l) => l.includes('3 solved of 20'))).toBe(true);
		for (const line of s.logs) {
			expect(line).not.toMatch(/<|problem=|grid_|31|\b7\b|\b15\b/);
		}
	});

	it('moves and changes no file: a solution file for a dropped problem is untouched', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'euler-sync-'));
		try {
			const file = join(dir, '0031-x.py');
			const file7 = join(dir, '0007-x.py');
			writeFileSync(file, 'print("hello")\n');
			writeFileSync(file7, 'print("seven")\n');
			const snapshot = () =>
				readdirSync(dir)
					.sort()
					.map((name) => {
						const p = join(dir, name);
						return { name, content: readFileSync(p, 'utf8'), mtimeMs: statSync(p).mtimeMs };
					});
			const before = snapshot();

			// The site lists 7; a later sync where it does not (mismatch-free page without 7) drops it.
			const withoutSeven = PROGRESS.replace(/<td class="([^"]*)problem_solved([^"]*)"><a href="problem=7">/, (_m, a: string, b: string) => `<td class="${a}problem_unsolved${b}"><a href="problem=7">`)
				.replace('Solved 3 out of 20', 'Solved 2 out of 20');
			expect(parseProgress(withoutSeven).solved).toEqual([1, 15]);

			const s = await setup({ replies: [withoutSeven], seed: { solved: [7, 31] } });
			const outcome = await s.service.sync();
			expect(outcome).toEqual({ kind: 'synced', solvedCount: 2, total: 20, dropped: [7, 31] });
			expect(snapshot()).toEqual(before);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('droppedNotice', () => {
	it('names the dropped problems', () => {
		expect(droppedNotice([7, 31])).toBe('Project Euler does not show these as solved, so they were unmarked: 7, 31.');
	});

	it('is undefined when nothing was dropped', () => {
		expect(droppedNotice([])).toBeUndefined();
	});
});

describe('SyncService.autoSyncDue (automatic Sync at most once an hour, across windows)', () => {
	const HOUR = 60 * 60 * 1000;

	it('is due when the solved list has never been synced', async () => {
		const s = await setup();
		expect(s.service.autoSyncDue()).toBe(true);
	});

	it('is not due within an hour of the last sync, even for a new window', async () => {
		const s = await setup({ seed: { solved: [1], syncedAt: T0 - 10 * 60 * 1000 } });
		expect(s.service.autoSyncDue()).toBe(false);
		expect(s.client.calls).toHaveLength(0);
	});

	it('is due again once the last sync is an hour old', async () => {
		const s = await setup({ seed: { solved: [1], syncedAt: T0 - HOUR } });
		expect(s.service.autoSyncDue()).toBe(true);
	});

	it('is not due right after a sync made by this service', async () => {
		const s = await setup();
		await s.service.sync();
		expect(s.service.autoSyncDue()).toBe(false);
		s.clock.advance(HOUR);
		expect(s.service.autoSyncDue()).toBe(true);
	});

	it('treats a syncedAt in the future (clock moved back) as due', async () => {
		const s = await setup({ seed: { solved: [], syncedAt: T0 + HOUR } });
		expect(s.service.autoSyncDue()).toBe(true);
	});
});
