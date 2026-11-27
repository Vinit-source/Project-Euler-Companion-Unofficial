import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, promises as fs, statSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FrameDecoder, encodeFrame } from '../../../src/session/cdpPipe';
import { browserArgs, removeStaleProfiles, signInWithBrowser, type LoginDeps, type LoginResult } from '../../../src/session/loginWindow';
import type { Cookies } from '../../../src/site/client';

const SESSION = 'PLACEHOLDER_SESSION_VALUE';
const KEEP = 'PLACEHOLDER_KEEP_ALIVE_VALUE';
const ROTATED = 'PLACEHOLDER_ROTATED_KEEP_ALIVE';

const tick = () => new Promise<void>((r) => setImmediate(r));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
	const end = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > end) {
			throw new Error('waitFor timed out');
		}
		await wait(5);
	}
}

/** Shaped like a ChildProcess: an EventEmitter with stdio[3]/stdio[4], pid, exitCode, signalCode, kill(). */
class FakeChild extends EventEmitter {
	pid: number | undefined = 4242;
	exitCode: number | null = null;
	signalCode: NodeJS.Signals | null = null;
	readonly toBrowser = new PassThrough(); // fd 3
	readonly fromBrowser = new PassThrough(); // fd 4
	readonly stdio: [null, null, null, PassThrough, PassThrough];
	readonly killCalls: Array<NodeJS.Signals | number | undefined> = [];
	/** If true, SIGTERM is ignored and only SIGKILL ends the process. */
	ignoreSigterm = false;

	constructor() {
		super();
		this.stdio = [null, null, null, this.toBrowser, this.fromBrowser];
	}

	kill(signal?: NodeJS.Signals | number): boolean {
		this.killCalls.push(signal);
		if (this.ignoreSigterm && signal !== 'SIGKILL') {
			return true;
		}
		setImmediate(() => this.exit(null, typeof signal === 'string' ? signal : 'SIGTERM'));
		return true;
	}

	exit(code: number | null, signal: NodeJS.Signals | null = null): void {
		if (this.exitCode !== null || this.signalCode !== null) {
			return;
		}
		this.exitCode = code;
		this.signalCode = signal;
		this.fromBrowser.end();
		this.emit('exit', code, signal);
	}
}

interface CdpCookie {
	name: string;
	value: string;
	domain: string;
	path?: string;
}

/** Reads frames the code under test writes to fd 3 and answers on fd 4. */
class FakeBrowser {
	readonly methods: string[] = [];
	readonly params: unknown[] = [];
	cookies: CdpCookie[] = [];
	/** Methods answered with a CDP error instead of a result. */
	readonly failing = new Set<string>();
	private readonly decoder = new FrameDecoder();

	constructor(readonly child: FakeChild) {
		child.toBrowser.on('data', (chunk: Buffer) => {
			for (const raw of this.decoder.push(chunk)) {
				this.handle(JSON.parse(raw));
			}
		});
	}

	private handle(msg: { id: number; method: string; params?: unknown }): void {
		this.methods.push(msg.method);
		this.params.push(msg.params);
		if (this.failing.has(msg.method)) {
			this.reply({ id: msg.id, error: { code: -32000, message: 'nope' } });
			return;
		}
		switch (msg.method) {
			case 'Storage.getCookies':
				this.reply({ id: msg.id, result: { cookies: this.cookies } });
				break;
			case 'Browser.close':
				this.reply({ id: msg.id, result: {} });
				setImmediate(() => this.child.exit(0));
				break;
			default:
				this.reply({ id: msg.id, result: {} });
		}
	}

	private reply(obj: object): void {
		if (!this.child.fromBrowser.writableEnded) {
			this.child.fromBrowser.write(encodeFrame(obj));
		}
	}

	page(url: string, targetId = 'T1', method = 'Target.targetInfoChanged', type = 'page'): void {
		this.reply({ method, params: { targetInfo: { targetId, type, url, title: '', attached: false } } });
	}

	count(method: string): number {
		return this.methods.filter((m) => m === method).length;
	}
}

const siteCookies = (): CdpCookie[] => [
	{ name: '__Host-PHPSESSID', value: SESSION, domain: 'projecteuler.net', path: '/' },
	{ name: 'keep_alive', value: KEEP, domain: 'projecteuler.net', path: '/' },
];

describe('browserArgs', () => {
	it('uses a pipe, never a port, and opens the sign-in page', () => {
		const args = browserArgs('/tmp/profile-x');
		expect(args).toEqual([
			'--user-data-dir=/tmp/profile-x',
			'--remote-debugging-pipe',
			'--no-first-run',
			'--no-default-browser-check',
			'--disable-extensions',
			'--disable-background-networking',
			'--disable-component-update',
			'--disable-sync',
			'--no-pings',
			'https://projecteuler.net/sign_in',
		]);
		expect(args.some((a) => a.startsWith('--remote-debugging-port'))).toBe(false);
	});
});

describe('removeStaleProfiles (review fix: profiles left by a crash)', () => {
	it('removes only old directories with our prefix, never recent ones or other names', async () => {
		const base = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-stale-'));
		try {
			const old = path.join(base, 'euler-companion-login-OLD');
			const recent = path.join(base, 'euler-companion-login-NEW');
			const other = path.join(base, 'something-else');
			const oldFile = path.join(base, 'euler-companion-login-file');
			for (const d of [old, recent, other]) {
				await fs.mkdir(d);
				await fs.writeFile(path.join(d, 'Cookies'), 'PLACEHOLDER');
			}
			await fs.writeFile(oldFile, 'x');
			const past = new Date(Date.now() - 60 * 60 * 1000);
			await fs.utimes(old, past, past);
			await fs.utimes(other, past, past);
			await fs.utimes(oldFile, past, past);
			expect(await removeStaleProfiles(base)).toBe(1);
			expect(existsSync(old)).toBe(false);
			expect(existsSync(recent)).toBe(true);
			expect(existsSync(other)).toBe(true);
			expect(existsSync(oldFile)).toBe(true);
		} finally {
			await fs.rm(base, { recursive: true, force: true });
		}
	});

	it('never throws for a missing folder', async () => {
		expect(await removeStaleProfiles('/nonexistent/euler-dir')).toBe(0);
	});
});

describe('signInWithBrowser', () => {
	let tmpDir: string;
	let child: FakeChild;
	let browser: FakeBrowser;
	let spawnCalls: Array<{ command: string; args: readonly string[]; options: SpawnOptions }>;
	let profileDir: string | undefined;
	let profileModeDuringRun: number | undefined;
	let logs: string[];

	beforeEach(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-login-test-'));
		child = new FakeChild();
		browser = new FakeBrowser(child);
		spawnCalls = [];
		profileDir = undefined;
		profileModeDuringRun = undefined;
		logs = [];
	});

	afterEach(async () => {
		try {
			// In every case the temporary profile is gone once signInWithBrowser has resolved.
			expect(await fs.readdir(tmpDir)).toEqual([]);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	function deps(overrides: Partial<LoginDeps> = {}): LoginDeps {
		return {
			browserPath: '/fake/browser',
			verify: vi.fn(async (c: Cookies) => c),
			timeoutMs: 5000,
			cancel: new AbortController().signal,
			spawn: (command, args, options) => {
				spawnCalls.push({ command, args, options });
				const arg = args.find((a) => a.startsWith('--user-data-dir='));
				profileDir = arg?.slice('--user-data-dir='.length);
				if (profileDir) {
					profileModeDuringRun = statSync(profileDir).mode & 0o777;
				}
				return child as unknown as ChildProcess;
			},
			tmpDir,
			log: (line) => logs.push(line),
			...overrides,
		};
	}

	/** Starts sign-in and waits until the code has subscribed and asked for target discovery. */
	async function start(d: LoginDeps): Promise<{ result: Promise<LoginResult> }> {
		const result = signInWithBrowser(d);
		await waitFor(() => browser.count('Target.setDiscoverTargets') === 1);
		return { result };
	}

	async function expectCleanedUp(opts: { killed: boolean }): Promise<void> {
		expect(profileDir).toBeDefined();
		expect(existsSync(profileDir!)).toBe(false);
		expect(await fs.readdir(tmpDir)).toEqual([]);
		// The pipe is disposed: nothing is listening on fd 4 any more.
		expect(child.fromBrowser.listenerCount('data')).toBe(0);
		expect(child.listenerCount('exit')).toBe(0);
		if (opts.killed) {
			expect(child.killCalls.length).toBeGreaterThan(0);
		} else {
			expect(child.killCalls).toEqual([]);
		}
		for (const line of logs) {
			expect(line).not.toContain('PLACEHOLDER');
		}
	}

	it('spawns the browser with a private temporary profile, a pipe and no shell', async () => {
		const { result: run } = await start(deps({ timeoutMs: 30 }));
		expect(spawnCalls).toHaveLength(1);
		expect(spawnCalls[0].command).toBe('/fake/browser');
		expect(spawnCalls[0].args).toEqual(browserArgs(profileDir!));
		expect(spawnCalls[0].options).toMatchObject({
			stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
			shell: false,
		});
		expect(path.dirname(profileDir!)).toBe(tmpDir);
		expect(path.basename(profileDir!)).toMatch(/^euler-companion-login-/);
		if (process.platform !== 'win32') {
			expect(profileModeDuringRun).toBe(0o700);
		}
		expect(browser.params[0]).toEqual({ discover: true });
		expect(await run).toEqual({ kind: 'timeout' });
	});

	it('signs in when a projecteuler.net page other than /sign_in appears and verify succeeds', async () => {
		browser.cookies = siteCookies();
		const verify = vi.fn(async (c: Cookies) => ({ ...c, keep_alive: ROTATED }));
		const { result: run } = await start(deps({ verify }));
		browser.page('https://projecteuler.net/sign_in', 'T1', 'Target.targetCreated');
		browser.page('https://projecteuler.net/archives');
		const result = await run;
		expect(result).toEqual({
			kind: 'signedIn',
			cookies: { '__Host-PHPSESSID': SESSION, keep_alive: ROTATED },
		});
		expect(verify).toHaveBeenCalledTimes(1);
		expect(verify).toHaveBeenCalledWith({ '__Host-PHPSESSID': SESSION, keep_alive: KEEP });
		expect(browser.count('Storage.getCookies')).toBe(1);
		expect(browser.params[browser.methods.indexOf('Storage.getCookies')]).toEqual({});
		expect(browser.methods).toContain('Browser.close');
		// The fake browser exits on Browser.close, so no kill was needed.
		await expectCleanedUp({ killed: false });
	});

	it('kills the browser after success if it does not exit on Browser.close', async () => {
		browser.cookies = siteCookies();
		browser.failing.add('Browser.close');
		const { result: run } = await start(deps());
		browser.page('https://projecteuler.net/progress');
		expect((await run).kind).toBe('signedIn');
		await expectCleanedUp({ killed: true });
		expect(child.killCalls).toEqual([undefined]);
	});

	it('ignores /sign_in pages, other hosts, plain http and non-page targets', async () => {
		browser.cookies = siteCookies();
		const verify = vi.fn(async (c: Cookies) => c);
		const { result: run } = await start(deps({ verify, timeoutMs: 150 }));
		browser.page('https://projecteuler.net/sign_in', 'T1', 'Target.targetCreated');
		browser.page('https://projecteuler.net/sign_in?x=1', 'T1');
		browser.page('https://example.com/archives', 'T2', 'Target.targetCreated');
		browser.page('https://projecteuler.net.example.com/archives', 'T3');
		browser.page('http://projecteuler.net/archives', 'T4');
		browser.page('https://projecteuler.net:8443/archives', 'T5');
		browser.page('https://projecteuler.net/archives', 'T6', 'Target.targetInfoChanged', 'service_worker');
		browser.page('https://projecteuler.net/archives', 'T7', 'Target.targetInfoChanged', 'iframe');
		browser.page('https://projecteuler.net/archives', 'T8', 'Target.attachedToTarget');
		expect(await run).toEqual({ kind: 'timeout' });
		expect(browser.count('Storage.getCookies')).toBe(0);
		expect(verify).not.toHaveBeenCalled();
		await expectCleanedUp({ killed: true });
	});

	it('drops cookies for other domains and other names before calling verify', async () => {
		browser.cookies = [
			{ name: 'keep_alive', value: 'PLACEHOLDER_EVIL', domain: 'evil.example', path: '/' },
			{ name: '__Host-PHPSESSID', value: 'PLACEHOLDER_SUB', domain: 'sub.projecteuler.net', path: '/' },
			{ name: 'PHPSESSID', value: 'PLACEHOLDER_OTHER_NAME', domain: 'projecteuler.net', path: '/' },
			{ name: 'tracking', value: 'PLACEHOLDER_TRACKING', domain: '.projecteuler.net', path: '/' },
			{ name: '__Host-PHPSESSID', value: SESSION, domain: 'projecteuler.net', path: '/' },
			{ name: 'keep_alive', value: KEEP, domain: '.projecteuler.net', path: '/' },
		];
		const verify = vi.fn(async (c: Cookies) => c);
		const { result: run } = await start(deps({ verify }));
		browser.page('https://projecteuler.net/progress');
		expect(await run).toEqual({ kind: 'signedIn', cookies: { '__Host-PHPSESSID': SESSION, keep_alive: KEEP } });
		expect(verify).toHaveBeenCalledWith({ '__Host-PHPSESSID': SESSION, keep_alive: KEEP });
	});

	it('does not call verify without a __Host-PHPSESSID cookie', async () => {
		browser.cookies = [{ name: 'keep_alive', value: KEEP, domain: 'projecteuler.net' }];
		const verify = vi.fn(async (c: Cookies) => c);
		const { result: run } = await start(deps({ verify, timeoutMs: 150 }));
		browser.page('https://projecteuler.net/progress');
		await waitFor(() => browser.count('Storage.getCookies') === 1);
		expect(await run).toEqual({ kind: 'timeout' });
		expect(verify).not.toHaveBeenCalled();
	});

	it('verifies at most once per navigation', async () => {
		browser.cookies = siteCookies();
		const verify = vi.fn(async () => undefined);
		const { result: run } = await start(deps({ verify, timeoutMs: 300 }));
		browser.page('https://projecteuler.net/about', 'T1', 'Target.targetCreated');
		await waitFor(() => verify.mock.calls.length === 1);
		browser.page('https://projecteuler.net/about');
		browser.page('https://projecteuler.net/about');
		await wait(50);
		expect(verify).toHaveBeenCalledTimes(1);
		expect(browser.count('Storage.getCookies')).toBe(1);
		expect(await run).toEqual({ kind: 'timeout' });
		expect(verify).toHaveBeenCalledTimes(1);
	});

	it('verifies again on a new navigation after a failed verify', async () => {
		browser.cookies = siteCookies();
		const verify = vi
			.fn<(c: Cookies) => Promise<Cookies | undefined>>()
			.mockResolvedValueOnce(undefined)
			.mockImplementationOnce(async (c) => c);
		const { result: run } = await start(deps({ verify }));
		browser.page('https://projecteuler.net/about');
		await waitFor(() => verify.mock.calls.length === 1);
		browser.page('https://projecteuler.net/archives');
		expect(await run).toEqual({ kind: 'signedIn', cookies: { '__Host-PHPSESSID': SESSION, keep_alive: KEEP } });
		expect(verify).toHaveBeenCalledTimes(2);
	});

	it('treats returning to the same URL after /sign_in as a new navigation', async () => {
		browser.cookies = siteCookies();
		const verify = vi
			.fn<(c: Cookies) => Promise<Cookies | undefined>>()
			.mockResolvedValueOnce(undefined)
			.mockImplementationOnce(async (c) => c);
		const { result: run } = await start(deps({ verify }));
		browser.page('https://projecteuler.net/about');
		await waitFor(() => verify.mock.calls.length === 1);
		browser.page('https://projecteuler.net/sign_in');
		browser.page('https://projecteuler.net/about');
		expect((await run).kind).toBe('signedIn');
		expect(verify).toHaveBeenCalledTimes(2);
	});

	it('keeps waiting when verify throws', async () => {
		browser.cookies = siteCookies();
		const verify = vi.fn(async () => {
			throw new Error('network');
		});
		const { result: run } = await start(deps({ verify, timeoutMs: 150 }));
		browser.page('https://projecteuler.net/progress');
		expect(await run).toEqual({ kind: 'timeout' });
		expect(verify).toHaveBeenCalledTimes(1);
	});

	it('returns timeout and cleans up', async () => {
		const { result: run } = await start(deps({ timeoutMs: 50 }));
		expect(await run).toEqual({ kind: 'timeout' });
		await expectCleanedUp({ killed: true });
	});

	it('returns cancelled when the signal aborts and cleans up', async () => {
		const ac = new AbortController();
		const { result: run } = await start(deps({ cancel: ac.signal }));
		ac.abort();
		expect(await run).toEqual({ kind: 'cancelled' });
		await expectCleanedUp({ killed: true });
	});

	it('returns cancelled without creating anything if already aborted', async () => {
		const ac = new AbortController();
		ac.abort();
		expect(await signInWithBrowser(deps({ cancel: ac.signal }))).toEqual({ kind: 'cancelled' });
		expect(spawnCalls).toHaveLength(0);
		expect(await fs.readdir(tmpDir)).toEqual([]);
	});

	it('returns cancelled and removes the profile if aborted before the browser starts', async () => {
		const ac = new AbortController();
		const realChmod = fs.chmod;
		const chmod = vi.spyOn(fs, 'chmod').mockImplementation(async (p, mode) => {
			await realChmod(p, mode);
			ac.abort();
		});
		try {
			expect(await signInWithBrowser(deps({ cancel: ac.signal }))).toEqual({ kind: 'cancelled' });
		} finally {
			chmod.mockRestore();
		}
		expect(spawnCalls).toHaveLength(0);
		expect(await fs.readdir(tmpDir)).toEqual([]);
	});

	it('returns closed when the user closes the browser (process exits)', async () => {
		const { result: run } = await start(deps());
		child.exit(0);
		expect(await run).toEqual({ kind: 'closed' });
		await expectCleanedUp({ killed: false });
	});

	it('returns closed when the last page closes while the browser keeps running (macOS)', async () => {
		const { result: run } = await start(deps());
		browser.page('https://projecteuler.net/sign_in', 'T1', 'Target.targetCreated');
		browser.page('https://projecteuler.net/sign_in', 'T2', 'Target.targetCreated');
		(browser as unknown as { reply(o: object): void }).reply({ method: 'Target.targetDestroyed', params: { targetId: 'T2' } });
		(browser as unknown as { reply(o: object): void }).reply({ method: 'Target.targetDestroyed', params: { targetId: 'T1' } });
		expect(await run).toEqual({ kind: 'closed' });
		await expectCleanedUp({ killed: true });
	});

	it('returns closed when the pipe closes while the process lingers', async () => {
		const { result: run } = await start(deps());
		child.fromBrowser.end();
		expect(await run).toEqual({ kind: 'closed' });
		await expectCleanedUp({ killed: true });
	});

	it('sends SIGKILL if the browser ignores SIGTERM', async () => {
		child.ignoreSigterm = true;
		const { result: run } = await start(deps({ timeoutMs: 20 }));
		expect(await run).toEqual({ kind: 'timeout' });
		expect(child.killCalls).toEqual([undefined, 'SIGKILL']);
		await expectCleanedUp({ killed: true });
	}, 10_000);

	it('returns failed when spawn throws, and removes the profile', async () => {
		const result = await signInWithBrowser(
			deps({
				spawn: (_c, args) => {
					profileDir = args[0].slice('--user-data-dir='.length);
					throw new Error('spawn EACCES');
				},
			}),
		);
		expect(result.kind).toBe('failed');
		expect(existsSync(profileDir!)).toBe(false);
		expect(await fs.readdir(tmpDir)).toEqual([]);
	});

	it('returns failed when the browser cannot be started (spawn error event), without killing', async () => {
		child.pid = undefined;
		const result = signInWithBrowser(deps());
		await waitFor(() => spawnCalls.length === 1);
		await tick();
		child.emit('error', Object.assign(new Error('spawn /fake/browser ENOENT'), { code: 'ENOENT' }));
		const r = await result;
		expect(r.kind).toBe('failed');
		expect(child.killCalls).toEqual([]);
		expect(existsSync(profileDir!)).toBe(false);
		expect(await fs.readdir(tmpDir)).toEqual([]);
	});

	it('returns failed when the browser refuses target discovery', async () => {
		browser.failing.add('Target.setDiscoverTargets');
		const result = await signInWithBrowser(deps());
		expect(result.kind).toBe('failed');
		await expectCleanedUp({ killed: true });
	});

	it('never writes cookie values to the log', async () => {
		browser.cookies = siteCookies();
		const { result: run } = await start(deps());
		browser.page('https://projecteuler.net/progress');
		expect((await run).kind).toBe('signedIn');
		expect(logs.length).toBeGreaterThan(0);
		expect(logs.join('\n')).not.toMatch(/PLACEHOLDER/);
	});
});
