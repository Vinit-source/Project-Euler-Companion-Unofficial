// File cache under globalStorageUri (PLAN.md Task 3). No `vscode` import; Node fs only.
//
// Layout under `root`:
//   problems.txt        raw body of /minimal=problems
//   problems.meta.json  { savedAt: number }
//   problems/<id>.html  raw fragment of /minimal=<id>
//   images/<sha256>.<ext>
// Writes are atomic (write to a temp name in the same folder, then rename).
import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const LIST_FILE = 'problems.txt';
const META_FILE = 'problems.meta.json';
const PROBLEM_DIR = 'problems';
const IMAGE_DIR = 'images';

/** Every extension `writeImage` can produce; `findImage` probes exactly these. */
const IMAGE_EXTENSIONS = ['png', 'jpg', 'gif', 'svg', 'webp', 'img'] as const;

function isPositiveId(id: number): boolean {
	return Number.isSafeInteger(id) && id > 0;
}

function isNotFound(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT';
}

function imageExtension(contentType: string): (typeof IMAGE_EXTENSIONS)[number] {
	const media = contentType.split(';')[0].trim().toLowerCase();
	switch (media) {
		case 'image/png':
			return 'png';
		case 'image/jpeg':
			return 'jpg';
		case 'image/gif':
			return 'gif';
		case 'image/svg+xml':
			return 'svg';
		case 'image/webp':
			return 'webp';
		default:
			return 'img';
	}
}

function hashUrl(absoluteUrl: string): string {
	return createHash('sha256').update(absoluteUrl, 'utf8').digest('hex');
}

/** Writes to a temp file in the same folder (creating it if needed), then renames over `file`. */
async function atomicWrite(file: string, data: string | Uint8Array): Promise<void> {
	const dir = path.dirname(file);
	await fs.mkdir(dir, { recursive: true });
	// Starts with '.' and has no `<hash>.<ext>` shape, so it can never be mistaken for a cached entry.
	const tmp = path.join(dir, `.tmp-${process.pid}-${randomBytes(8).toString('hex')}`);
	try {
		await fs.writeFile(tmp, data, { flag: 'wx' });
		await fs.rename(tmp, file);
	} catch (err) {
		await fs.rm(tmp, { force: true }).catch(() => undefined);
		throw err;
	}
}

async function readTextIfPresent(file: string): Promise<string | undefined> {
	try {
		return await fs.readFile(file, 'utf8');
	} catch (err) {
		if (isNotFound(err)) {
			return undefined;
		}
		throw err;
	}
}

export class FileCache {
	constructor(readonly root: string) {}

	/** Folder holding cached images; used as a webview localResourceRoot. */
	get imageDir(): string {
		return path.join(this.root, IMAGE_DIR);
	}

	private get listFile(): string {
		return path.join(this.root, LIST_FILE);
	}

	private get metaFile(): string {
		return path.join(this.root, META_FILE);
	}

	private problemFile(id: number): string {
		return path.join(this.root, PROBLEM_DIR, `${id}.html`);
	}

	async readList(): Promise<{ text: string; savedAt: number } | undefined> {
		let text: string | undefined;
		let metaText: string | undefined;
		try {
			[text, metaText] = await Promise.all([readTextIfPresent(this.listFile), readTextIfPresent(this.metaFile)]);
		} catch {
			return undefined;
		}
		if (text === undefined || metaText === undefined) {
			return undefined;
		}
		let meta: unknown;
		try {
			meta = JSON.parse(metaText);
		} catch {
			return undefined;
		}
		if (typeof meta !== 'object' || meta === null) {
			return undefined;
		}
		const savedAt = (meta as { savedAt?: unknown }).savedAt;
		if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
			return undefined;
		}
		return { text, savedAt };
	}

	async writeList(text: string, savedAt: number): Promise<void> {
		if (!Number.isFinite(savedAt)) {
			throw new Error('savedAt must be a finite number');
		}
		// Text first: a crash between the two leaves an older savedAt, which only means an earlier refresh.
		await atomicWrite(this.listFile, text);
		await atomicWrite(this.metaFile, JSON.stringify({ savedAt }));
	}

	async readProblem(id: number): Promise<string | undefined> {
		if (!isPositiveId(id)) {
			return undefined;
		}
		return readTextIfPresent(this.problemFile(id));
	}

	async writeProblem(id: number, html: string): Promise<void> {
		if (!isPositiveId(id)) {
			throw new Error('Problem id must be a positive integer');
		}
		await atomicWrite(this.problemFile(id), html);
	}

	/** Path of the cached image for this absolute URL, if present. */
	async findImage(absoluteUrl: string): Promise<string | undefined> {
		const base = path.join(this.imageDir, hashUrl(absoluteUrl));
		for (const ext of IMAGE_EXTENSIONS) {
			const file = `${base}.${ext}`;
			try {
				const st = await fs.stat(file);
				if (st.isFile()) {
					return file;
				}
			} catch {
				// not this one
			}
		}
		return undefined;
	}

	/** Stores an image named by sha256(absoluteUrl) + an extension chosen from the content type; returns its path. */
	async writeImage(absoluteUrl: string, bytes: Uint8Array, contentType: string): Promise<string> {
		const file = path.join(this.imageDir, `${hashUrl(absoluteUrl)}.${imageExtension(contentType)}`);
		await atomicWrite(file, bytes);
		return file;
	}
}
