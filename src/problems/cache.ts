// File cache under globalStorageUri (PLAN.md Task 3). No `vscode` import; Node fs only.
//
// Layout under `root`:
//   problems.txt        raw body of /minimal=problems
//   problems.meta.json  { savedAt: number }
//   problems/<id>.html  raw fragment of /minimal=<id>
//   images/<sha256>.<ext>
// Writes are atomic (write to a temp name in the same folder, then rename).

export class FileCache {
	constructor(readonly root: string) {
		throw new Error('not implemented');
	}

	/** Folder holding cached images; used as a webview localResourceRoot. */
	get imageDir(): string {
		throw new Error('not implemented');
	}

	readList(): Promise<{ text: string; savedAt: number } | undefined> {
		throw new Error('not implemented');
	}
	writeList(text: string, savedAt: number): Promise<void> {
		throw new Error('not implemented');
	}

	readProblem(id: number): Promise<string | undefined> {
		throw new Error('not implemented');
	}
	writeProblem(id: number, html: string): Promise<void> {
		throw new Error('not implemented');
	}

	/** Path of the cached image for this absolute URL, if present. */
	findImage(absoluteUrl: string): Promise<string | undefined> {
		throw new Error('not implemented');
	}
	/** Stores an image named by sha256(absoluteUrl) + an extension chosen from the content type; returns its path. */
	writeImage(absoluteUrl: string, bytes: Uint8Array, contentType: string): Promise<string> {
		throw new Error('not implemented');
	}
}
