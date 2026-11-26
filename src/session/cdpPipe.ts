// Chrome DevTools Protocol over --remote-debugging-pipe: NUL-delimited JSON, write fd 3, read fd 4.
// No `vscode`.
import type { Readable, Writable } from 'node:stream';

/** Splits a byte stream into complete NUL-terminated UTF-8 messages. */
export class FrameDecoder {
	/** Feeds a chunk; returns every message completed by it (without the NUL). */
	push(chunk: Buffer): string[] {
		throw new Error('not implemented');
	}
}

export function encodeFrame(message: object): Buffer {
	throw new Error('not implemented');
}

export type CdpEventListener = (method: string, params: any, sessionId?: string) => void;

export class CdpPipe {
	/** `toBrowser` is the child's fd 3, `fromBrowser` its fd 4. */
	constructor(toBrowser: Writable, fromBrowser: Readable) {
		throw new Error('not implemented');
	}

	/** Sends a command; resolves with `result`, rejects on an `error` reply or when the pipe closes. */
	send<T = any>(method: string, params?: object, sessionId?: string): Promise<T> {
		throw new Error('not implemented');
	}

	/** Subscribes to events; returns an unsubscribe function. */
	onEvent(listener: CdpEventListener): () => void {
		throw new Error('not implemented');
	}

	/** Called once when the read side ends or errors. */
	onClose(listener: () => void): void {
		throw new Error('not implemented');
	}

	dispose(): void {
		throw new Error('not implemented');
	}
}
