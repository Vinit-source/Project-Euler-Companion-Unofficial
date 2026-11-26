// PeClient: the only code that talks to the network (PLAN.md 6.4 "Requests"). No `vscode`.
import type { Logger } from '../log';

export type Cookies = Partial<Record<'__Host-PHPSESSID' | 'keep_alive', string>>;

export interface PeResponse {
	status: number;
	url: string;
	body: string;
	contentType: string;
}

export interface SessionAccess {
	read(): Promise<Cookies | undefined>;
	write(c: Cookies | undefined): Promise<void>;
}

export class PeClient {
	constructor(
		fetchImpl: typeof fetch,
		now: () => number,
		sleep: (ms: number) => Promise<void>,
		log?: Logger,
	) {
		throw new Error('not implemented');
	}

	/** Never sends cookies. */
	getPublic(path: string): Promise<PeResponse> {
		throw new Error('not implemented');
	}

	/** Never sends cookies. Rejects with NetworkError above `maxBytes`. */
	getBytes(path: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
		throw new Error('not implemented');
	}

	getAuthed(path: string, session: SessionAccess): Promise<PeResponse> {
		throw new Error('not implemented');
	}

	postAuthed(path: string, form: Record<string, string>, session: SessionAccess): Promise<PeResponse> {
		throw new Error('not implemented');
	}
}
