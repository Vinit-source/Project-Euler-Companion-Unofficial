// SessionStore: the two cookies in SecretStorage + a cross-window lock (PLAN.md 5.6). No `vscode`
// import: SecretStorage is passed in through the `SecretsLike` shape.
// Never log or write to disk a cookie value: they go only to SecretStorage.
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import {
	COOKIE_NAMES,
	SECRET_KEY,
	SESSION_LOCK_FILE,
	SESSION_LOCK_RETRY_MS,
	SESSION_LOCK_STALE_MS,
	SESSION_LOCK_WAIT_MS,
} from '../constants';
import type { Cookies, SessionAccess } from '../site/client';

/** The subset of `vscode.SecretStorage` used here. */
export interface SecretsLike {
	get(key: string): Thenable<string | undefined>;
	store(key: string, value: string): Thenable<void>;
	delete(key: string): Thenable<void>;
}

/** Longest cookie value accepted. The site's are 32 and 55 characters. */
export const MAX_COOKIE_VALUE_LENGTH = 4096;

/**
 * RFC 6265 cookie-octet: no control characters, whitespace, `"`, `,`, `;` or `\`. The same rule
 * PeClient uses before putting a value in a header.
 */
const COOKIE_VALUE_RE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/;

export const LOCK_HELD_MESSAGE =
	'Another VS Code window is using the Project Euler session. Try again in a moment.';

/** How often a held lock's mtime is refreshed, so a slow request is not judged stale by another window. */
const LOCK_HEARTBEAT_MS = Math.floor(SESSION_LOCK_STALE_MS / 3);

function isCookieValue(v: unknown): v is string {
	return typeof v === 'string' && v.length > 0 && v.length <= MAX_COOKIE_VALUE_LENGTH && COOKIE_VALUE_RE.test(v);
}

/**
 * Keeps only `__Host-PHPSESSID` and `keep_alive`, as own properties with cookie-legal values.
 * Returns undefined if nothing is left.
 */
export function sanitizeCookies(input: unknown): Cookies | undefined {
	if (input === null || typeof input !== 'object' || Array.isArray(input)) {
		return undefined;
	}
	const out: Cookies = {};
	let any = false;
	for (const name of COOKIE_NAMES) {
		if (!Object.prototype.hasOwnProperty.call(input, name)) {
			continue;
		}
		const value = (input as Record<string, unknown>)[name];
		if (isCookieValue(value)) {
			out[name] = value;
			any = true;
		}
	}
	return any ? out : undefined;
}

function errorCode(err: unknown): string | undefined {
	return typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'string'
		? (err as { code: string }).code
		: undefined;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class SessionStore implements SessionAccess {
	private readonly lockFile: string;
	private readonly now: () => number;
	private readonly sleep: (ms: number) => Promise<void>;
	/** Serialises callers within this window, so only one of them at a time touches the lock file. */
	private queue: Promise<void> = Promise.resolve();

	/** `lockDir` is `context.globalStorageUri.fsPath`. */
	constructor(
		private readonly secrets: SecretsLike,
		private readonly lockDir: string,
		now?: () => number,
		sleep?: (ms: number) => Promise<void>,
	) {
		this.lockFile = path.join(lockDir, SESSION_LOCK_FILE);
		this.now = now ?? Date.now;
		this.sleep = sleep ?? defaultSleep;
	}

	/** Stored cookies (only the two allowed names, non-empty values), or undefined. */
	async read(): Promise<Cookies | undefined> {
		const raw = await this.secrets.get(SECRET_KEY);
		if (raw === undefined) {
			return undefined;
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return undefined;
		}
		return sanitizeCookies(parsed);
	}

	/** Stores only the allowed names; `undefined` or no cookies deletes the secret. */
	async write(c: Cookies | undefined): Promise<void> {
		const clean = sanitizeCookies(c);
		if (clean === undefined) {
			await this.secrets.delete(SECRET_KEY);
			return;
		}
		await this.secrets.store(SECRET_KEY, JSON.stringify(clean));
	}

	async hasSession(): Promise<boolean> {
		return (await this.read()) !== undefined;
	}

	/**
	 * Runs `fn` holding `session.lock` (created with `wx`); waits up to 10 s; a lock older than 30 s is stale; always released.
	 *
	 * Calls from this window queue behind each other. Do not call `withLock` from inside `fn`:
	 * the inner call waits for the outer one to finish, which never happens.
	 */
	withLock<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.queue.then(() => this.withFileLock(fn));
		this.queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	async clear(): Promise<void> {
		await this.secrets.delete(SECRET_KEY);
	}

	private async withFileLock<T>(fn: () => Promise<T>): Promise<T> {
		const token = await this.acquire();
		const heartbeat = setInterval(() => {
			void this.touch(token);
		}, LOCK_HEARTBEAT_MS);
		heartbeat.unref?.();
		try {
			return await fn();
		} finally {
			clearInterval(heartbeat);
			await this.release(token);
		}
	}

	/** Creates the lock file holding a fresh token; returns the token. */
	private async acquire(): Promise<string> {
		await fs.mkdir(this.lockDir, { recursive: true });
		const token = `${process.pid}-${randomBytes(16).toString('hex')}`;
		const deadline = this.now() + SESSION_LOCK_WAIT_MS;
		for (;;) {
			let handle: fs.FileHandle | undefined;
			try {
				handle = await fs.open(this.lockFile, 'wx', 0o600);
			} catch (err) {
				if (errorCode(err) !== 'EEXIST') {
					throw err;
				}
			}
			if (handle !== undefined) {
				try {
					await handle.writeFile(token, 'utf8');
				} catch (err) {
					await handle.close().catch(() => undefined);
					await fs.rm(this.lockFile, { force: true }).catch(() => undefined);
					throw err;
				}
				await handle.close();
				return token;
			}

			if (await this.removeIfStale()) {
				continue;
			}
			if (this.now() >= deadline) {
				throw new Error(LOCK_HELD_MESSAGE);
			}
			await this.sleep(SESSION_LOCK_RETRY_MS);
		}
	}

	/** Removes the lock file if its mtime is older than SESSION_LOCK_STALE_MS. True if it is gone. */
	private async removeIfStale(): Promise<boolean> {
		let mtimeMs: number;
		try {
			mtimeMs = (await fs.stat(this.lockFile)).mtimeMs;
		} catch (err) {
			if (errorCode(err) === 'ENOENT') {
				return true; // released between our open and stat: try again at once
			}
			throw err;
		}
		if (this.now() - mtimeMs <= SESSION_LOCK_STALE_MS) {
			return false;
		}
		// Re-check just before removing, to narrow the window in which another window replaces it.
		try {
			if ((await fs.stat(this.lockFile)).mtimeMs !== mtimeMs) {
				return false;
			}
		} catch (err) {
			if (errorCode(err) === 'ENOENT') {
				return true;
			}
			throw err;
		}
		await fs.rm(this.lockFile, { force: true });
		return true;
	}

	private async holds(token: string): Promise<boolean> {
		try {
			return (await fs.readFile(this.lockFile, 'utf8')) === token;
		} catch {
			return false;
		}
	}

	private async touch(token: string): Promise<void> {
		try {
			if (await this.holds(token)) {
				const t = new Date();
				await fs.utimes(this.lockFile, t, t);
			}
		} catch {
			// Best effort only.
		}
	}

	/** Deletes the lock file only if it still holds our token. Never throws. */
	private async release(token: string): Promise<void> {
		try {
			if (await this.holds(token)) {
				await fs.rm(this.lockFile, { force: true });
			}
		} catch {
			// Never mask fn's own result or error.
		}
	}
}
