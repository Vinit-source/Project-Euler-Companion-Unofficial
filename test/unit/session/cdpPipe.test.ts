import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CdpPipe, FrameDecoder, encodeFrame } from '../../../src/session/cdpPipe';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function frame(obj: object): Buffer {
	return Buffer.from(JSON.stringify(obj) + '\0', 'utf8');
}

function setup(maxPendingBytes?: number) {
	const toBrowser = new PassThrough();
	const fromBrowser = new PassThrough();
	const written: any[] = [];
	const decoder = new FrameDecoder();
	toBrowser.on('data', (chunk: Buffer) => {
		for (const msg of decoder.push(chunk)) {
			written.push(JSON.parse(msg));
		}
	});
	const pipe = new CdpPipe(toBrowser, fromBrowser, maxPendingBytes);
	return { toBrowser, fromBrowser, written, pipe };
}

describe('FrameDecoder', () => {
	it('joins a message split across several chunks', () => {
		const d = new FrameDecoder();
		expect(d.push(Buffer.from('{"a":'))).toEqual([]);
		expect(d.push(Buffer.from('1,"b"'))).toEqual([]);
		expect(d.push(Buffer.from(':2}\0'))).toEqual(['{"a":1,"b":2}']);
	});

	it('returns two messages from one chunk in order and keeps the tail', () => {
		const d = new FrameDecoder();
		expect(d.push(Buffer.from('{"a":1}\0{"b":2}\0{"c"'))).toEqual(['{"a":1}', '{"b":2}']);
		expect(d.push(Buffer.from(':3}\0'))).toEqual(['{"c":3}']);
	});

	it('skips empty messages', () => {
		const d = new FrameDecoder();
		expect(d.push(Buffer.from('\0\0{"a":1}\0\0'))).toEqual(['{"a":1}']);
	});

	it('decodes a UTF-8 character split across chunks', () => {
		const d = new FrameDecoder();
		const bytes = Buffer.from('{"s":"a€😀b"}\0', 'utf8');
		const euro = bytes.indexOf(0xe2);
		const emoji = bytes.indexOf(0xf0);
		const out = [
			...d.push(bytes.subarray(0, euro + 1)),
			...d.push(bytes.subarray(euro + 1, euro + 2)),
			...d.push(bytes.subarray(euro + 2, emoji + 2)),
			...d.push(bytes.subarray(emoji + 2)),
		];
		expect(out).toEqual(['{"s":"a€😀b"}']);
		expect(JSON.parse(out[0]).s).toBe('a€😀b');
	});

	it('resets and throws when the unterminated tail exceeds the limit', () => {
		const d = new FrameDecoder(16);
		expect(d.push(Buffer.from('0123456789'))).toEqual([]);
		expect(() => d.push(Buffer.from('0123456789'))).toThrow();
		expect(d.push(Buffer.from('{"ok":1}\0'))).toEqual(['{"ok":1}']);
	});
});

describe('encodeFrame', () => {
	it('is JSON followed by a NUL, and a NUL inside a string stays escaped', () => {
		const buf = encodeFrame({ s: 'a\0b' });
		expect(buf[buf.length - 1]).toBe(0);
		expect(buf.indexOf(0)).toBe(buf.length - 1);
		const d = new FrameDecoder();
		expect(JSON.parse(d.push(buf)[0])).toEqual({ s: 'a\0b' });
	});
});

describe('CdpPipe', () => {
	it('writes {id, method, params, sessionId?} with incrementing ids', async () => {
		const { written, pipe } = setup();
		void pipe.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
		void pipe.send('Storage.getCookies', undefined, 'S1').catch(() => {});
		await tick();
		expect(written).toEqual([
			{ id: 1, method: 'Target.setDiscoverTargets', params: { discover: true } },
			{ id: 2, method: 'Storage.getCookies', params: {}, sessionId: 'S1' },
		]);
		expect('sessionId' in written[0]).toBe(false);
		pipe.dispose();
	});

	it('correlates out-of-order replies with their calls', async () => {
		const { fromBrowser, pipe } = setup();
		const a = pipe.send('A');
		const b = pipe.send('B');
		const c = pipe.send('C');
		fromBrowser.write(Buffer.concat([frame({ id: 3, result: { n: 'c' } }), frame({ id: 1, result: { n: 'a' } })]));
		fromBrowser.write(frame({ id: 2, result: { n: 'b' } }));
		await expect(a).resolves.toEqual({ n: 'a' });
		await expect(b).resolves.toEqual({ n: 'b' });
		await expect(c).resolves.toEqual({ n: 'c' });
		pipe.dispose();
	});

	it('rejects on an error reply with the reply message only', async () => {
		const { fromBrowser, pipe } = setup();
		const p = pipe.send('Bad');
		const check = expect(p).rejects.toThrow('Invalid parameters');
		fromBrowser.write(frame({ id: 1, error: { code: -32602, message: 'Invalid parameters', data: 'secret-data' } }));
		await check;
		await p.catch((err: Error & { code?: number }) => {
			expect(err.message).not.toContain('secret-data');
			expect(err.code).toBe(-32602);
		});
		pipe.dispose();
	});

	it('delivers events to every listener, and unsubscribe stops delivery', async () => {
		const { fromBrowser, pipe } = setup();
		const seen1: any[] = [];
		const seen2: any[] = [];
		const off1 = pipe.onEvent((method, params, sessionId) => seen1.push([method, params, sessionId]));
		pipe.onEvent((method, params, sessionId) => seen2.push([method, params, sessionId]));
		fromBrowser.write(frame({ method: 'Target.targetCreated', params: { targetInfo: { type: 'page' } } }));
		fromBrowser.write(frame({ method: 'Page.loadEventFired', params: { t: 1 }, sessionId: 'S1' }));
		await tick();
		off1();
		fromBrowser.write(frame({ method: 'X', params: {} }));
		await tick();
		expect(seen1).toEqual([
			['Target.targetCreated', { targetInfo: { type: 'page' } }, undefined],
			['Page.loadEventFired', { t: 1 }, 'S1'],
		]);
		expect(seen2).toHaveLength(3);
		pipe.dispose();
	});

	it('keeps going when a listener throws', async () => {
		const { fromBrowser, pipe } = setup();
		const seen: string[] = [];
		pipe.onEvent(() => {
			throw new Error('boom');
		});
		pipe.onEvent((method) => seen.push(method));
		const p = pipe.send('A');
		fromBrowser.write(frame({ method: 'E1' }));
		fromBrowser.write(frame({ method: 'E2' }));
		fromBrowser.write(frame({ id: 1, result: 'ok' }));
		await expect(p).resolves.toBe('ok');
		expect(seen).toEqual(['E1', 'E2']);
		pipe.dispose();
	});

	it('ignores malformed JSON and non-object frames', async () => {
		const { fromBrowser, pipe } = setup();
		const seen: string[] = [];
		pipe.onEvent((method) => seen.push(method));
		let closed = 0;
		pipe.onClose(() => closed++);
		const p = pipe.send('A');
		fromBrowser.write(Buffer.from('{not json\0null\x0042\0"x"\0[]\0{"id":"1","result":1}\0'));
		fromBrowser.write(frame({ id: 99, result: 'unknown id' }));
		fromBrowser.write(frame({ method: 'Still.alive' }));
		fromBrowser.write(frame({ id: 1, result: 'ok' }));
		fromBrowser.write(frame({ id: 1, result: 'duplicate' }));
		await expect(p).resolves.toBe('ok');
		expect(seen).toEqual(['Still.alive']);
		expect(closed).toBe(0);
		pipe.dispose();
	});

	it('rejects pending sends and fires onClose once when the read side ends', async () => {
		const { fromBrowser, pipe } = setup();
		let closed = 0;
		pipe.onClose(() => closed++);
		const a = expect(pipe.send('A')).rejects.toThrow(/closed/);
		const b = expect(pipe.send('B')).rejects.toThrow(/closed/);
		fromBrowser.end();
		await a;
		await b;
		await tick();
		expect(closed).toBe(1);
		pipe.dispose();
		expect(closed).toBe(1);
		await expect(pipe.send('C')).rejects.toThrow(/closed/);
	});

	it('closes once on a read-side error (error then close)', async () => {
		const { fromBrowser, pipe } = setup();
		let closed = 0;
		pipe.onClose(() => closed++);
		const a = expect(pipe.send('A')).rejects.toThrow();
		fromBrowser.destroy(new Error('read failed'));
		await a;
		await tick();
		expect(closed).toBe(1);
	});

	it('treats an EPIPE on the write side as close, without an unhandled error', async () => {
		const { toBrowser, pipe } = setup();
		let closed = 0;
		pipe.onClose(() => closed++);
		const a = expect(pipe.send('A')).rejects.toThrow();
		toBrowser.destroy(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
		await a;
		await tick();
		expect(closed).toBe(1);
		await expect(pipe.send('B')).rejects.toThrow();
	});

	it('dispose rejects pending calls, fires onClose once, and removes its stream listeners', async () => {
		const { toBrowser, fromBrowser, pipe } = setup();
		const dataBefore = fromBrowser.listenerCount('data');
		let closed = 0;
		pipe.onClose(() => closed++);
		const a = expect(pipe.send('A')).rejects.toThrow(/closed/);
		pipe.dispose();
		pipe.dispose();
		await a;
		expect(closed).toBe(1);
		expect(fromBrowser.listenerCount('data')).toBe(dataBefore - 1);
		expect(fromBrowser.listenerCount('end')).toBe(0);
		expect(fromBrowser.listenerCount('close')).toBe(0);
		// Only the shared inert error handler remains, so a late error is not thrown.
		expect(fromBrowser.listenerCount('error')).toBe(1);
		expect(toBrowser.listenerCount('error')).toBe(1);
		toBrowser.destroy(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
		fromBrowser.destroy(new Error('late'));
		await tick();
		expect(closed).toBe(1);
	});

	it('calls an onClose registered after close exactly once', async () => {
		const { pipe } = setup();
		pipe.dispose();
		let closed = 0;
		pipe.onClose(() => closed++);
		await tick();
		expect(closed).toBe(1);
	});

	it('closes the pipe when an unterminated frame exceeds the limit', async () => {
		const { fromBrowser, pipe } = setup(32);
		let closed = 0;
		pipe.onClose(() => closed++);
		const a = expect(pipe.send('A')).rejects.toThrow(/closed/);
		fromBrowser.write(Buffer.alloc(64, 0x61));
		await a;
		expect(closed).toBe(1);
	});

	it('rejects a send whose params cannot be encoded, without throwing', async () => {
		const { pipe } = setup();
		const circular: any = {};
		circular.self = circular;
		await expect(pipe.send('A', circular)).rejects.toThrow();
		pipe.dispose();
	});
});
