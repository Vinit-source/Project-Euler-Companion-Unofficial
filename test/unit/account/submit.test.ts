// Task 8 checks for Submit Answer. Fake client and fake UI only; nothing here touches the network.
// Every answer value is an obvious placeholder (PLAN.md section 2).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Cooldown } from '../../../src/account/cooldown';
import { SubmitService } from '../../../src/account/submit';
import type { SubmitUi } from '../../../src/account/submit';
import type { LockedSession } from '../../../src/account/sync';
import { COOLDOWN_KEY, PROGRESS_KEY } from '../../../src/constants';
import { ProgressStore } from '../../../src/progress/store';
import type { Cookies, PeResponse } from '../../../src/site/client';
import { NetworkError, SignedOutError } from '../../../src/site/errors';
import { MemoryMemento } from '../../../src/util';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

const ANSWER = 'PLACEHOLDER42';
const T0 = 1_700_000_000_000;

/** `problem-open.html` (problem 5, token FAKE_ANSWER_TOKEN_456), rewritten for another id or token. */
function openPage(id = 5, token = 'FAKE_ANSWER_TOKEN_456'): string {
	return fixture('problem-open.html')
		.replace('action="problem=5"', `action="problem=${id}"`)
		.replace('name="guess_5"', `name="guess_${id}"`)
		.replace('value="FAKE_ANSWER_TOKEN_456"', `value="${token}"`);
}

function resp(body: string, path: string): PeResponse {
	return { status: 200, url: `https://projecteuler.net${path}`, body, contentType: 'text/html; charset=UTF-8' };
}

type Call =
	| { method: 'GET'; path: string; inLock: boolean }
	| { method: 'POST'; path: string; form: Record<string, string>; inLock: boolean };

type Reply = string | Error | Promise<string>;

class FakeSession implements LockedSession {
	lockCalls = 0;
	depth = 0;
	read(): Promise<Cookies | undefined> {
		return Promise.resolve({ '__Host-PHPSESSID': 'FAKE_COOKIE' });
	}
	write(): Promise<void> {
		return Promise.resolve();
	}
	async withLock<T>(fn: () => Promise<T>): Promise<T> {
		this.lockCalls++;
		this.depth++;
		try {
			return await fn();
		} finally {
			this.depth--;
		}
	}
}

class FakeClient {
	readonly calls: Call[] = [];
	constructor(
		private readonly session: FakeSession,
		private readonly gets: Reply[],
		private readonly posts: Reply[] = [],
	) {}
	async getAuthed(path: string): Promise<PeResponse> {
		this.calls.push({ method: 'GET', path, inLock: this.session.depth > 0 });
		return resp(await take(this.gets, 'GET'), path);
	}
	async postAuthed(path: string, form: Record<string, string>): Promise<PeResponse> {
		this.calls.push({ method: 'POST', path, form: { ...form }, inLock: this.session.depth > 0 });
		return resp(await take(this.posts, 'POST'), path);
	}
}

async function take(queue: Reply[], what: string): Promise<string> {
	const next = queue.shift();
	if (next === undefined) {
		throw new Error(`unexpected ${what}`);
	}
	if (next instanceof Error) {
		throw next;
	}
	return next;
}

class FakeUi implements SubmitUi {
	asked = 0;
	confirmed: { id: number; value: string }[] = [];
	validate: ((raw: string) => string | undefined) | undefined;
	suggestion: string | undefined;
	constructor(
		/** What the user types; null means the input box is cancelled. */
		private readonly typed: string | null = ANSWER,
		private readonly confirmResult: boolean | Promise<boolean> = true,
	) {}
	askAnswer(id: number, suggestion: string | undefined, validate: (raw: string) => string | undefined): Promise<string | undefined> {
		this.asked++;
		this.suggestion = suggestion;
		this.validate = validate;
		return Promise.resolve(this.typed ?? undefined);
	}
	confirm(id: number, value: string): Promise<boolean> {
		this.confirmed.push({ id, value });
		return Promise.resolve(this.confirmResult);
	}
}

interface Setup {
	state: MemoryMemento;
	session: FakeSession;
	client: FakeClient;
	ui: FakeUi;
	progress: ProgressStore;
	cooldown: Cooldown;
	service: SubmitService;
	logs: string[];
	clock: { t: number };
}

function setup(opts: { gets?: Reply[]; posts?: Reply[]; ui?: FakeUi; state?: MemoryMemento; clock?: { t: number } } = {}): Setup {
	const state = opts.state ?? new MemoryMemento();
	const clock = opts.clock ?? { t: T0 };
	const session = new FakeSession();
	const client = new FakeClient(session, opts.gets ?? [], opts.posts ?? []);
	const ui = opts.ui ?? new FakeUi();
	const progress = new ProgressStore(state);
	const cooldown = new Cooldown(state, () => clock.t);
	const logs: string[] = [];
	const service = new SubmitService({ client, session, progress, cooldown, ui, log: (l) => logs.push(l) });
	return { state, session, client, ui, progress, cooldown, service, logs, clock };
}

function dumpState(state: MemoryMemento): string {
	const data = (state as unknown as { data: Map<string, unknown> }).data;
	return JSON.stringify([...data.entries()]);
}

describe('SubmitService', () => {
	it('sends nothing when the modal is cancelled', async () => {
		const s = setup({ gets: [openPage()], ui: new FakeUi(ANSWER, false) });
		expect(await s.service.submit(5)).toEqual({ kind: 'cancelled' });
		expect(s.ui.confirmed).toEqual([{ id: 5, value: ANSWER }]);
		expect(s.client.calls).toEqual([]);
		expect(s.session.lockCalls).toBe(0);
		expect(s.service.busy).toBe(false);
	});

	it('sends nothing when the input box is cancelled', async () => {
		const s = setup({ gets: [openPage()], ui: new FakeUi(null) });
		expect(await s.service.submit(5, 'PLACEHOLDER_SUGGESTION')).toEqual({ kind: 'cancelled' });
		expect(s.ui.suggestion).toBe('PLACEHOLDER_SUGGESTION');
		expect(s.ui.confirmed).toEqual([]);
		expect(s.client.calls).toEqual([]);
	});

	it('passes a validator that reports normaliseAnswer reasons, and refuses an invalid value', async () => {
		const s = setup({ ui: new FakeUi('   ') });
		expect(await s.service.submit(5)).toEqual({ kind: 'cancelled' });
		expect(s.ui.validate?.('')).toMatch(/empty/);
		expect(s.ui.validate?.('x'.repeat(31))).toMatch(/at most 30/);
		expect(s.ui.validate?.(ANSWER)).toBeUndefined();
		expect(s.ui.confirmed).toEqual([]);
		expect(s.client.calls).toEqual([]);
	});

	it('makes exactly one GET then one POST with the field and token from that GET, inside one lock', async () => {
		const s = setup({ gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		expect(await s.service.submit(5)).toEqual({ kind: 'wrong' });
		expect(s.client.calls).toEqual([
			{ method: 'GET', path: '/problem=5', inLock: true },
			{ method: 'POST', path: '/problem=5', form: { guess_5: ANSWER, csrf_token: 'FAKE_ANSWER_TOKEN_456' }, inLock: true },
		]);
		expect(s.session.lockCalls).toBe(1);
	});

	it('uses each GET’s own token: two runs, two different tokens', async () => {
		const state = new MemoryMemento();
		const clock = { t: T0 };
		const a = setup({ state, clock, gets: [openPage(5, 'FAKE_TOKEN_A')], posts: [fixture('submit-disagree.html')] });
		expect(await a.service.submit(5)).toEqual({ kind: 'unknown' });
		const b = setup({ state, clock, gets: [openPage(5, 'FAKE_TOKEN_B')], posts: [fixture('submit-disagree.html')] });
		expect(await b.service.submit(5)).toEqual({ kind: 'unknown' });
		const postOf = (c: FakeClient) => c.calls.find((x) => x.method === 'POST');
		expect(postOf(a.client)).toMatchObject({ form: { guess_5: ANSWER, csrf_token: 'FAKE_TOKEN_A' } });
		expect(postOf(b.client)).toMatchObject({ form: { guess_5: ANSWER, csrf_token: 'FAKE_TOKEN_B' } });

		// The same service, run twice, also takes the token from each run's own GET.
		const c = setup({
			gets: [openPage(5, 'FAKE_TOKEN_C1'), openPage(5, 'FAKE_TOKEN_C2')],
			posts: [fixture('submit-disagree.html'), fixture('submit-disagree.html')],
		});
		await c.service.submit(5);
		await c.service.submit(5);
		const tokens = c.client.calls.flatMap((x) => (x.method === 'POST' ? [x.form.csrf_token] : []));
		expect(tokens).toEqual(['FAKE_TOKEN_C1', 'FAKE_TOKEN_C2']);
	});

	it('a correct reply marks the problem solved', async () => {
		const s = setup({ gets: [openPage(1)], posts: [fixture('submit-correct.html')] });
		expect(await s.service.submit(1)).toEqual({ kind: 'correct' });
		expect(s.progress.isSolved(1)).toBe(true);
		expect(s.cooldown.remainingMs()).toBe(0);
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
	});

	it('a solved page sends no POST and marks the problem solved', async () => {
		const s = setup({ gets: [fixture('problem-solved.html')] });
		expect(await s.service.submit(1)).toEqual({ kind: 'alreadySolved' });
		expect(s.client.calls).toEqual([{ method: 'GET', path: '/problem=1', inLock: true }]);
		expect(s.progress.isSolved(1)).toBe(true);
	});

	it('a signed-out page throws SignedOutError and sends no POST', async () => {
		const s = setup({ gets: [fixture('signed-out.html')] });
		const err = await s.service.submit(5).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SignedOutError);
		expect((err as Error).message).not.toContain(ANSWER);
		expect(s.client.calls).toEqual([{ method: 'GET', path: '/problem=5', inLock: true }]);
		expect(s.progress.solvedIds()).toEqual([]);
		expect(s.service.busy).toBe(false);
	});

	it('an unrecognised problem page sends no POST', async () => {
		const s = setup({ gets: [fixture('submit-correct.html'), ''] });
		expect(await s.service.submit(5)).toEqual({ kind: 'pageUnknown' });
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
		expect(s.progress.solvedIds()).toEqual([]);
	});

	it('a signed-in page with no answer form, listed by minimal=solved, is already solved; nothing posted', async () => {
		const noForm = fixture('submit-unattended-only.html');
		const s = setup({ gets: [noForm, fixture('minimal-solved.txt')] });
		expect(await s.service.submit(7)).toEqual({ kind: 'alreadySolved' });
		expect(s.client.calls).toEqual([
			{ method: 'GET', path: '/problem=7', inLock: true },
			{ method: 'GET', path: '/minimal=solved', inLock: true },
		]);
		expect(s.progress.solvedIds()).toEqual([7]);
		expect(s.logs.join('\n')).not.toContain(ANSWER);
	});

	it('a page with no answer form that minimal=solved does not list stays unrecognised, with an outline', async () => {
		const s = setup({ gets: [fixture('submit-unattended-only.html'), fixture('minimal-solved.txt')] });
		expect(await s.service.submit(8)).toEqual({ kind: 'pageUnknown' });
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
		expect(s.progress.solvedIds()).toEqual([]);
		expect(s.logs.some((l) => l.includes('page outline:'))).toBe(true);
	});

	it('wrong starts a cool-down that survives re-creating the Cooldown and the service, and refuses before any prompt', async () => {
		const state = new MemoryMemento();
		const clock = { t: T0 };
		const first = setup({ state, clock, gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		expect(await first.service.submit(5)).toEqual({ kind: 'wrong' });
		expect(state.get(COOLDOWN_KEY)).toBe(T0 + 60_000);
		expect(first.progress.isSolved(5)).toBe(false);

		clock.t = T0 + 20_500;
		const again = setup({ state, clock, gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		expect(await again.service.submit(5)).toEqual({ kind: 'coolingDown', secondsLeft: 40 });
		expect(again.ui.asked).toBe(0);
		expect(again.ui.confirmed).toEqual([]);
		expect(again.client.calls).toEqual([]);
		expect(again.service.busy).toBe(false);

		clock.t = T0 + 60_000;
		expect(await again.service.submit(5)).toEqual({ kind: 'wrong' });
		expect(again.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
	});

	it('a cool-down started while the prompts were open still applies before the GET', async () => {
		const state = new MemoryMemento();
		const clock = { t: T0 };
		const ui = new FakeUi();
		ui.confirm = async (id, value) => {
			ui.confirmed.push({ id, value });
			await new Cooldown(state, () => clock.t).start(); // e.g. another window
			return true;
		};
		const s = setup({ state, clock, ui, gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		expect(await s.service.submit(5)).toEqual({ kind: 'coolingDown', secondsLeft: 60 });
		expect(s.client.calls).toEqual([]);
	});

	it('an unknown (disagreeing) reply records nothing, starts no cool-down and makes no further request', async () => {
		const s = setup({ gets: [openPage(1)], posts: [fixture('submit-disagree.html')] });
		expect(await s.service.submit(1)).toEqual({ kind: 'unknown' });
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
		expect(s.progress.solvedIds()).toEqual([]);
		expect(s.cooldown.remainingMs()).toBe(0);
		expect(s.state.get(PROGRESS_KEY)).toBeUndefined();
		expect(s.state.get(COOLDOWN_KEY)).toBeUndefined();
	});

	it('refuses a second submit while the first waits in the confirm modal', async () => {
		let release!: (v: boolean) => void;
		const ui = new FakeUi(ANSWER, new Promise<boolean>((r) => (release = r)));
		const s = setup({ ui, gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		const first = s.service.submit(5);
		expect(s.service.busy).toBe(true);
		expect(await s.service.submit(5)).toEqual({ kind: 'busy' });
		expect(await s.service.submit(7)).toEqual({ kind: 'busy' });
		expect(ui.asked).toBe(1);
		release(true);
		expect(await first).toEqual({ kind: 'wrong' });
		expect(s.service.busy).toBe(false);
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
	});

	it('refuses a second submit while the first waits on its GET', async () => {
		let release!: (body: string) => void;
		const pending = new Promise<string>((r) => (release = r));
		const s = setup({ gets: [pending], posts: [fixture('submit-wrong.html')] });
		const first = s.service.submit(5);
		await new Promise((r) => setTimeout(r, 0));
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET']);
		expect(await s.service.submit(5)).toEqual({ kind: 'busy' });
		expect(s.ui.asked).toBe(1);
		release(openPage());
		expect(await first).toEqual({ kind: 'wrong' });
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
	});

	it('a POST that throws records nothing and is not retried', async () => {
		const s = setup({ gets: [openPage()], posts: [new NetworkError()] });
		await expect(s.service.submit(5)).rejects.toBeInstanceOf(NetworkError);
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET', 'POST']);
		expect(s.progress.solvedIds()).toEqual([]);
		expect(s.cooldown.remainingMs()).toBe(0);
		expect(s.service.busy).toBe(false);
	});

	it('normalises 233,168 to 233168 for both the modal and the POST', async () => {
		const s = setup({ ui: new FakeUi(' 233,168 '), gets: [openPage()], posts: [fixture('submit-disagree.html')] });
		await s.service.submit(5);
		expect(s.ui.confirmed).toEqual([{ id: 5, value: '233168' }]);
		expect(s.client.calls[1]).toMatchObject({ method: 'POST', form: { guess_5: '233168' } });
	});

	it('keeps the answer out of every log line and out of stored state', async () => {
		const outcomes = [
			{ id: 5, gets: [openPage()], posts: [fixture('submit-wrong.html')] },
			{ id: 1, gets: [openPage(1)], posts: [fixture('submit-correct.html')] },
			{ id: 1, gets: [openPage(1)], posts: [fixture('submit-disagree.html')] },
			{ id: 1, gets: [fixture('problem-solved.html')], posts: [] },
		];
		for (const o of outcomes) {
			const s = setup({ gets: o.gets, posts: o.posts });
			await s.service.submit(o.id);
			expect(s.logs.length).toBeGreaterThan(0);
			for (const line of s.logs) {
				expect(line).not.toContain(ANSWER);
				expect(line).not.toContain('FAKE_ANSWER_TOKEN_456');
			}
			const stored = dumpState(s.state);
			expect(stored).not.toContain(ANSWER);
			expect(stored).not.toContain('FAKE_ANSWER_TOKEN_456');
		}
		const wrong = setup({ gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		await wrong.service.submit(5);
		expect(wrong.logs).toContain('submit: problem 5 → wrong');
	});

	it('writes no files: the module imports neither fs nor vscode', () => {
		const src = readFileSync(join(__dirname, '..', '..', '..', 'src', 'account', 'submit.ts'), 'utf8');
		expect(src).not.toMatch(/from ['"](node:)?fs(\/promises)?['"]/);
		expect(src).not.toMatch(/from ['"]vscode['"]/);
	});
});

describe('SubmitService with a preset answer ("Submit this answer" after a run)', () => {
	const PRESET = 'PLACEHOLDER_PRESET';

	it('skips the input box but still asks for confirmation, then sends one GET and one POST', async () => {
		const s = setup({ gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		expect(await s.service.submit(5, undefined, PRESET)).toEqual({ kind: 'wrong' });
		expect(s.ui.asked).toBe(0);
		expect(s.ui.confirmed).toEqual([{ id: 5, value: PRESET }]);
		expect(s.client.calls).toEqual([
			{ method: 'GET', path: '/problem=5', inLock: true },
			{ method: 'POST', path: '/problem=5', form: { guess_5: PRESET, csrf_token: 'FAKE_ANSWER_TOKEN_456' }, inLock: true },
		]);
	});

	it('sends nothing when the confirmation is cancelled', async () => {
		const s = setup({ gets: [openPage()], ui: new FakeUi(ANSWER, false) });
		expect(await s.service.submit(5, undefined, PRESET)).toEqual({ kind: 'cancelled' });
		expect(s.ui.asked).toBe(0);
		expect(s.ui.confirmed).toEqual([{ id: 5, value: PRESET }]);
		expect(s.client.calls).toEqual([]);
	});

	it('is refused during the cool-down before any confirmation', async () => {
		const s = setup({ gets: [openPage()] });
		await s.cooldown.start();
		expect((await s.service.submit(5, undefined, PRESET)).kind).toBe('coolingDown');
		expect(s.ui.confirmed).toEqual([]);
		expect(s.client.calls).toEqual([]);
	});

	it('normalises the preset, so the modal shows exactly what is sent', async () => {
		const s = setup({ gets: [openPage()], posts: [fixture('submit-wrong.html')] });
		await s.service.submit(5, undefined, '233,168');
		expect(s.ui.confirmed).toEqual([{ id: 5, value: '233168' }]);
		expect(s.client.calls[1]).toMatchObject({ method: 'POST', form: { guess_5: '233168' } });
	});

	it('falls back to the input box, pre-filled, when the preset is not a valid answer', async () => {
		const bad = 'x'.repeat(31);
		const s = setup({ gets: [openPage()], ui: new FakeUi(null) });
		expect(await s.service.submit(5, undefined, bad)).toEqual({ kind: 'cancelled' });
		expect(s.ui.asked).toBe(1);
		expect(s.ui.suggestion).toBe(bad);
		expect(s.client.calls).toEqual([]);
	});
});

describe('SubmitService on an unrecognised page', () => {
	it('sends no POST and logs a value-free outline of the page', async () => {
		const odd = openPage().replace('<input type="submit" value="Check">', '<input type="text" name="captcha"><input type="submit" value="Check">');
		const s = setup({ gets: [odd] });
		expect(await s.service.submit(5)).toEqual({ kind: 'pageUnknown' });
		expect(s.client.calls.map((c) => c.method)).toEqual(['GET']);
		const log = s.logs.join('\n');
		expect(log).toMatch(/page outline: .*input\[text\] captcha/);
		expect(log).not.toContain(ANSWER);
		expect(log).not.toContain('FAKE_ANSWER_TOKEN_456');
	});
});
