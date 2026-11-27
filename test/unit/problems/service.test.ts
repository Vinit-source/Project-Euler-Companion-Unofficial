import { readFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_DOWNLOAD_BYTES, PROBLEM_LIST_TTL_MS } from '../../../src/constants';
import { FileCache } from '../../../src/problems/cache';
import { ProblemService } from '../../../src/problems/service';
import type { PublicClient } from '../../../src/problems/service';
import type { PeResponse } from '../../../src/site/client';
import { NetworkError, NotFoundError, PageChangedError } from '../../../src/site/errors';

// No network: every response comes from a saved fixture through this fake client.

const FIXTURES = path.join(__dirname, '..', '..', 'fixtures');
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name), 'utf8');
const LIST = fixture('minimal-problems.txt');
const P15 = fixture('minimal-15.txt');
const HOUR = 60 * 60 * 1000;

type BytesReply = { bytes: Uint8Array; contentType: string };

class FakeClient implements PublicClient {
	publicCalls: string[] = [];
	bytesCalls: { path: string; maxBytes: number }[] = [];
	publicReply: (path: string) => Promise<string> = (p) => {
		if (p === '/minimal=problems') {
			return Promise.resolve(LIST);
		}
		if (p === '/minimal=15') {
			return Promise.resolve(P15);
		}
		return Promise.reject(new NetworkError());
	};
	bytesReply: (path: string) => Promise<BytesReply> = () =>
		Promise.resolve({ bytes: new Uint8Array([137, 80, 78, 71]), contentType: 'image/png' });

	get calls(): number {
		return this.publicCalls.length + this.bytesCalls.length;
	}

	async getPublic(p: string): Promise<PeResponse> {
		this.publicCalls.push(p);
		const body = await this.publicReply(p);
		return { status: 200, url: `https://projecteuler.net${p}`, body, contentType: 'text/plain;charset=UTF-8' };
	}

	async getBytes(p: string, maxBytes: number): Promise<BytesReply> {
		this.bytesCalls.push({ path: p, maxBytes });
		return this.bytesReply(p);
	}
}

/** Rejects every request, as if the network were unavailable; still counts calls. */
function offlineClient(): FakeClient {
	const c = new FakeClient();
	c.publicReply = () => Promise.reject(new NetworkError());
	c.bytesReply = () => Promise.reject(new NetworkError());
	return c;
}

class FakeClock {
	t = Date.UTC(2026, 10, 27, 12, 0, 0);
	now = (): number => this.t;
	advance(ms: number): void {
		this.t += ms;
	}
}

let root: string;
let destRoot: string;
let clock: FakeClock;
let logLines: string[];
const log = (line: string) => logLines.push(line);

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-svc-'));
	destRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-dest-'));
	clock = new FakeClock();
	logLines = [];
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(destRoot, { recursive: true, force: true });
});

function service(client: PublicClient, dir = root): ProblemService {
	return new ProblemService(client, new FileCache(dir), clock.now, log);
}

describe('problem list', () => {
	it('constructing the service makes no request and reads nothing', async () => {
		const client = new FakeClient();
		const svc = service(client);
		expect(client.calls).toBe(0);
		expect(svc.cachedList()).toBeUndefined();
		expect(svc.summary(1)).toBeUndefined();
		expect(await fs.readdir(root)).toEqual([]);
	});

	it('loads the first time getList is called and saves it', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const list = await svc.getList();
		expect(client.publicCalls).toEqual(['/minimal=problems']);
		expect(list.length).toBeGreaterThan(1000);
		expect(list[0]).toMatchObject({ id: 1, title: 'Multiples of 3 or 5' });
		expect(svc.cachedList()).toBe(list);
		expect(svc.summary(15)?.title).toBe('Lattice Paths');
		expect(await new FileCache(root).readList()).toEqual({ text: LIST, savedAt: clock.t });
	});

	it('is fetched once and reused within 24 hours, also by a new service on the same cache', async () => {
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		clock.advance(23 * HOUR);
		await svc.getList();
		await svc.getList();
		expect(client.calls).toBe(1);

		const client2 = new FakeClient();
		const svc2 = service(client2);
		const list = await svc2.getList();
		expect(client2.calls).toBe(0);
		expect(list.length).toBe(svc.cachedList()?.length);
	});

	it('with a 25-hour-old saved copy, getList fetches once', async () => {
		await new FileCache(root).writeList(LIST, clock.t - 25 * HOUR);
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		await svc.getList();
		expect(client.publicCalls).toEqual(['/minimal=problems']);
		expect((await new FileCache(root).readList())?.savedAt).toBe(clock.t);
	});

	it('refreshes after PROBLEM_LIST_TTL_MS in the same session', async () => {
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		clock.advance(PROBLEM_LIST_TTL_MS);
		await svc.getList();
		expect(client.calls).toBe(2);
	});

	it('force always fetches', async () => {
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		await svc.getList({ force: true });
		await svc.getList({ force: true });
		expect(client.calls).toBe(3);
	});

	it('force fetches even when a saved copy is fresh on disk', async () => {
		await new FileCache(root).writeList(LIST, clock.t);
		const client = new FakeClient();
		await service(client).getList({ force: true });
		expect(client.calls).toBe(1);
	});

	it('concurrent calls share one request', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const [a, b, c] = await Promise.all([svc.getList(), svc.getList(), svc.getList({ force: true })]);
		expect(client.calls).toBe(1);
		expect(a).toBe(b);
		expect(b).toBe(c);
	});

	it('a failed refresh keeps showing the saved copy, in memory and on disk', async () => {
		const savedAt = clock.t - 25 * HOUR;
		await new FileCache(root).writeList(LIST, savedAt);
		const client = offlineClient();
		const svc = service(client);
		const list = await svc.getList();
		expect(client.calls).toBe(1);
		expect(list.length).toBeGreaterThan(1000);
		expect(svc.cachedList()).toBe(list);
		expect(await svc.getList({ force: true })).toBe(list);
		expect(await new FileCache(root).readList()).toEqual({ text: LIST, savedAt });
	});

	it('a failed first load rethrows when nothing is saved', async () => {
		const svc = service(offlineClient());
		await expect(svc.getList()).rejects.toThrow(NetworkError);
		expect(svc.cachedList()).toBeUndefined();
	});

	it('a bad header body does not replace the saved copy', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const good = await svc.getList();
		const savedBefore = await new FileCache(root).readList();

		client.publicReply = () => Promise.resolve('<!DOCTYPE html><html>maintenance</html>');
		clock.advance(25 * HOUR);
		expect(await svc.getList()).toBe(good);
		expect(await svc.getList({ force: true })).toBe(good);
		expect(client.calls).toBe(3);
		expect(svc.cachedList()).toBe(good);
		expect(await new FileCache(root).readList()).toEqual(savedBefore);
	});

	it('a bad body with nothing saved rejects and saves nothing', async () => {
		const client = new FakeClient();
		client.publicReply = () => Promise.resolve('Something else\n');
		await expect(service(client).getList()).rejects.toThrow(PageChangedError);
		expect(await new FileCache(root).readList()).toBeUndefined();
	});

	it('a corrupt saved copy counts as no saved copy', async () => {
		await new FileCache(root).writeList('garbage', clock.t);
		const client = new FakeClient();
		const list = await service(client).getList();
		expect(client.calls).toBe(1);
		expect(list.length).toBeGreaterThan(1000);
	});

	it('onDidChangeList fires when the list is loaded or refreshed, not on a failed refresh', async () => {
		const client = new FakeClient();
		const svc = service(client);
		let fired = 0;
		const sub = svc.onDidChangeList(() => fired++);
		await svc.getList();
		expect(fired).toBe(1);
		await svc.getList();
		expect(fired).toBe(1);
		await svc.getList({ force: true });
		expect(fired).toBe(2);
		client.publicReply = () => Promise.reject(new NetworkError());
		await svc.getList({ force: true });
		expect(fired).toBe(2);
		sub.dispose();
		client.publicReply = () => Promise.resolve(LIST);
		await svc.getList({ force: true });
		expect(fired).toBe(2);
	});

	it('fires once when loading a fresh saved copy from disk', async () => {
		await new FileCache(root).writeList(LIST, clock.t);
		const svc = service(new FakeClient());
		let fired = 0;
		svc.onDidChangeList(() => fired++);
		await svc.getList();
		await svc.getList();
		expect(fired).toBe(1);
	});
});

describe('problem HTML', () => {
	it('is fetched once and then read from disk with the network unavailable', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const first = await svc.getProblemHtml(15);
		expect(first).toContain('resources/images/0015.png');
		expect(client.publicCalls).toEqual(['/minimal=problems', '/minimal=15']);
		expect(await svc.getProblemHtml(15)).toBe(first);
		expect(client.calls).toBe(2);

		// A new window a day later, offline: the saved list is stale and its refresh fails, the problem still opens.
		clock.advance(25 * HOUR);
		const offline = offlineClient();
		const svc2 = service(offline);
		expect(await svc2.getProblemHtml(15)).toBe(first);
		expect(offline.publicCalls).toEqual(['/minimal=problems']);
		expect(offline.publicCalls).not.toContain('/minimal=15');
	});

	it('reads a cached problem from disk without any request when the list is fresh', async () => {
		const client = new FakeClient();
		await service(client).getProblemHtml(15);
		const offline = offlineClient();
		expect(await service(offline).getProblemHtml(15)).toContain('0015.png');
		expect(offline.calls).toBe(0);
	});

	it.each([0, -3, 1.5, NaN, 99999])('rejects problem %s without a request', async (id) => {
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		const before = client.calls;
		await expect(svc.getProblemHtml(id)).rejects.toThrow(NotFoundError);
		expect(client.calls).toBe(before);
	});

	it('rejects an invalid id before loading the list at all', async () => {
		const client = new FakeClient();
		await expect(service(client).getProblemHtml(-1)).rejects.toThrow(NotFoundError);
		expect(client.calls).toBe(0);
	});

	it('does not cache a "cannot be found" body', async () => {
		const client = new FakeClient();
		client.publicReply = (p) =>
			Promise.resolve(p === '/minimal=problems' ? LIST : fixture('minimal-1021.txt'));
		const svc = service(client);
		await expect(svc.getProblemHtml(15)).rejects.toThrow(NotFoundError);
		expect(await new FileCache(root).readProblem(15)).toBeUndefined();
	});

	it('concurrent requests for one problem share one request', async () => {
		const client = new FakeClient();
		const svc = service(client);
		await svc.getList();
		const [a, b] = await Promise.all([svc.getProblemHtml(15), svc.getProblemHtml(15)]);
		expect(a).toBe(b);
		expect(client.publicCalls.filter((p) => p === '/minimal=15')).toHaveLength(1);
	});
});

describe('images', () => {
	const IMG = 'https://projecteuler.net/resources/images/0015.png?1678992052';

	async function imageFiles(): Promise<string[]> {
		return fs.readdir(new FileCache(root).imageDir).catch(() => []);
	}

	it('downloads once with the path and query, then serves from the cache', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const file = await svc.getImage(IMG);
		expect(file).toBeDefined();
		expect(path.dirname(file!)).toBe(new FileCache(root).imageDir);
		expect(file!.endsWith('.png')).toBe(true);
		expect(client.bytesCalls).toEqual([
			{ path: '/resources/images/0015.png?1678992052', maxBytes: MAX_DOWNLOAD_BYTES },
		]);
		expect(await svc.getImage(IMG)).toBe(file);
		expect(await service(offlineClient()).getImage(IMG)).toBe(file);
		expect(client.calls).toBe(1);
	});

	it('an image over 5 MB is not stored', async () => {
		const client = new FakeClient();
		client.bytesReply = () =>
			Promise.resolve({ bytes: new Uint8Array(MAX_DOWNLOAD_BYTES + 1), contentType: 'image/png' });
		expect(await service(client).getImage(IMG)).toBeUndefined();
		expect(await imageFiles()).toEqual([]);
		expect(await new FileCache(root).findImage(IMG)).toBeUndefined();
	});

	it('a download the client rejects as too large is not stored', async () => {
		const client = new FakeClient();
		client.bytesReply = () => Promise.reject(new NetworkError('Download is too large'));
		expect(await service(client).getImage(IMG)).toBeUndefined();
		expect(await imageFiles()).toEqual([]);
	});

	it.each(['text/html; charset=UTF-8', '', 'application/octet-stream'])(
		'content type "%s" is not stored',
		async (contentType) => {
			const client = new FakeClient();
			client.bytesReply = () => Promise.resolve({ bytes: new Uint8Array([60, 104]), contentType });
			expect(await service(client).getImage(IMG)).toBeUndefined();
			expect(await imageFiles()).toEqual([]);
		},
	);

	it.each([
		'http://projecteuler.net/resources/images/0015.png',
		'https://example.com/resources/images/0015.png',
		'https://projecteuler.net.evil.example/x.png',
		'https://projecteuler.net:8443/resources/images/0015.png',
		'https://user:pw@projecteuler.net/resources/images/0015.png',
		'data:image/png;base64,AAAA',
		'resources/images/0015.png',
		'not a url',
	])('a disallowed URL makes no request: %s', async (url) => {
		const client = new FakeClient();
		expect(await service(client).getImage(url)).toBeUndefined();
		expect(client.calls).toBe(0);
	});

	it('concurrent requests for the same URL share one download', async () => {
		const client = new FakeClient();
		const svc = service(client);
		const [a, b] = await Promise.all([svc.getImage(IMG), svc.getImage(IMG)]);
		expect(a).toBeDefined();
		expect(a).toBe(b);
		expect(client.bytesCalls).toHaveLength(1);
	});

	it('logs a failure without the query string', async () => {
		const client = new FakeClient();
		client.bytesReply = () => Promise.reject(new NetworkError());
		await service(client).getImage(IMG);
		expect(logLines.length).toBeGreaterThan(0);
		expect(logLines.join('\n')).not.toContain('1678992052');
	});
});

describe('data files', () => {
	const DATA = 'https://projecteuler.net/resources/documents/0022_names.txt';

	it('land in destDir under their basename and are not re-downloaded', async () => {
		const client = new FakeClient();
		client.bytesReply = () =>
			Promise.resolve({ bytes: new TextEncoder().encode('"MARY","PATRICIA"'), contentType: 'text/plain' });
		const svc = service(client);
		const dest = path.join(destRoot, 'data');
		const file = await svc.downloadDataFile(DATA, dest);
		expect(file).toBe(path.join(dest, '0022_names.txt'));
		expect(await fs.readFile(file!, 'utf8')).toBe('"MARY","PATRICIA"');
		expect(client.bytesCalls).toEqual([
			{ path: '/resources/documents/0022_names.txt', maxBytes: MAX_DOWNLOAD_BYTES },
		]);
		expect(await fs.readdir(dest)).toEqual(['0022_names.txt']);

		expect(await svc.downloadDataFile(DATA, dest)).toBe(file);
		expect(await service(offlineClient()).downloadDataFile(DATA, dest)).toBe(file);
		expect(client.calls).toBe(1);
	});

	it('refuses an HTML error page served with status 200 and writes nothing', async () => {
		const client = new FakeClient();
		client.bytesReply = () =>
			Promise.resolve({ bytes: new TextEncoder().encode('<!DOCTYPE html><p>nope</p>'), contentType: 'text/html; charset=UTF-8' });
		const dest = path.join(destRoot, 'data-html');
		await expect(service(client).downloadDataFile(DATA, dest)).rejects.toThrow(/not found/);
		await expect(fs.readdir(dest)).rejects.toThrow(/ENOENT/);
	});

	it('never overwrites a file the owner already has', async () => {
		await fs.writeFile(path.join(destRoot, '0022_names.txt'), 'mine');
		const client = new FakeClient();
		expect(await service(client).downloadDataFile(DATA, destRoot)).toBe(path.join(destRoot, '0022_names.txt'));
		expect(client.calls).toBe(0);
		expect(await fs.readFile(path.join(destRoot, '0022_names.txt'), 'utf8')).toBe('mine');
	});

	it.each([
		'https://projecteuler.net/resources/images/0015.png',
		'https://projecteuler.net/minimal=22',
		'https://example.com/resources/documents/0022_names.txt',
		'http://projecteuler.net/resources/documents/0022_names.txt',
		'https://projecteuler.net/resources/documents/',
		'https://projecteuler.net/resources/documents/..%2F..%2Fevil.txt',
		'https://projecteuler.net/resources/documents/.hidden',
	])('refuses %s without a request or a write', async (url) => {
		const client = new FakeClient();
		expect(await service(client).downloadDataFile(url, destRoot)).toBeUndefined();
		expect(client.calls).toBe(0);
		expect(await fs.readdir(destRoot)).toEqual([]);
	});

	it('lets a network failure reject and writes nothing', async () => {
		await expect(service(offlineClient()).downloadDataFile(DATA, destRoot)).rejects.toThrow(NetworkError);
		expect(await fs.readdir(destRoot)).toEqual([]);
	});
});
