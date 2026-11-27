import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileCache } from '../../../src/problems/cache';

let root: string;

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-cache-'));
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

async function listAll(dir: string): Promise<string[]> {
	const out: string[] = [];
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...(await listAll(full)));
		} else {
			out.push(path.relative(root, full));
		}
	}
	return out.sort();
}

describe('FileCache construction', () => {
	it('touches nothing on disk', async () => {
		const sub = path.join(root, 'not-yet');
		const cache = new FileCache(sub);
		expect(cache.root).toBe(sub);
		expect(cache.imageDir).toBe(path.join(sub, 'images'));
		await expect(fs.stat(sub)).rejects.toThrow();
	});
});

describe('problem list', () => {
	it('returns undefined when nothing is saved', async () => {
		expect(await new FileCache(root).readList()).toBeUndefined();
	});

	it('round-trips text and savedAt, creating the folder', async () => {
		const cache = new FileCache(path.join(root, 'deep', 'store'));
		await cache.writeList('ID##Title##Published##Solved By\n', 1234);
		expect(await cache.readList()).toEqual({ text: 'ID##Title##Published##Solved By\n', savedAt: 1234 });
	});

	it('returns undefined if either file is missing', async () => {
		const cache = new FileCache(root);
		await cache.writeList('text', 1);
		await fs.rm(path.join(root, 'problems.meta.json'));
		expect(await cache.readList()).toBeUndefined();

		await cache.writeList('text', 1);
		await fs.rm(path.join(root, 'problems.txt'));
		expect(await cache.readList()).toBeUndefined();
	});

	it.each([['not json'], ['null'], ['{}'], ['{"savedAt":"1"}'], ['{"savedAt":null}'], ['[1]']])(
		'returns undefined for corrupt meta %s',
		async (meta) => {
			const cache = new FileCache(root);
			await cache.writeList('text', 1);
			await fs.writeFile(path.join(root, 'problems.meta.json'), meta);
			expect(await cache.readList()).toBeUndefined();
		},
	);

	it('overwrites atomically and leaves no temp files', async () => {
		const cache = new FileCache(root);
		await cache.writeList('first', 1);
		await cache.writeList('second', 2);
		expect(await cache.readList()).toEqual({ text: 'second', savedAt: 2 });
		expect(await listAll(root)).toEqual(['problems.meta.json', 'problems.txt']);
	});
});

describe('problems', () => {
	it('round-trips a fragment under problems/<id>.html', async () => {
		const cache = new FileCache(root);
		expect(await cache.readProblem(15)).toBeUndefined();
		await cache.writeProblem(15, '<p>fragment</p>');
		expect(await cache.readProblem(15)).toBe('<p>fragment</p>');
		expect(await listAll(root)).toEqual([path.join('problems', '15.html')]);
	});

	it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2])('refuses id %s', async (id) => {
		const cache = new FileCache(root);
		expect(await cache.readProblem(id)).toBeUndefined();
		await expect(cache.writeProblem(id, 'x')).rejects.toThrow();
		await expect(fs.readdir(root)).resolves.toEqual([]);
	});

	it('cannot be steered outside its folder by a crafted id', async () => {
		const cache = new FileCache(root);
		await expect(cache.writeProblem('../../evil' as unknown as number, 'x')).rejects.toThrow();
		expect(await cache.readProblem('../problems.txt' as unknown as number)).toBeUndefined();
		await expect(fs.readdir(root)).resolves.toEqual([]);
	});
});

describe('images', () => {
	const url = 'https://projecteuler.net/resources/images/0015.png?1678992052';

	it.each([
		['image/png', 'png'],
		['image/jpeg', 'jpg'],
		['IMAGE/JPEG; charset=binary', 'jpg'],
		['image/gif', 'gif'],
		['image/svg+xml', 'svg'],
		['image/webp', 'webp'],
		['image/x-icon', 'img'],
	])('stores %s as .%s named by sha256 of the URL', async (contentType, ext) => {
		const cache = new FileCache(root);
		const { createHash } = await import('node:crypto');
		const hash = createHash('sha256').update(url).digest('hex');
		const file = await cache.writeImage(url, new Uint8Array([1, 2, 3]), contentType);
		expect(file).toBe(path.join(cache.imageDir, `${hash}.${ext}`));
		expect([...(await fs.readFile(file))]).toEqual([1, 2, 3]);
		expect(await cache.findImage(url)).toBe(file);
		expect(await fs.readdir(cache.imageDir)).toEqual([`${hash}.${ext}`]);
	});

	it('finds nothing for an unknown URL or a missing folder', async () => {
		const cache = new FileCache(root);
		expect(await cache.findImage(url)).toBeUndefined();
		await cache.writeImage(url, new Uint8Array([1]), 'image/png');
		expect(await cache.findImage(url.replace('1678992052', '1'))).toBeUndefined();
	});
});
