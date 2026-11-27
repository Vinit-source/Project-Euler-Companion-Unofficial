// Launch a browser with a temporary profile over --remote-debugging-pipe, let the member sign in,
// capture only the projecteuler.net session cookies, and clean up (PLAN.md 6.4 "Sign-in window",
// docs/adr/0001). No `vscode` import.
// Never log cookie values, URLs or CDP message bodies; `deps.log` gets short status lines only.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { COOKIE_NAMES, SITE_HOST } from '../constants';
import type { Cookies } from '../site/client';
import { isAllowedUrl } from '../site/urls';
import { CdpPipe } from './cdpPipe';
import { sanitizeCookies } from './store';

export type LoginResult =
	| { kind: 'signedIn'; cookies: Cookies }
	| { kind: 'cancelled' }
	| { kind: 'timeout' }
	| { kind: 'closed' } // the user closed the browser before signing in
	| { kind: 'failed'; reason: string };

export interface LoginDeps {
	browserPath: string;
	/**
	 * Checks candidate cookies against the site (production: `client.getAuthed('/progress', …)` on an
	 * in-memory session). Resolves with the cookies to keep (possibly rotated by the site) or
	 * undefined if they are not a signed-in session. Called at most once per navigation.
	 */
	verify(candidate: Cookies): Promise<Cookies | undefined>;
	timeoutMs: number;
	cancel: AbortSignal;
	/** Injected for tests; production passes node's `spawn`. */
	spawn(command: string, args: readonly string[], options: SpawnOptions): ChildProcess;
	/** Injected for tests; production uses os.tmpdir(). */
	tmpDir: string;
	log?: (line: string) => void;
}

const SIGN_IN_URL = 'https://projecteuler.net/sign_in';
const PROFILE_PREFIX = 'euler-companion-login-';
/** How long to wait for the browser to exit after SIGTERM before SIGKILL, and after SIGKILL. */
const KILL_GRACE_MS = 3000;
/** After Browser.close, how long the browser may take to exit on its own before SIGTERM. */
const CLOSE_GRACE_MS = 2000;
const SIGKILL_WAIT_MS = 2000;
/** Extra attempts at deleting the profile after fs.rm's own retries. */
const REMOVE_ATTEMPTS = 5;
const REMOVE_DELAY_MS = 500;

/** Arguments passed to the browser, profile dir first. */
export function browserArgs(profileDir: string): string[] {
	return [
		`--user-data-dir=${profileDir}`,
		'--remote-debugging-pipe',
		'--no-first-run',
		'--no-default-browser-check',
		'--disable-extensions',
		// Keep the temporary browser from talking to anything but the page the member opens.
		'--disable-background-networking',
		'--disable-component-update',
		'--disable-sync',
		'--no-pings',
		SIGN_IN_URL,
	];
}

/** A leftover profile older than this cannot belong to a sign-in still in progress (5 min limit). */
export const STALE_PROFILE_AGE_MS = 15 * 60 * 1000;

/**
 * Deletes sign-in profiles left behind when VS Code quit or crashed during a sign-in, so their
 * cookies do not stay on disk. Only directories directly in `tmpDir` named with our prefix, owned
 * by this user, not symlinks, and older than STALE_PROFILE_AGE_MS. Never throws.
 */
export async function removeStaleProfiles(tmpDir: string, now: () => number = Date.now): Promise<number> {
	let removed = 0;
	let names: string[];
	try {
		names = await fs.readdir(tmpDir);
	} catch {
		return 0;
	}
	const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
	for (const name of names) {
		if (!name.startsWith(PROFILE_PREFIX)) {
			continue;
		}
		const full = path.join(tmpDir, name);
		try {
			const st = await fs.lstat(full);
			if (!st.isDirectory() || st.isSymbolicLink() || (uid !== undefined && st.uid !== uid)) {
				continue;
			}
			if (now() - st.mtimeMs < STALE_PROFILE_AGE_MS) {
				continue;
			}
			await fs.rm(full, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
			removed++;
		} catch {
			// best effort
		}
	}
	return removed;
}

interface CdpCookie {
	name?: unknown;
	value?: unknown;
	domain?: unknown;
}

/** Only `projecteuler.net` / `.projecteuler.net` cookies with an allowed name; first one of each name wins. */
function pickSiteCookies(result: unknown): Cookies | undefined {
	const list = (result as { cookies?: unknown } | undefined)?.cookies;
	if (!Array.isArray(list)) {
		return undefined;
	}
	const picked: Record<string, unknown> = {};
	for (const c of list as CdpCookie[]) {
		if (c === null || typeof c !== 'object') {
			continue;
		}
		if (c.domain !== SITE_HOST && c.domain !== `.${SITE_HOST}`) {
			continue;
		}
		if (typeof c.name !== 'string' || !(COOKIE_NAMES as readonly string[]).includes(c.name)) {
			continue;
		}
		if (!Object.prototype.hasOwnProperty.call(picked, c.name)) {
			picked[c.name] = c.value;
		}
	}
	return sanitizeCookies(picked);
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

async function exists(p: string): Promise<boolean> {
	try {
		await fs.lstat(p);
		return true;
	} catch {
		return false;
	}
}

function isWritable(s: unknown): s is Writable {
	return typeof s === 'object' && s !== null && typeof (s as Writable).write === 'function';
}

function isReadable(s: unknown): s is Readable {
	return typeof s === 'object' && s !== null && typeof (s as Readable).on === 'function';
}

/** Waits up to `ms` for `child` to emit 'exit'. True if it did (or already had). */
function waitForExit(child: ChildProcess, isExited: () => boolean, ms: number): Promise<boolean> {
	if (isExited()) {
		return Promise.resolve(true);
	}
	return new Promise((resolve) => {
		const onExit = (): void => {
			clearTimeout(timer);
			resolve(true);
		};
		const timer = setTimeout(() => {
			child.off('exit', onExit);
			resolve(isExited());
		}, ms);
		child.once('exit', onExit);
	});
}

export async function signInWithBrowser(deps: LoginDeps): Promise<LoginResult> {
	const log = (line: string): void => {
		try {
			deps.log?.(line);
		} catch {
			// A logging failure must not break sign-in.
		}
	};

	if (deps.cancel.aborted) {
		return { kind: 'cancelled' };
	}

	let dir: string | undefined;
	let child: ChildProcess | undefined;
	let pipe: CdpPipe | undefined;
	let exited = false;
	let spawnFailed = false;
	let closeSent = false;
	const disposers: Array<() => void> = [];

	try {
		await removeStaleProfiles(deps.tmpDir);
		dir = await fs.mkdtemp(path.join(deps.tmpDir, PROFILE_PREFIX));
		await fs.chmod(dir, 0o700);
		if (deps.cancel.aborted) {
			return { kind: 'cancelled' };
		}

		try {
			child = deps.spawn(deps.browserPath, browserArgs(dir), {
				stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
				shell: false,
			});
		} catch (err) {
			spawnFailed = true;
			return { kind: 'failed', reason: `Could not start the browser: ${errorMessage(err)}` };
		}
		const proc = child;

		// Everything below up to the Promise is synchronous, so no exit or event can be missed.
		return await new Promise<LoginResult>((resolve) => {
			let done = false;
			const finish = (r: LoginResult): void => {
				if (!done) {
					done = true;
					resolve(r);
				}
			};

			const onExit = (): void => {
				exited = true;
				finish({ kind: 'closed' });
			};
			const onError = (err: unknown): void => {
				// Node emits 'error' (not a throw) when the executable cannot be started.
				if (proc.pid === undefined) {
					spawnFailed = true;
				}
				finish({ kind: 'failed', reason: `Could not start the browser: ${errorMessage(err)}` });
			};
			proc.on('exit', onExit);
			proc.on('error', onError);
			disposers.push(() => {
				proc.off('exit', onExit);
				proc.off('error', onError);
			});
			if (proc.exitCode !== null || proc.signalCode !== null) {
				exited = true;
				finish({ kind: 'closed' });
				return;
			}

			const onAbort = (): void => finish({ kind: 'cancelled' });
			deps.cancel.addEventListener('abort', onAbort);
			disposers.push(() => deps.cancel.removeEventListener('abort', onAbort));
			if (deps.cancel.aborted) {
				finish({ kind: 'cancelled' });
				return;
			}

			const timer = setTimeout(() => finish({ kind: 'timeout' }), deps.timeoutMs);
			disposers.push(() => clearTimeout(timer));

			const toBrowser = proc.stdio[3];
			const fromBrowser = proc.stdio[4];
			if (!isWritable(toBrowser) || !isReadable(fromBrowser)) {
				finish({ kind: 'failed', reason: 'The browser did not open a debugging pipe.' });
				return;
			}
			const cdp = new CdpPipe(toBrowser, fromBrowser);
			pipe = cdp;
			cdp.onClose(() => finish({ kind: 'closed' }));

			/** Last URL seen per target; a change means a new navigation. */
			const currentUrl = new Map<string, string>();
			/** Targets whose current URL has already been checked. */
			const checked = new Set<string>();
			let checking = false;

			const check = async (): Promise<void> => {
				let result: unknown;
				try {
					result = await cdp.send('Storage.getCookies');
				} catch {
					log('Sign-in: could not read the browser window’s cookies.');
					return;
				}
				const candidate = pickSiteCookies(result);
				if (done || candidate?.['__Host-PHPSESSID'] === undefined) {
					return;
				}
				log('Sign-in: checking the session with projecteuler.net.');
				let verified: Cookies | undefined;
				try {
					verified = sanitizeCookies(await deps.verify(candidate));
				} catch {
					log('Sign-in: the session check failed.');
					return;
				}
				if (done) {
					return;
				}
				if (verified === undefined) {
					log('Sign-in: not signed in yet.');
					return;
				}
				log('Sign-in: signed in.');
				closeSent = true;
				cdp.send('Browser.close').catch(() => undefined);
				finish({ kind: 'signedIn', cookies: verified });
			};

			const unsubscribe = cdp.onEvent((method, params) => {
				if (!done && method === 'Target.targetDestroyed') {
					// On macOS closing the last window leaves the browser running, so neither the pipe nor
					// the process ends: treat "no page left" as the user closing the window.
					const id = (params as { targetId?: unknown } | undefined)?.targetId;
					if (typeof id === 'string' && currentUrl.delete(id) && currentUrl.size === 0) {
						finish({ kind: 'closed' });
					}
					return;
				}
				if (done || (method !== 'Target.targetCreated' && method !== 'Target.targetInfoChanged')) {
					return;
				}
				const info = (params as { targetInfo?: { type?: unknown; url?: unknown; targetId?: unknown } } | undefined)
					?.targetInfo;
				if (!info || info.type !== 'page' || typeof info.url !== 'string' || typeof info.targetId !== 'string') {
					return;
				}
				const { targetId, url } = info;
				if (currentUrl.get(targetId) !== url) {
					currentUrl.set(targetId, url);
					checked.delete(targetId);
				}
				if (!isAllowedUrl(url) || new URL(url).pathname === '/sign_in') {
					return;
				}
				if (checked.has(targetId) || checking) {
					return;
				}
				checked.add(targetId);
				checking = true;
				void check().finally(() => {
					checking = false;
				});
			});
			disposers.push(unsubscribe);

			cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {
				// A closed pipe has already finished as 'closed'; anything else is a refusal.
				finish({ kind: 'failed', reason: 'The browser refused the debugging connection.' });
			});
			log('Sign-in: browser window opened.');
		});
	} catch (err) {
		return { kind: 'failed', reason: `Sign-in could not start: ${errorMessage(err)}` };
	} finally {
		for (const dispose of disposers.splice(0)) {
			try {
				dispose();
			} catch {
				// Keep cleaning up.
			}
		}
		pipe?.dispose();
		if (child !== undefined && !spawnFailed) {
			const proc = child;
			const isExited = (): boolean => exited || proc.exitCode !== null || proc.signalCode !== null;
			if (closeSent) {
				await waitForExit(proc, isExited, CLOSE_GRACE_MS);
			}
			await stopBrowser(proc, isExited);
		}
		if (dir !== undefined) {
			await removeProfile(dir, log);
		}
	}
}

/** SIGTERM, wait up to KILL_GRACE_MS for exit, then SIGKILL. Never throws. */
async function stopBrowser(child: ChildProcess, isExited: () => boolean): Promise<void> {
	if (child.pid === undefined || isExited()) {
		return;
	}
	try {
		child.kill();
	} catch {
		// Already gone.
	}
	if (await waitForExit(child, isExited, KILL_GRACE_MS)) {
		return;
	}
	try {
		child.kill('SIGKILL');
	} catch {
		// Already gone.
	}
	await waitForExit(child, isExited, SIGKILL_WAIT_MS);
}

/** Deletes the temporary profile, retrying while the browser lets go of its files. Never throws. */
async function removeProfile(dir: string, log: (line: string) => void): Promise<void> {
	for (let attempt = 0; attempt < REMOVE_ATTEMPTS; attempt++) {
		try {
			await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
		} catch {
			// Retried below.
		}
		if (!(await exists(dir))) {
			return;
		}
		await delay(REMOVE_DELAY_MS);
	}
	log(`Sign-in: could not delete the temporary browser profile at ${dir}.`);
}
