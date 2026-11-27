import { existsSync, promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECRET_KEY, SESSION_LOCK_FILE, SESSION_LOCK_RETRY_MS, SESSION_LOCK_WAIT_MS } from '../../../src/constants';
import { LOCK_HELD_MESSAGE, SessionStore, type SecretsLike } from '../../../src/session/store';

const SESSION = 'PLACEHOLDER_SESSION_VALUE';
const KEEP = 'PLACEHOLDER_KEEP_ALIVE_VALUE';

class FakeSecrets implements SecretsLike {
	readonly map = new Map<string, string>();
	readonly deleted: string[] = [];
	async get(key: string): Promise<string | undefined> {
		return this.map.get(key);
	}
	async store(key: string, value: string): Promise<void> {
		this.map.set(key, value);
	}
	async delete(key: string): Promise<void> {
		this.deleted.push(key);
		this.map.delete(key);
	}
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('SessionStore cookies', () => {
	let secrets: FakeSecrets;
	let store: SessionStore;

	beforeEach(() => {
		secrets = new FakeSecrets();
		store = new SessionStore(secrets, path.join(os.tmpdir(), 'unused-lock-dir'));
	});

	it('stores only the two allowed names with valid values', async () => {
		await store.write({
			'__Host-PHPSESSID': SESSION,
			keep_alive: KEEP,
			password: 'PLACEHOLDER_NOT_STORED',
			PHPSESSID: 'PLACEHOLDER_OTHER',
		} as never);
		expect(JSON.parse(secrets.map.get(SECRET_KEY)!)).toEqual({ '__Host-PHPSESSID': SESSION, keep_alive: KEEP });
		expect(await store.read()).toEqual({ '__Host-PHPSESSID': SESSION, keep_alive: KEEP });
	});

	it.each([
		['empty', ''],
		['a semicolon', 'PLACEHOLDER;x=1'],
		['a comma', 'PLACEHOLDER,x'],
		['a space', 'PLACEHOLDER VALUE'],
		['a newline', 'PLACEHOLDER\nVALUE'],
		['a control character', 'PLACEHOLDER\x01'],
		['too many characters', 'P'.repeat(4097)],
	])('drops a value with %s', async (_label, bad) => {
		await store.write({ '__Host-PHPSESSID': SESSION, keep_alive: bad });
		expect(JSON.parse(secrets.map.get(SECRET_KEY)!)).toEqual({ '__Host-PHPSESSID': SESSION });
	});

	it('keeps a value of exactly 4096 characters', async () => {
		const long = 'P'.repeat(4096);
		await store.write({ keep_alive: long });
		expect(await store.read()).toEqual({ keep_alive: long });
	});

	it('drops non-string values', async () => {
		await store.write({ '__Host-PHPSESSID': 42, keep_alive: KEEP } as never);
		expect(JSON.parse(secrets.map.get(SECRET_KEY)!)).toEqual({ keep_alive: KEEP });
	});

	it('write(undefined) deletes the secret', async () => {
		await store.write({ '__Host-PHPSESSID': SESSION });
		await store.write(undefined);
		expect(secrets.map.has(SECRET_KEY)).toBe(false);
		expect(secrets.deleted).toEqual([SECRET_KEY]);
		expect(await store.hasSession()).toBe(false);
	});

	it('writing no valid cookies deletes the secret', async () => {
		await store.write({ '__Host-PHPSESSID': SESSION });
		await store.write({ '__Host-PHPSESSID': 'bad value', other: SESSION } as never);
		expect(secrets.map.has(SECRET_KEY)).toBe(false);
		await store.write({});
		expect(secrets.map.has(SECRET_KEY)).toBe(false);
	});

	it('reads corrupt JSON as undefined', async () => {
		secrets.map.set(SECRET_KEY, '{not json');
		expect(await store.read()).toBeUndefined();
		secrets.map.set(SECRET_KEY, '"a string"');
		expect(await store.read()).toBeUndefined();
		secrets.map.set(SECRET_KEY, '[1,2]');
		expect(await store.read()).toBeUndefined();
	});

	it('filters unexpected names (and a nested __proto__ key) out of what it reads', async () => {
		secrets.map.set(
			SECRET_KEY,
			`{"keep_alive":"${KEEP}","other":"PLACEHOLDER_OTHER","__proto__":{"__Host-PHPSESSID":"${SESSION}"}}`,
		);
		expect(await store.read()).toEqual({ keep_alive: KEEP });
	});

	it('hasSession and clear', async () => {
		expect(await store.hasSession()).toBe(false);
		await store.write({ '__Host-PHPSESSID': SESSION });
		expect(await store.hasSession()).toBe(true);
		await store.clear();
		expect(await store.hasSession()).toBe(false);
		expect(secrets.map.has(SECRET_KEY)).toBe(false);
	});
});

describe('SessionStore.withLock', () => {
	let root: string;
	let lockDir: string;
	let lockFile: string;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-store-test-'));
		lockDir = path.join(root, 'global', 'storage');
		lockFile = path.join(lockDir, SESSION_LOCK_FILE);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it('creates the lock directory and removes the lock afterwards', async () => {
		const store = new SessionStore(new FakeSecrets(), lockDir);
		const result = await store.withLock(async () => {
			expect(existsSync(lockFile)).toBe(true);
			return 'value';
		});
		expect(result).toBe('value');
		expect(existsSync(lockFile)).toBe(false);
	});

	it('blocks a second holder until the first releases', async () => {
		const windowA = new SessionStore(new FakeSecrets(), lockDir);
		const windowB = new SessionStore(new FakeSecrets(), lockDir);
		const events: string[] = [];
		const aEntered = deferred();
		const aRelease = deferred();

		const a = windowA.withLock(async () => {
			events.push('A start');
			aEntered.resolve();
			await aRelease.promise;
			events.push('A end');
		});
		await aEntered.promise;
		const b = windowB.withLock(async () => {
			events.push('B start');
		});
		await wait(SESSION_LOCK_RETRY_MS * 4);
		expect(events).toEqual(['A start']);

		aRelease.resolve();
		await Promise.all([a, b]);
		expect(events).toEqual(['A start', 'A end', 'B start']);
		expect(existsSync(lockFile)).toBe(false);
	});

	it('queues callers in the same window without polling the file', async () => {
		const sleep = vi.fn(async () => undefined);
		const store = new SessionStore(new FakeSecrets(), lockDir, Date.now, sleep);
		const events: string[] = [];
		const first = store.withLock(async () => {
			events.push('1 start');
			await wait(30);
			events.push('1 end');
		});
		const second = store.withLock(async () => {
			events.push('2 start');
		});
		await Promise.all([first, second]);
		expect(events).toEqual(['1 start', '1 end', '2 start']);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('recovers from a stale lock', async () => {
		await fs.mkdir(lockDir, { recursive: true });
		await fs.writeFile(lockFile, 'someone-else');
		const past = new Date(Date.now() - 31_000);
		await fs.utimes(lockFile, past, past);

		const store = new SessionStore(new FakeSecrets(), lockDir);
		let ran = false;
		await store.withLock(async () => {
			ran = true;
			expect(await fs.readFile(lockFile, 'utf8')).not.toBe('someone-else');
		});
		expect(ran).toBe(true);
		expect(existsSync(lockFile)).toBe(false);
	});

	it('is released when the callback throws, and the queue keeps working', async () => {
		const store = new SessionStore(new FakeSecrets(), lockDir);
		await expect(
			store.withLock(async () => {
				throw new Error('boom');
			}),
		).rejects.toThrow('boom');
		expect(existsSync(lockFile)).toBe(false);
		expect(await store.withLock(async () => 7)).toBe(7);
	});

	it('times out after 10 s on a fresh lock held by another window and leaves it alone', async () => {
		await fs.mkdir(lockDir, { recursive: true });
		await fs.writeFile(lockFile, 'other-window-token');

		let t = Date.now();
		const start = t;
		let slept = 0;
		const sleep = vi.fn(async (ms: number) => {
			slept += ms;
			t += ms;
		});
		const store = new SessionStore(new FakeSecrets(), lockDir, () => t, sleep);
		const fn = vi.fn(async () => undefined);

		await expect(store.withLock(fn)).rejects.toThrow(/another VS Code window/i);
		await expect(store.withLock(fn)).rejects.toThrow(LOCK_HELD_MESSAGE);
		expect(fn).not.toHaveBeenCalled();
		expect(slept).toBeGreaterThanOrEqual(SESSION_LOCK_WAIT_MS);
		expect(t - start).toBeGreaterThanOrEqual(SESSION_LOCK_WAIT_MS);
		expect(sleep).toHaveBeenCalledWith(SESSION_LOCK_RETRY_MS);
		expect(await fs.readFile(lockFile, 'utf8')).toBe('other-window-token');
	});

	it('does not delete a lock that another window took over meanwhile', async () => {
		const store = new SessionStore(new FakeSecrets(), lockDir);
		await store.withLock(async () => {
			await fs.writeFile(lockFile, 'taken-over');
		});
		expect(await fs.readFile(lockFile, 'utf8')).toBe('taken-over');
	});
});
