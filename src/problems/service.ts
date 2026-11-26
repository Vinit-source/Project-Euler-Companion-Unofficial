// Problem list, problem HTML, images and data files (PLAN.md Task 3, 6.4 "Problem text"). No `vscode`.
import type { Logger } from '../log';
import type { ProblemSummary } from '../site/parse';
import type { PeClient } from '../site/client';
import type { DisposableLike } from '../util';
import type { FileCache } from './cache';

export type PublicClient = Pick<PeClient, 'getPublic' | 'getBytes'>;

export class ProblemService {
	constructor(client: PublicClient, cache: FileCache, now: () => number, log?: Logger) {
		throw new Error('not implemented');
	}

	/** Fires when the in-memory list changes (loaded from disk or refreshed). */
	readonly onDidChangeList: (listener: () => void) => DisposableLike = () => {
		throw new Error('not implemented');
	};

	/** The list already in memory, without any I/O. */
	cachedList(): readonly ProblemSummary[] | undefined {
		throw new Error('not implemented');
	}

	summary(id: number): ProblemSummary | undefined {
		throw new Error('not implemented');
	}

	/**
	 * Called when the sidebar or Open Problem… is opened. Loads the saved copy from disk; fetches only
	 * if there is no saved copy, or it is older than PROBLEM_LIST_TTL_MS, or `force` is set (Refresh).
	 * A failed refresh keeps and returns the saved copy (and rethrows only when there is none).
	 * Concurrent calls share one request.
	 */
	getList(opts?: { force?: boolean }): Promise<readonly ProblemSummary[]> {
		throw new Error('not implemented');
	}

	/** Raw problem fragment; fetched once, then read from disk. Rejects an id outside the list without a request. */
	getProblemHtml(id: number): Promise<string> {
		throw new Error('not implemented');
	}

	/**
	 * Local path of the image for an absolute site URL: from the cache, or downloaded without cookies,
	 * requiring `image/*` content type and at most MAX_DOWNLOAD_BYTES. Undefined on any failure.
	 */
	getImage(absoluteUrl: string): Promise<string | undefined> {
		throw new Error('not implemented');
	}

	/**
	 * Downloads a `resources/documents/...` data file into `destDir` under its original basename
	 * (`dataFileName`). Skips the download if the file already exists. Returns the path, or undefined
	 * if the URL is not allowed or the name is unsafe. At most MAX_DOWNLOAD_BYTES.
	 */
	downloadDataFile(absoluteUrl: string, destDir: string): Promise<string | undefined> {
		throw new Error('not implemented');
	}
}
