// Problem list, problem HTML, images and data files (PLAN.md Task 3, 6.4 "Problem text"). No `vscode`.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { MAX_DOWNLOAD_BYTES, PROBLEM_LIST_TTL_MS } from '../constants';
import type { Logger } from '../log';
import { redact } from '../log';
import { NetworkError, NotFoundError } from '../site/errors';
import { parseMinimalProblem, parseProblemList } from '../site/parse';
import type { ProblemSummary } from '../site/parse';
import type { PeClient } from '../site/client';
import { isAllowedUrl, paths } from '../site/urls';
import { dataFileName } from '../solutions/files';
import type { DisposableLike } from '../util';
import { Emitter } from '../util';
import type { FileCache } from './cache';

export type PublicClient = Pick<PeClient, 'getPublic' | 'getBytes'>;

const DATA_PATH_PREFIX = '/resources/documents/';

function errorName(err: unknown): string {
	return err instanceof Error ? err.name : 'Error';
}

function errorCode(err: unknown): string | undefined {
	return typeof err === 'object' && err !== null ? (err as NodeJS.ErrnoException).code : undefined;
}

/** Pathname only (never the query string), for log lines. */
function logPath(u: URL): string {
	return redact(u.pathname);
}

export class ProblemService {
	private readonly client: PublicClient;
	private readonly cache: FileCache;
	private readonly now: () => number;
	private readonly log: Logger | undefined;
	private readonly changed = new Emitter<void>();

	private list: readonly ProblemSummary[] | undefined;
	private byId = new Map<number, ProblemSummary>();
	private savedAt = 0;

	/** Disk read of the saved list; runs at most once. */
	private loading: Promise<void> | undefined;
	/** The one in-flight list request, shared by concurrent callers. */
	private fetching: Promise<readonly ProblemSummary[]> | undefined;
	private readonly problemFetches = new Map<number, Promise<string>>();
	private readonly imageFetches = new Map<string, Promise<string | undefined>>();
	private readonly dataFetches = new Map<string, Promise<string>>();

	constructor(client: PublicClient, cache: FileCache, now: () => number, log?: Logger) {
		// No I/O here: activation alone makes no request and reads nothing.
		this.client = client;
		this.cache = cache;
		this.now = now;
		this.log = log;
	}

	/** Fires when the in-memory list changes (loaded from disk or refreshed). */
	readonly onDidChangeList: (listener: () => void) => DisposableLike = this.changed.event;

	/** The list already in memory, without any I/O. */
	cachedList(): readonly ProblemSummary[] | undefined {
		return this.list;
	}

	summary(id: number): ProblemSummary | undefined {
		return this.byId.get(id);
	}

	/**
	 * Called when the sidebar or Open Problem… is opened. Loads the saved copy from disk; fetches only
	 * if there is no saved copy, or it is older than PROBLEM_LIST_TTL_MS, or `force` is set (Refresh).
	 * A failed refresh keeps and returns the saved copy (and rethrows only when there is none).
	 * Concurrent calls share one request.
	 */
	async getList(opts?: { force?: boolean }): Promise<readonly ProblemSummary[]> {
		await this.ensureLoaded();
		if (!opts?.force && this.list && this.isFresh()) {
			return this.list;
		}
		this.fetching ??= this.fetchList().finally(() => {
			this.fetching = undefined;
		});
		return this.fetching;
	}

	/** Raw problem fragment; fetched once, then read from disk. Rejects an id outside the list without a request. */
	async getProblemHtml(id: number): Promise<string> {
		if (!Number.isSafeInteger(id) || id < 1) {
			throw new NotFoundError();
		}
		if (!this.byId.has(id)) {
			if (!this.list) {
				await this.getList();
			}
			if (!this.byId.has(id)) {
				throw new NotFoundError();
			}
		}
		let cached: string | undefined;
		try {
			cached = await this.cache.readProblem(id);
		} catch (err) {
			this.log?.(`Problem cache read failed for ${id} (${errorName(err)})`);
		}
		if (cached !== undefined) {
			return cached;
		}
		let pending = this.problemFetches.get(id);
		if (!pending) {
			pending = this.fetchProblem(id).finally(() => {
				this.problemFetches.delete(id);
			});
			this.problemFetches.set(id, pending);
		}
		return pending;
	}

	/**
	 * Local path of the image for an absolute site URL: from the cache, or downloaded without cookies,
	 * requiring `image/*` content type and at most MAX_DOWNLOAD_BYTES. Undefined on any failure.
	 */
	async getImage(absoluteUrl: string): Promise<string | undefined> {
		if (!isAllowedUrl(absoluteUrl)) {
			return undefined;
		}
		let u: URL;
		try {
			u = new URL(absoluteUrl);
		} catch {
			return undefined;
		}
		u.hash = '';
		const key = u.href;
		let pending = this.imageFetches.get(key);
		if (!pending) {
			pending = this.loadImage(u).finally(() => {
				this.imageFetches.delete(key);
			});
			this.imageFetches.set(key, pending);
		}
		return pending;
	}

	/**
	 * Downloads a `resources/documents/...` data file into `destDir` under its original basename
	 * (`dataFileName`). Skips the download if the file already exists. Returns the path, or undefined
	 * if the URL is not allowed or the name is unsafe. At most MAX_DOWNLOAD_BYTES.
	 */
	async downloadDataFile(absoluteUrl: string, destDir: string): Promise<string | undefined> {
		if (!isAllowedUrl(absoluteUrl)) {
			return undefined;
		}
		let u: URL;
		try {
			u = new URL(absoluteUrl);
		} catch {
			return undefined;
		}
		if (!u.pathname.startsWith(DATA_PATH_PREFIX)) {
			return undefined;
		}
		const name = dataFileName(u.href);
		if (name === undefined) {
			return undefined;
		}
		const dir = path.resolve(destDir);
		const dest = path.resolve(dir, name);
		if (path.dirname(dest) !== dir || path.basename(dest) !== name) {
			return undefined;
		}
		let pending = this.dataFetches.get(dest);
		if (!pending) {
			pending = this.fetchDataFile(u, dir, dest).finally(() => {
				this.dataFetches.delete(dest);
			});
			this.dataFetches.set(dest, pending);
		}
		return pending;
	}

	// ---------------------------------------------------------------------------------------------

	private isFresh(): boolean {
		const age = this.now() - this.savedAt;
		// A copy dated in the future (clock moved back) is treated as stale rather than trusted forever.
		return age >= 0 && age < PROBLEM_LIST_TTL_MS;
	}

	private ensureLoaded(): Promise<void> {
		this.loading ??= this.loadFromDisk();
		return this.loading;
	}

	private async loadFromDisk(): Promise<void> {
		try {
			const saved = await this.cache.readList();
			if (!saved || this.list) {
				return;
			}
			const rows = parseProblemList(saved.text);
			this.setList(rows, saved.savedAt);
		} catch (err) {
			// A corrupt or unreadable saved copy counts as no saved copy.
			this.log?.(`Saved problem list not usable (${errorName(err)})`);
		}
	}

	private async fetchList(): Promise<readonly ProblemSummary[]> {
		try {
			const res = await this.client.getPublic(paths.problemList);
			// Parse before saving: a bad body never replaces a good saved copy.
			const rows = parseProblemList(res.body);
			const savedAt = this.now();
			try {
				await this.cache.writeList(res.body, savedAt);
			} catch (err) {
				this.log?.(`Could not save the problem list (${errorName(err)})`);
			}
			this.setList(rows, savedAt);
			return rows;
		} catch (err) {
			if (this.list) {
				this.log?.(`Problem list refresh failed; keeping the saved copy (${errorName(err)})`);
				return this.list;
			}
			throw err;
		}
	}

	private setList(rows: readonly ProblemSummary[], savedAt: number): void {
		this.list = rows;
		this.byId = new Map(rows.map((r) => [r.id, r]));
		this.savedAt = savedAt;
		this.changed.fire();
	}

	private async fetchProblem(id: number): Promise<string> {
		const res = await this.client.getPublic(paths.minimalProblem(id));
		const html = parseMinimalProblem(res.body);
		try {
			await this.cache.writeProblem(id, html);
		} catch (err) {
			this.log?.(`Could not save problem ${id} (${errorName(err)})`);
		}
		return html;
	}

	private async loadImage(u: URL): Promise<string | undefined> {
		try {
			const found = await this.cache.findImage(u.href);
			if (found !== undefined) {
				return found;
			}
			const { bytes, contentType } = await this.client.getBytes(u.pathname + u.search, MAX_DOWNLOAD_BYTES);
			if (!contentType.trim().toLowerCase().startsWith('image/')) {
				this.log?.(`Image not stored: ${logPath(u)} is not an image`);
				return undefined;
			}
			if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
				this.log?.(`Image not stored: ${logPath(u)} is too large`);
				return undefined;
			}
			return await this.cache.writeImage(u.href, bytes, contentType);
		} catch (err) {
			this.log?.(`Image download failed: ${logPath(u)} (${errorName(err)})`);
			return undefined;
		}
	}

	private async fetchDataFile(u: URL, dir: string, dest: string): Promise<string> {
		try {
			await fs.lstat(dest);
			return dest;
		} catch (err) {
			if (errorCode(err) !== 'ENOENT') {
				throw err;
			}
		}
		const { bytes, contentType } = await this.client.getBytes(u.pathname + u.search, MAX_DOWNLOAD_BYTES);
		if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
			throw new NetworkError('Download is too large');
		}
		// The site answers 200 for almost everything; an HTML page here is an error page, not data.
		if (contentType.trim().toLowerCase().startsWith('text/html')) {
			throw new NetworkError('Data file not found on the site');
		}
		await fs.mkdir(dir, { recursive: true });
		try {
			await fs.writeFile(dest, bytes, { flag: 'wx' });
		} catch (err) {
			if (errorCode(err) === 'EEXIST') {
				return dest;
			}
			// Do not leave a partial file behind that would never be re-downloaded.
			await fs.rm(dest, { force: true }).catch(() => undefined);
			throw err;
		}
		return dest;
	}
}
