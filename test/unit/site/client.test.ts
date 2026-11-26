import { describe, expect, it } from 'vitest';
import { PeClient } from '../../../src/site/client';
import type { Cookies, SessionAccess } from '../../../src/site/client';
import { ForbiddenHostError, NetworkError, SignedOutError } from '../../../src/site/errors';
import { REQUEST_GAP_MS, REQUEST_TIMEOUT_MS, USER_AGENT } from '../../../src/constants';

// ---------------------------------------------------------------------------------------------
// Test doubles. No live requests: every response is a real `Response` built here.
// Cookie, token and answer values are obvious placeholders.

const SESSID = 'SESSIDPLACEHOLDER0000000000000001';
const KEEP = 'KEEPALIVEPLACEHOLDER000000000000000000000000000000001';
const KEEP_ROTATED = 'KEEPALIVEROTATED0000000000000000000000000000000000002';
const CSRF = 'CSRFTOKENPLACEHOLDER';
const ANSWER = 'PLACEHOLDER_ANSWER';

/**
 * Virtual clock. `sleep(ms)` queues a timer; a `setImmediate` pump advances `now` to the earliest
 * pending timer and resolves only that one, once all microtasks have drained. Leftover timeout
 * sleeps therefore never push the clock forward while a request is still in progress.
 */
class FakeClock {
	t = Date.UTC(2026, 10, 27, 12, 0, 0);
	private timers: { at: number; seq: number; resolve: () => void }[] = [];
	private seq = 0;
	private pumping = false;

	now = (): number => this.t;

	sleep = (ms: number): Promise<void> =>
		new Promise<void>((resolve) => {
			this.timers.push({ at: this.t + Math.max(0, ms), seq: this.seq++, resolve });
			this.pump();
		});

	private pump(): void {
		if (this.pumping) {
			return;
		}
		this.pumping = true;
		setImmediate(() => {
			setImmediate(() => {
				this.pumping = false;
				if (this.timers.length === 0) {
					return;
				}
				this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
				const next = this.timers.shift()!;
				this.t = Math.max(this.t, next.at);
				next.resolve();
				if (this.timers.length > 0) {
					this.pump();
				}
			});
		});
	}
}

interface Call {
	url: string;
	method: string;
	headers: Headers;
	body: string | undefined;
	signal: AbortSignal | undefined;
	start: number;
	end?: number;
}

type Handler = (call: Call, index: number) => Response | Promise<Response>;

/** A body stream that reports when it has been fully read or cancelled. */
function trackedBody(text: string | Uint8Array, onEnd: (how: 'closed' | 'cancelled') => void): ReadableStream<Uint8Array> {
	const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
	let sent = false;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			if (!sent && bytes.byteLength > 0) {
				sent = true;
				controller.enqueue(bytes);
				return;
			}
			controller.close();
			onEnd('closed');
		},
		cancel() {
			onEnd('cancelled');
		},
	});
}

function makeFetch(clock: FakeClock, handler: Handler, events: string[] = []) {
	const calls: Call[] = [];
	let active = 0;
	let maxActive = 0;
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const headers = new Headers(init?.headers);
		const call: Call = {
			url: String(input),
			method: init?.method ?? 'GET',
			headers,
			body: init?.body === undefined || init?.body === null ? undefined : String(init.body),
			signal: init?.signal ?? undefined,
			start: clock.now(),
		};
		const index = calls.length;
		calls.push(call);
		events.push(`fetch#${index} ${call.method} ${new URL(call.url).pathname}`);
		active++;
		maxActive = Math.max(maxActive, active);
		let res: Response;
		try {
			res = await handler(call, index);
		} catch (e) {
			active--;
			call.end = clock.now();
			throw e;
		}
		// Re-wrap the body so we know when the client has finished with it.
		const original = res.body;
		let finished = false;
		const finish = (): void => {
			if (!finished) {
				finished = true;
				active--;
				call.end = clock.now();
			}
		};
		if (original === null) {
			finish();
			return res;
		}
		const buf = new Uint8Array(await res.arrayBuffer());
		return new Response(trackedBody(buf, finish), { status: res.status, headers: res.headers });
	}) as typeof fetch;
	return {
		fetchImpl,
		calls,
		get maxActive() {
			return maxActive;
		},
	};
}

function html(body: string, init: { status?: number; headers?: [string, string][] } = {}): Response {
	return new Response(body, {
		status: init.status ?? 200,
		headers: [['content-type', 'text/html; charset=UTF-8'], ...(init.headers ?? [])],
	});
}

function redirect(location: string, status = 302, extra: [string, string][] = []): Response {
	return new Response(null, { status, headers: [['location', location], ...extra] });
}

class FakeSession implements SessionAccess {
	writes: (Cookies | undefined)[] = [];
	reads = 0;
	constructor(
		public cookies: Cookies | undefined,
		private events: string[] = [],
	) {}
	async read(): Promise<Cookies | undefined> {
		this.reads++;
		return this.cookies ? { ...this.cookies } : undefined;
	}
	async write(c: Cookies | undefined): Promise<void> {
		this.events.push(`write ${JSON.stringify(c ?? null)}`);
		this.writes.push(c);
		this.cookies = c ? { ...c } : undefined;
	}
}

function setup(handler: Handler, cookies: Cookies | undefined = { '__Host-PHPSESSID': SESSID, keep_alive: KEEP }) {
	const clock = new FakeClock();
	const events: string[] = [];
	const logs: string[] = [];
	const fake = makeFetch(clock, handler, events);
	const client = new PeClient(fake.fetchImpl, clock.now, clock.sleep, (l) => logs.push(l));
	const session = new FakeSession(cookies, events);
	return { clock, events, logs, fake, client, session };
}

function assertNoSecrets(lines: string[]): void {
	for (const line of lines) {
		for (const secret of [SESSID, KEEP, KEEP_ROTATED, CSRF, ANSWER]) {
			expect(line).not.toContain(secret);
		}
	}
}

// ---------------------------------------------------------------------------------------------

describe('PeClient request queue', () => {
	it('keeps two concurrent requests at least REQUEST_GAP_MS apart and never overlapping', async () => {
		let clockRef: FakeClock | undefined;
		const { client, fake, clock } = setup(async () => {
			await clockRef!.sleep(300); // the server takes a while
			return new Response('1##A##2001-10-05 17:00:00##1', { headers: { 'content-type': 'text/plain' } });
		});
		clockRef = clock;
		await Promise.all([client.getPublic('/minimal=problems'), client.getPublic('/minimal=1')]);
		expect(fake.calls).toHaveLength(2);
		expect(fake.maxActive).toBe(1);
		const [a, b] = fake.calls;
		expect(a.end).toBeDefined();
		expect(b.start - a.end!).toBeGreaterThanOrEqual(REQUEST_GAP_MS);
		expect(b.start - a.start).toBeGreaterThanOrEqual(300 + REQUEST_GAP_MS);
	});

	it('spaces redirect hops like separate requests', async () => {
		const { client, fake } = setup((_c, i) => (i === 0 ? redirect('/minimal=2') : html('ok')));
		const res = await client.getPublic('/minimal=1');
		expect(res.url).toBe('https://projecteuler.net/minimal=2');
		expect(fake.calls[1].start - fake.calls[0].end!).toBeGreaterThanOrEqual(REQUEST_GAP_MS);
	});

	it('keeps working after a failed request', async () => {
		const { client, fake } = setup((_c, i) => {
			if (i === 0) {
				throw new TypeError('fetch failed https://projecteuler.net/x?secret=1');
			}
			return html('ok');
		});
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(NetworkError);
		const res = await client.getPublic('/minimal=1');
		expect(res.body).toBe('ok');
		expect(fake.calls[1].start - fake.calls[0].end!).toBeGreaterThanOrEqual(REQUEST_GAP_MS);
	});
});

describe('PeClient getPublic', () => {
	it('sends User-Agent and redirect: manual, and returns status, final url, body and content type', async () => {
		let seenInit: RequestInit | undefined;
		const clock = new FakeClock();
		const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
			seenInit = init;
			return new Response('Data for that problem cannot be found', { headers: { 'content-type': 'text/plain;charset=UTF-8' } });
		}) as typeof fetch;
		const client = new PeClient(fetchImpl, clock.now, clock.sleep);
		const res = await client.getPublic('/minimal=1021');
		expect(seenInit?.redirect).toBe('manual');
		expect(new Headers(seenInit?.headers).get('user-agent')).toBe(USER_AGENT);
		expect(res).toEqual({
			status: 200,
			url: 'https://projecteuler.net/minimal=1021',
			body: 'Data for that problem cannot be found',
			contentType: 'text/plain;charset=UTF-8',
		});
	});

	it('returns non-200 final responses instead of throwing', async () => {
		const { client } = setup(() => html('missing', { status: 404 }));
		const res = await client.getPublic('/minimal=1');
		expect(res.status).toBe(404);
		expect(res.body).toBe('missing');
	});

	it('sends no Cookie header even when a session exists', async () => {
		const { client, fake, session } = setup(() => html('ok'));
		await client.getPublic('/minimal=1');
		expect(fake.calls[0].headers.has('cookie')).toBe(false);
		expect(session.reads).toBe(0);
		expect(session.writes).toHaveLength(0);
	});

	it('ignores Set-Cookie and never touches the session', async () => {
		const { client, session } = setup(() => html('ok', { headers: [['set-cookie', `keep_alive=${KEEP_ROTATED}; Path=/`]] }));
		await client.getPublic('/minimal=1');
		expect(session.reads).toBe(0);
		expect(session.writes).toHaveLength(0);
	});

	it('refuses a path that would leave the site without sending anything', async () => {
		const { client, fake } = setup(() => html('ok'));
		await expect(client.getPublic('//evil.example/x')).rejects.toBeInstanceOf(ForbiddenHostError);
		expect(fake.calls).toHaveLength(0);
	});
});

describe('PeClient redirects', () => {
	it('throws ForbiddenHostError on a redirect to another host and never sends the cookie there', async () => {
		const { client, fake } = setup(() => redirect('https://evil.example/steal'));
		await expect(client.getAuthed('/progress', new FakeSession({ '__Host-PHPSESSID': SESSID }))).rejects.toBeInstanceOf(
			ForbiddenHostError,
		);
		expect(fake.calls).toHaveLength(1);
		expect(fake.calls.every((c) => new URL(c.url).hostname === 'projecteuler.net')).toBe(true);
	});

	it.each([
		['http downgrade', 'http://projecteuler.net/progress'],
		['subdomain', 'https://www.projecteuler.net/progress'],
		['port', 'https://projecteuler.net:8443/progress'],
		['protocol-relative', '//evil.example/x'],
	])('refuses a redirect target: %s', async (_name, location) => {
		const { client, fake } = setup(() => redirect(location, 301));
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(ForbiddenHostError);
		expect(fake.calls).toHaveLength(1);
	});

	it('resolves a relative Location against the current URL', async () => {
		const { client, fake } = setup((_c, i) => (i === 0 ? redirect('minimal=2') : html('ok')));
		await client.getPublic('/minimal=1');
		expect(fake.calls[1].url).toBe('https://projecteuler.net/minimal=2');
	});

	it('follows three redirects and refuses a fourth', async () => {
		const { client, fake } = setup((_c, i) => redirect(`/hop${i + 1}`));
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(NetworkError);
		expect(fake.calls.map((c) => new URL(c.url).pathname)).toEqual(['/minimal=1', '/hop1', '/hop2', '/hop3']);
	});

	it('returns the response after exactly three redirects', async () => {
		const { client, fake } = setup((_c, i) => (i < 3 ? redirect(`/hop${i + 1}`, 307) : html('done')));
		const res = await client.getPublic('/minimal=1');
		expect(res.body).toBe('done');
		expect(res.url).toBe('https://projecteuler.net/hop3');
		expect(fake.calls).toHaveLength(4);
	});

	it('treats a 3xx without Location as a final response', async () => {
		const { client } = setup(() => new Response('nm', { status: 302 }));
		const res = await client.getPublic('/minimal=1');
		expect(res.status).toBe(302);
		expect(res.body).toBe('nm');
	});
});

describe('PeClient signed-in requests', () => {
	it('throws SignedOutError on a 302 to /about without following it', async () => {
		const { client, fake, session } = setup(() => redirect('/about'));
		await expect(client.getAuthed('/progress', session)).rejects.toBeInstanceOf(SignedOutError);
		expect(fake.calls).toHaveLength(1);
	});

	it('throws SignedOutError on a redirect to /sign_in', async () => {
		const { client, fake, session } = setup(() => redirect('https://projecteuler.net/sign_in', 303));
		await expect(client.getAuthed('/account', session)).rejects.toBeInstanceOf(SignedOutError);
		expect(fake.calls).toHaveLength(1);
	});

	it('throws SignedOutError without any request when there are no cookies', async () => {
		for (const cookies of [undefined, {}, { keep_alive: '' }]) {
			const { client, fake } = setup(() => html('ok'), cookies as Cookies | undefined);
			const session = new FakeSession(cookies as Cookies | undefined);
			await expect(client.getAuthed('/progress', session)).rejects.toBeInstanceOf(SignedOutError);
			await expect(client.postAuthed('/problem=1', { a: 'b' }, session)).rejects.toBeInstanceOf(SignedOutError);
			expect(fake.calls).toHaveLength(0);
		}
	});

	it('sends only the two allowed cookies', async () => {
		const extra = { '__Host-PHPSESSID': SESSID, keep_alive: KEEP, other: 'x' } as Cookies;
		const { client, fake } = setup(() => html('ok'));
		await client.getAuthed('/progress', new FakeSession(extra));
		expect(fake.calls[0].headers.get('cookie')).toBe(`__Host-PHPSESSID=${SESSID}; keep_alive=${KEEP}`);
		expect(fake.calls[0].headers.get('user-agent')).toBe(USER_AGENT);
	});

	it('writes a rotated keep_alive back before returning', async () => {
		const { client, session, events } = setup(() =>
			html('signed in', {
				headers: [
					['set-cookie', `keep_alive=${KEEP_ROTATED}; expires=Sun, 27 Dec 2026 12:00:00 GMT; Max-Age=2592000; path=/; secure; HttpOnly`],
					['set-cookie', 'tracking=nope; path=/'],
				],
			}),
		);
		const res = await client.getAuthed('/progress', session);
		expect(res.body).toBe('signed in');
		expect(session.writes).toEqual([{ '__Host-PHPSESSID': SESSID, keep_alive: KEEP_ROTATED }]);
		expect(events.at(-1)).toMatch(/^write /);
	});

	it('writes a rotated keep_alive before following a redirect, and sends the new value on the next hop', async () => {
		const { client, session, events, fake } = setup((_c, i) =>
			i === 0 ? redirect('/progress', 302, [['set-cookie', `keep_alive=${KEEP_ROTATED}; Path=/`]]) : html('ok'),
		);
		await client.getAuthed('/account', session);
		expect(events).toEqual([
			'fetch#0 GET /account',
			`write ${JSON.stringify({ '__Host-PHPSESSID': SESSID, keep_alive: KEEP_ROTATED })}`,
			'fetch#1 GET /progress',
		]);
		expect(fake.calls[1].headers.get('cookie')).toContain(`keep_alive=${KEEP_ROTATED}`);
		expect(session.reads).toBe(2);
	});

	it('writes Set-Cookie before throwing SignedOutError', async () => {
		const { client, session, events } = setup(() =>
			redirect('/about', 302, [['set-cookie', 'keep_alive=deleted; expires=Thu, 01-Jan-1970 00:00:01 GMT; Max-Age=0; path=/']]),
		);
		await expect(client.getAuthed('/progress', session)).rejects.toBeInstanceOf(SignedOutError);
		expect(session.writes).toEqual([{ '__Host-PHPSESSID': SESSID }]);
		expect(events.at(-1)).toMatch(/^write /);
	});

	it.each([
		['Max-Age=0', 'keep_alive=x; Max-Age=0; Path=/'],
		['negative Max-Age', 'keep_alive=x; Max-Age=-1'],
		['past Expires', 'keep_alive=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
		['empty value', 'keep_alive=; Path=/'],
	])('removes a deleted cookie (%s)', async (_name, header) => {
		const { client, session } = setup(() => html('ok', { headers: [['set-cookie', header]] }));
		await client.getAuthed('/progress', session);
		expect(session.writes).toEqual([{ '__Host-PHPSESSID': SESSID }]);
	});

	it('writes undefined when no cookies remain', async () => {
		const { client, session } = setup(() =>
			html('ok', {
				headers: [
					['set-cookie', '__Host-PHPSESSID=deleted; Max-Age=0; Path=/; Secure'],
					['set-cookie', 'keep_alive=; Max-Age=0'],
				],
			}),
		);
		await client.getAuthed('/progress', session);
		expect(session.writes).toEqual([undefined]);
	});

	it('does not write when nothing changed', async () => {
		const { client, session } = setup(() => html('ok', { headers: [['set-cookie', `keep_alive=${KEEP}; Path=/`]] }));
		await client.getAuthed('/progress', session);
		expect(session.writes).toHaveLength(0);
	});

	it('ignores Set-Cookie for other names', async () => {
		const { client, session } = setup(() => html('ok', { headers: [['set-cookie', 'PHPSESSID=zzz; Path=/']] }));
		await client.getAuthed('/progress', session);
		expect(session.writes).toHaveLength(0);
	});
});

describe('PeClient postAuthed', () => {
	it('sends Origin, Referer and the urlencoded body', async () => {
		const { client, fake, session } = setup(() => html('Sorry, but the answer you gave appears to be incorrect.'));
		const res = await client.postAuthed('/problem=5', { guess_5: ANSWER, csrf_token: CSRF }, session);
		const c = fake.calls[0];
		expect(c.method).toBe('POST');
		expect(c.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
		expect(c.headers.get('origin')).toBe('https://projecteuler.net');
		expect(c.headers.get('referer')).toBe('https://projecteuler.net/problem=5');
		expect(c.headers.get('cookie')).toBe(`__Host-PHPSESSID=${SESSID}; keep_alive=${KEEP}`);
		expect(c.body).toBe(new URLSearchParams({ guess_5: ANSWER, csrf_token: CSRF }).toString());
		expect(res.status).toBe(200);
	});

	it.each([301, 302, 303, 307, 308])('follows a %i after a POST as a GET with no body', async (status) => {
		const { client, fake, session } = setup((_c, i) => (i === 0 ? redirect('/problem=5', status) : html('page')));
		const res = await client.postAuthed('/problem=5', { guess_5: ANSWER, csrf_token: CSRF }, session);
		expect(res.body).toBe('page');
		expect(fake.calls).toHaveLength(2);
		expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
		const second = fake.calls[1];
		expect(second.method).toBe('GET');
		expect(second.body).toBeUndefined();
		expect(second.headers.has('content-type')).toBe(false);
		expect(second.headers.get('cookie')).toContain(SESSID);
	});
});

describe('PeClient getBytes', () => {
	it('returns bytes and content type', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
		const { client, fake } = setup(() => new Response(png, { headers: { 'content-type': 'image/png' } }));
		const out = await client.getBytes('/resources/images/0015.png', 1024);
		expect(Array.from(out.bytes)).toEqual(Array.from(png));
		expect(out.contentType).toBe('image/png');
		expect(fake.calls[0].headers.has('cookie')).toBe(false);
	});

	it('rejects when Content-Length exceeds the cap', async () => {
		const { client } = setup(
			() => new Response(new Uint8Array(10), { headers: { 'content-type': 'image/png', 'content-length': '10' } }),
		);
		await expect(client.getBytes('/resources/images/big.png', 5)).rejects.toBeInstanceOf(NetworkError);
	});

	it('rejects while streaming as soon as the total exceeds the cap, and cancels the stream', async () => {
		let cancelled = false;
		let pulls = 0;
		const clock = new FakeClock();
		const fetchImpl = (async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					pull(c) {
						pulls++;
						c.enqueue(new Uint8Array(4));
					},
					cancel() {
						cancelled = true;
					},
				}),
				{ headers: { 'content-type': 'image/png' } },
			)) as typeof fetch;
		const client = new PeClient(fetchImpl, clock.now, clock.sleep);
		await expect(client.getBytes('/resources/images/endless.png', 10)).rejects.toBeInstanceOf(NetworkError);
		expect(cancelled).toBe(true);
		expect(pulls).toBeLessThan(10);
	});

	it('rejects a non-200 final status', async () => {
		const { client } = setup(() => html('Not found', { status: 404 }));
		await expect(client.getBytes('/resources/images/missing.png', 1024)).rejects.toBeInstanceOf(NetworkError);
	});
});

describe('PeClient timeout', () => {
	it('aborts when fetch does not answer within REQUEST_TIMEOUT_MS', async () => {
		let clockRef: FakeClock | undefined;
		const { client, fake, clock } = setup(
			(call) =>
				new Promise<Response>((_resolve, reject) => {
					call.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
					void clockRef!.sleep(10 * REQUEST_TIMEOUT_MS); // a very slow server
				}),
		);
		clockRef = clock;
		const t0 = clock.now();
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(NetworkError);
		expect(fake.calls[0].signal?.aborted).toBe(true);
		expect(clock.now() - t0).toBe(REQUEST_TIMEOUT_MS);
	});

	it('aborts when the body never finishes', async () => {
		let cancelled = false;
		const clock = new FakeClock();
		let signal: AbortSignal | undefined;
		const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
			signal = init?.signal ?? undefined;
			return new Response(
				new ReadableStream<Uint8Array>({
					start(c) {
						c.enqueue(new TextEncoder().encode('partial'));
					},
					cancel() {
						cancelled = true;
					},
				}),
			);
		}) as typeof fetch;
		const client = new PeClient(fetchImpl, clock.now, clock.sleep);
		const t0 = clock.now();
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(NetworkError);
		expect(signal?.aborted).toBe(true);
		expect(cancelled).toBe(true);
		expect(clock.now() - t0).toBe(REQUEST_TIMEOUT_MS);
	});
});

describe('PeClient logging', () => {
	it('logs one line per hop with method, path, status and time, and never a secret', async () => {
		const { client, logs, session } = setup((call, i) => {
			if (i === 0) {
				return redirect(`/problem=5?csrf_token=${CSRF}`, 303, [
					['set-cookie', `keep_alive=${KEEP_ROTATED}; Path=/`],
				]);
			}
			return html(`<input name="csrf_token" value="${CSRF}"> ${call.headers.get('cookie')}`);
		});
		await client.postAuthed('/problem=5', { guess_5: ANSWER, csrf_token: CSRF }, session);
		expect(logs).toHaveLength(2);
		expect(logs[0]).toMatch(/^POST \/problem=5 303 \d+ms$/);
		expect(logs[1]).toMatch(/^GET \/problem=5 200 \d+ms$/);
		assertNoSecrets(logs);
	});

	it('logs failures without secrets', async () => {
		const { client, logs, session } = setup((_c, i) => {
			if (i === 0) {
				return redirect('/about', 302, [['set-cookie', `keep_alive=${KEEP_ROTATED}`]]);
			}
			throw new TypeError(`boom ${SESSID}`);
		});
		await expect(client.getAuthed('/progress', session)).rejects.toBeInstanceOf(SignedOutError);
		await expect(client.getAuthed('/progress', session)).rejects.toBeInstanceOf(NetworkError);
		await expect(client.getPublic('/minimal=1')).rejects.toBeInstanceOf(NetworkError);
		expect(logs.length).toBe(3);
		expect(logs[1]).toMatch(/^GET \/progress ERR \d+ms$/);
		assertNoSecrets(logs);
	});

	it('does not leak secrets through error messages', async () => {
		const { client, session } = setup(() => {
			throw new TypeError(`fetch failed ${SESSID} ${KEEP}`);
		});
		const err = await client.getAuthed('/progress', session).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(NetworkError);
		assertNoSecrets([String((err as Error).message)]);
	});
});
