// Chrome DevTools Protocol over --remote-debugging-pipe: NUL-delimited JSON, write fd 3, read fd 4.
// No `vscode`. Never log message contents: replies to Storage.getCookies carry cookie values.
import type { Readable, Writable } from 'node:stream';

/** Largest partial message the decoder will hold before giving up (64 MB). */
export const MAX_PENDING_FRAME_BYTES = 64 * 1024 * 1024;

/** Splits a byte stream into complete NUL-terminated UTF-8 messages. */
export class FrameDecoder {
	private parts: Buffer[] = [];
	private pendingLength = 0;

	constructor(private readonly maxPendingBytes: number = MAX_PENDING_FRAME_BYTES) {}

	/**
	 * Feeds a chunk; returns every message completed by it (without the NUL).
	 * Works on bytes, so a UTF-8 character split across chunks decodes correctly (a 0x00 byte
	 * never occurs inside a multi-byte UTF-8 sequence). Throws, after resetting, if the
	 * unterminated tail grows beyond the limit.
	 */
	push(chunk: Buffer): string[] {
		const out: string[] = [];
		let start = 0;
		let nul: number;
		while ((nul = chunk.indexOf(0, start)) !== -1) {
			const piece = chunk.subarray(start, nul);
			const whole = this.parts.length > 0 ? Buffer.concat([...this.parts, piece]) : piece;
			this.parts = [];
			this.pendingLength = 0;
			if (whole.length > 0) {
				out.push(whole.toString('utf8'));
			}
			start = nul + 1;
		}
		if (start < chunk.length) {
			// Copy so the tail does not pin the stream's whole (possibly pooled) buffer.
			const tail = Buffer.from(chunk.subarray(start));
			this.pendingLength += tail.length;
			if (this.pendingLength > this.maxPendingBytes) {
				this.reset();
				throw new Error('CDP frame exceeds the size limit');
			}
			this.parts.push(tail);
		}
		return out;
	}

	/** Drops any partial message. */
	reset(): void {
		this.parts = [];
		this.pendingLength = 0;
	}
}

export function encodeFrame(message: object): Buffer {
	return Buffer.from(JSON.stringify(message) + '\0', 'utf8');
}

export type CdpEventListener = (method: string, params: any, sessionId?: string) => void;

interface PendingCall {
	resolve(value: any): void;
	reject(error: Error): void;
}

/** Shared inert handler left on the streams after dispose, so a late EPIPE never goes unhandled. */
const ignoreStreamError = (): void => {};

function keepErrorsHandled(stream: Readable | Writable): void {
	if (!stream.listeners('error').includes(ignoreStreamError)) {
		stream.on('error', ignoreStreamError);
	}
}

export class CdpPipe {
	private nextId = 0;
	private closed = false;
	private readonly pending = new Map<number, PendingCall>();
	private readonly eventListeners = new Set<CdpEventListener>();
	private readonly closeListeners: Array<() => void> = [];
	private readonly decoder: FrameDecoder;

	private readonly handleData = (chunk: Buffer | string): void => {
		if (this.closed) {
			return;
		}
		let frames: string[];
		try {
			frames = this.decoder.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
		} catch {
			// A frame larger than the limit means the stream is broken; stop rather than buffer forever.
			this.close();
			return;
		}
		for (const frame of frames) {
			try {
				this.handleFrame(frame);
			} catch {
				// Never let one bad frame break the stream.
			}
		}
	};
	private readonly handleReadEnd = (): void => this.close();
	private readonly handleStreamError = (): void => this.close();

	/** `toBrowser` is the child's fd 3, `fromBrowser` its fd 4. */
	constructor(
		private readonly toBrowser: Writable,
		private readonly fromBrowser: Readable,
		maxPendingBytes: number = MAX_PENDING_FRAME_BYTES,
	) {
		this.decoder = new FrameDecoder(maxPendingBytes);
		fromBrowser.on('data', this.handleData);
		fromBrowser.on('end', this.handleReadEnd);
		fromBrowser.on('close', this.handleReadEnd);
		fromBrowser.on('error', this.handleStreamError);
		toBrowser.on('error', this.handleStreamError);
	}

	/** Sends a command; resolves with `result`, rejects on an `error` reply or when the pipe closes. */
	send<T = any>(method: string, params?: object, sessionId?: string): Promise<T> {
		if (this.closed || this.toBrowser.destroyed || this.toBrowser.writableEnded) {
			return Promise.reject(new Error('CDP pipe is closed'));
		}
		const id = ++this.nextId;
		const message: { id: number; method: string; params: object; sessionId?: string } = {
			id,
			method,
			params: params ?? {},
		};
		if (sessionId !== undefined) {
			message.sessionId = sessionId;
		}
		let frame: Buffer;
		try {
			frame = encodeFrame(message);
		} catch {
			return Promise.reject(new Error(`Could not encode CDP command ${method}`));
		}
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			try {
				this.toBrowser.write(frame, (err) => {
					if (err) {
						this.rejectCall(id, new Error('CDP pipe write failed'));
					}
				});
			} catch {
				this.rejectCall(id, new Error('CDP pipe write failed'));
			}
		});
	}

	/** Subscribes to events; returns an unsubscribe function. */
	onEvent(listener: CdpEventListener): () => void {
		this.eventListeners.add(listener);
		return () => {
			this.eventListeners.delete(listener);
		};
	}

	/** Called once when the read side ends, closes or errors, the write side errors, or on dispose. */
	onClose(listener: () => void): void {
		if (this.closed) {
			queueMicrotask(() => {
				try {
					listener();
				} catch {
					// Listener errors are not the pipe's concern.
				}
			});
			return;
		}
		this.closeListeners.push(listener);
	}

	dispose(): void {
		this.close();
	}

	private handleFrame(frame: string): void {
		let msg: unknown;
		try {
			msg = JSON.parse(frame);
		} catch {
			return;
		}
		if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
			return;
		}
		const m = msg as { id?: unknown; method?: unknown; params?: unknown; sessionId?: unknown; result?: unknown; error?: unknown };
		if (m.id !== undefined) {
			if (typeof m.id !== 'number') {
				return;
			}
			const call = this.pending.get(m.id);
			if (!call) {
				return;
			}
			this.pending.delete(m.id);
			if (m.error !== undefined && m.error !== null) {
				// Only the message and code: `data` may echo request content.
				const e = m.error as { message?: unknown; code?: unknown };
				const err = new Error(typeof e.message === 'string' ? e.message : 'CDP command failed');
				if (typeof e.code === 'number') {
					(err as Error & { code?: number }).code = e.code;
				}
				call.reject(err);
			} else {
				call.resolve(m.result);
			}
			return;
		}
		if (typeof m.method === 'string') {
			const sessionId = typeof m.sessionId === 'string' ? m.sessionId : undefined;
			for (const listener of [...this.eventListeners]) {
				try {
					listener(m.method, m.params, sessionId);
				} catch {
					// One failing listener must not stop the others or the stream.
				}
			}
		}
	}

	private rejectCall(id: number, error: Error): void {
		const call = this.pending.get(id);
		if (call) {
			this.pending.delete(id);
			call.reject(error);
		}
	}

	private close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;

		this.fromBrowser.off('data', this.handleData);
		this.fromBrowser.off('end', this.handleReadEnd);
		this.fromBrowser.off('close', this.handleReadEnd);
		this.fromBrowser.off('error', this.handleStreamError);
		this.toBrowser.off('error', this.handleStreamError);
		// Without any 'error' listener a late EPIPE would be thrown as an uncaught exception.
		keepErrorsHandled(this.fromBrowser);
		keepErrorsHandled(this.toBrowser);
		this.decoder.reset();

		const calls = [...this.pending.values()];
		this.pending.clear();
		for (const call of calls) {
			call.reject(new Error('CDP pipe closed'));
		}
		this.eventListeners.clear();

		const listeners = this.closeListeners.splice(0);
		for (const listener of listeners) {
			try {
				listener();
			} catch {
				// Listener errors are not the pipe's concern.
			}
		}
	}
}
