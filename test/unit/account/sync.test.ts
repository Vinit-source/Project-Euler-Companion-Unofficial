import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { droppedNotice, SyncService } from '../../../src/account/sync';
import type { LockedSession } from '../../../src/account/sync';
import { PROGRESS_KEY, SYNC_MIN_INTERVAL_MS } from '../../../src/constants';
import { ProgressStore } from '../../../src/progress/store';
import type { Cookies, PeResponse } from '../../../src/site/client';
import { NetworkError, SignedOutError } from '../../../src/site/errors';
import { MemoryMemento } from '../../../src/util';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const SOLVED = fixture('minimal-solved.txt');
const CONNECTED = fixture('minimal-connected.txt');
const SIGNED_OUT = fixture('signed-out.html');
const SIGNED_IN_PAGE = fixture('progress.html');
const BAD_SOLVED = '1##2024-01-02 03:04:05\r\nseven##2024-02-03 04:05:06\r\n';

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
/** Replies per path; a list is used in order and its last entry repeats. */
type Replies = Record<string, Reply | Reply[]>;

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
	private readonly replies: Map<string, Reply[]>;
	constructor(
		private readonly session: FakeSession,
		replies: Replies,
	) {
		this.replies = new Map(Object.entries(replies).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
	}
	getAuthed(path: string, session: unknown): Promise<PeResponse> {
		this.calls.push(path);
		this.calledInLock.push(this.session.inLock);
		this.sessions.push(session);
		const list = this.replies.get(path);
		const reply = list && (list.length > 1 ? list.shift() : list[0]);
		if (reply === undefined) {
			throw new Error(`no reply configured for ${path}`);
		}
		if (reply instanceof Error) {
			return Promise.reject(reply);
		}
		return Promise.resolve({ status: 200, url: `https://projecteuler.net${path}`, body: reply, contentType: 'text/plain' });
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
	opts: { replies?: Replies; seed?: { solved: number[]; syncedAt?: number } } = {},
): Promise<Setup> {
	const state = new MemoryMemento();
	if (opts.seed) {
		await state.update(PROGRESS_KEY, opts.seed);
	}
	const progress = new ProgressStore(state);
	const session = new FakeSession();
	const client = new FakeClient(session, opts.replies ?? { '/minimal=solved': SOLVED });
	const clock = fakeClock();
	const logs: string[] = [];
	const service = new SyncService({ client, session, progress, now: clock.now, log: (l) => logs.push(l) });
	return { service, client, session, progress, state, clock, logs };
}

const SOLVED_PATH = '/minimal=solved';
const CONNECTED_PATH = '/minimal=connected';
const ABOUT_PATH = '/about';
/** Signed out: both minimal pages reply 200 with an empty body; /about has no sign-out form. */
const signedOut: Replies = { [SOLVED_PATH]: '', [CONNECTED_PATH]: '', [ABOUT_PATH]: SIGNED_OUT };

describe('SyncService.sync', () => {
	it('replaces the solved set with the minimal=solved list (1, 7, 15)', async () => {
		const s = await setup();
		const outcome = await s.service.sync();
		expect(outcome).toEqual({ kind: 'synced', solvedCount: 3, dropped: [] });
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
		expect(s.progress.syncedAt).toBe(T0);
	});

	it('unmarks a Hand Mark the site does not list and names it in dropped and the notice', async () => {
		const s = await setup({ seed: { solved: [1, 31] } });
		await s.progress.markSolved(40);
		const outcome = await s.service.sync();
		expect(outcome).toEqual({ kind: 'synced', solvedCount: 3, dropped: [31, 40] });
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
		if (outcome.kind !== 'synced') {
			throw new Error('expected synced');
		}
		expect(droppedNotice(outcome.dropped)).toBe(
			'Project Euler does not show these as solved, so they were unmarked: 31, 40.',
		);
	});

	it('a non-empty list makes exactly one request, to minimal=solved, inside session.withLock', async () => {
		const s = await setup();
		await s.service.sync();
		expect(s.client.calls).toEqual([SOLVED_PATH]);
		expect(s.session.lockCalls).toBe(1);
		expect(s.client.calledInLock).toEqual([true]);
		expect(s.client.sessions[0]).toBe(s.session);
	});

	it('an empty list with a signed-in minimal=connected means nothing solved (two requests, one lock)', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: '', [CONNECTED_PATH]: CONNECTED }, seed: { solved: [2] } });
		expect(await s.service.sync()).toEqual({ kind: 'synced', solvedCount: 0, dropped: [2] });
		expect(s.progress.solvedIds()).toEqual([]);
		expect(s.client.calls).toEqual([SOLVED_PATH, CONNECTED_PATH]);
		expect(s.session.lockCalls).toBe(1);
		expect(s.client.calledInLock).toEqual([true, true]);
	});

	it('signed out on both minimal pages and on /about throws SignedOutError and leaves data intact', async () => {
		const s = await setup({ replies: signedOut, seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect(s.client.calls).toEqual([SOLVED_PATH, CONNECTED_PATH, ABOUT_PATH]);
		expect(s.session.lockCalls).toBe(1);
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('empty minimal pages while /about shows a session: pageChanged, nothing cleared, data intact', async () => {
		const s = await setup({
			replies: { ...signedOut, [ABOUT_PATH]: SIGNED_IN_PAGE },
			seed: { solved: [2, 31], syncedAt: T0 - 120_000 },
		});
		expect(await s.service.sync()).toEqual({ kind: 'pageChanged' });
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('an unrecognised minimal=connected reply is pageChanged, without asking /about', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: '', [CONNECTED_PATH]: '<html>' }, seed: { solved: [2] } });
		expect(await s.service.sync()).toEqual({ kind: 'pageChanged' });
		expect(s.client.calls).toEqual([SOLVED_PATH, CONNECTED_PATH]);
		expect(s.progress.solvedIds()).toEqual([2]);
	});

	it('a line in another shape returns pageChanged and leaves previous data intact (no partial list)', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: BAD_SOLVED }, seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		expect(await s.service.sync()).toEqual({ kind: 'pageChanged' });
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('an HTML reply to minimal=solved returns pageChanged', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: SIGNED_IN_PAGE }, seed: { solved: [2] } });
		expect(await s.service.sync()).toEqual({ kind: 'pageChanged' });
		expect(s.progress.solvedIds()).toEqual([2]);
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

	it('pageChanged still counts toward the 60 s interval', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: BAD_SOLVED } });
		await s.service.sync();
		s.clock.advance(1_000);
		expect((await s.service.sync()).kind).toBe('tooSoon');
		expect(s.client.calls).toHaveLength(1);
	});

	it('SignedOutError from the client (redirect to sign-in) propagates and leaves data intact', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: new SignedOutError() }, seed: { solved: [2, 31], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect(s.progress.solvedIds()).toEqual([2, 31]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
	});

	it('SignedOutError from the client does not count: an immediate second sync makes the request', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: [new SignedOutError(), SOLVED] } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.client.calls).toEqual([SOLVED_PATH, SOLVED_PATH]);
		expect(s.progress.solvedIds()).toEqual([1, 7, 15]);
	});

	it('empty signed-out replies do not count: an immediate second sync makes the requests', async () => {
		const s = await setup({ replies: { ...signedOut, [SOLVED_PATH]: ['', SOLVED] } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(SignedOutError);
		expect((await s.service.sync()).kind).toBe('synced');
		expect(s.client.calls).toEqual([SOLVED_PATH, CONNECTED_PATH, ABOUT_PATH, SOLVED_PATH]);
	});

	it('SignedOutError restores the previous attempt time rather than clearing it', async () => {
		const s = await setup({ replies: { [SOLVED_PATH]: [BAD_SOLVED, new SignedOutError()] } });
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
		const s = await setup({ replies: { [SOLVED_PATH]: [new NetworkError(), SOLVED] }, seed: { solved: [2], syncedAt: T0 - 120_000 } });
		await expect(s.service.sync()).rejects.toBeInstanceOf(NetworkError);
		expect(s.progress.solvedIds()).toEqual([2]);
		expect(s.progress.syncedAt).toBe(T0 - 120_000);
		s.clock.advance(1_000);
		expect((await s.service.sync()).kind).toBe('tooSoon');
		expect(s.client.calls).toHaveLength(1);
	});

	it('logs only counts: no reply contents, no member name and no problem ids', async () => {
		const s = await setup({ seed: { solved: [31] } });
		await s.service.sync();
		expect(s.logs.some((l) => l.includes('3 solved'))).toBe(true);
		const z = await setup({ replies: { [SOLVED_PATH]: '', [CONNECTED_PATH]: CONNECTED } });
		await z.service.sync();
		const b = await setup({ replies: { [SOLVED_PATH]: BAD_SOLVED } });
		await b.service.sync();
		for (const line of [...s.logs, ...z.logs, ...b.logs]) {
			expect(line).not.toMatch(/SomeMember|##|2024|seven|31|\b7\b|\b15\b/);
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

			const withoutSeven = SOLVED.split('\r\n').filter((l) => !l.startsWith('7##')).join('\r\n');
			const s = await setup({ replies: { [SOLVED_PATH]: withoutSeven }, seed: { solved: [7, 31] } });
			const outcome = await s.service.sync();
			expect(outcome).toEqual({ kind: 'synced', solvedCount: 2, dropped: [7, 31] });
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
