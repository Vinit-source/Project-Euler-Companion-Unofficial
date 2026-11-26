// PeClient: the only code that talks to the network (PLAN.md 6.4 "Requests"). No `vscode`.
//
// Every hop (each redirect counts) goes through one serial queue, at least REQUEST_GAP_MS after the
// previous hop finished. Redirects are followed by hand and every URL is checked with `isAllowedUrl`
// before anything is sent. Only the injected `now()` and `sleep()` are used for time.
import { COOKIE_NAMES, MAX_REDIRECTS, ORIGIN, REQUEST_GAP_MS, REQUEST_TIMEOUT_MS, USER_AGENT } from '../constants';
import type { CookieName } from '../constants';
import type { Logger } from '../log';
import { redact } from '../log';
import { ForbiddenHostError, NetworkError, SignedOutError } from './errors';
import { isAllowedUrl, siteUrl } from './urls';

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

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SIGNED_OUT_PATHS = new Set(['/about', '/sign_in']);
/** RFC 6265 cookie-octet: anything else is treated as absent rather than put in a header. */
const COOKIE_VALUE_RE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/;

type Method = 'GET' | 'POST';

interface HopRequest {
	method: Method;
	url: string;
	headers: Record<string, string>;
	body?: URLSearchParams;
	/** Set for `getBytes`: final status must be 200 and the body is capped. */
	maxBytes?: number;
}

interface HopResult {
	status: number;
	headers: Headers;
	/** Undefined for a redirect (its body is cancelled, not read). */
	body: Uint8Array | undefined;
	/** Resolved and checked redirect target, if this hop is a redirect. */
	location: URL | undefined;
}

interface Chain {
	final: HopResult;
	url: string;
}

const TIMED_OUT = Symbol('timedOut');

export class PeClient {
	private readonly fetchImpl: typeof fetch;
	private readonly now: () => number;
	private readonly sleep: (ms: number) => Promise<void>;
	private readonly log: Logger | undefined;
	private tail: Promise<void> = Promise.resolve();
	private lastEnd = -Infinity;

	constructor(fetchImpl: typeof fetch, now: () => number, sleep: (ms: number) => Promise<void>, log?: Logger) {
		this.fetchImpl = fetchImpl;
		this.now = now;
		this.sleep = sleep;
		this.log = log;
	}

	/** Never sends cookies. */
	async getPublic(path: string): Promise<PeResponse> {
		const chain = await this.run('GET', siteUrl(path), undefined, undefined);
		return toPeResponse(chain);
	}

	/** Never sends cookies. Rejects with NetworkError above `maxBytes`. */
	async getBytes(path: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
		const chain = await this.run('GET', siteUrl(path), undefined, undefined, maxBytes);
		return { bytes: chain.final.body ?? new Uint8Array(0), contentType: chain.final.headers.get('content-type') ?? '' };
	}

	async getAuthed(path: string, session: SessionAccess): Promise<PeResponse> {
		const chain = await this.run('GET', siteUrl(path), undefined, session);
		return toPeResponse(chain);
	}

	async postAuthed(path: string, form: Record<string, string>, session: SessionAccess): Promise<PeResponse> {
		const chain = await this.run('POST', siteUrl(path), form, session);
		return toPeResponse(chain);
	}

	/** Runs a request and follows up to MAX_REDIRECTS redirects by hand. */
	private async run(
		method: Method,
		startUrl: string,
		form: Record<string, string> | undefined,
		session: SessionAccess | undefined,
		maxBytes?: number,
	): Promise<Chain> {
		let url = startUrl;
		let currentMethod = method;
		let redirects = 0;
		for (;;) {
			const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
			let body: URLSearchParams | undefined;
			if (currentMethod === 'POST' && form) {
				body = new URLSearchParams(form);
				headers['Content-Type'] = 'application/x-www-form-urlencoded';
				headers['Origin'] = ORIGIN;
				headers['Referer'] = url;
			}
			const result = await this.hop({ method: currentMethod, url, headers, body, maxBytes }, session);
			if (!result.location) {
				return { final: result, url };
			}
			// Set-Cookie has already been applied and written by `hop`.
			if (session && SIGNED_OUT_PATHS.has(result.location.pathname)) {
				throw new SignedOutError();
			}
			if (redirects >= MAX_REDIRECTS) {
				throw new NetworkError('Too many redirects from Project Euler');
			}
			redirects++;
			url = result.location.href;
			// A POST body is never resent: one confirmation means exactly one POST.
			currentMethod = 'GET';
		}
	}

	/** Waits for the queue and the gap, then performs one hop. */
	private hop(req: HopRequest, session: SessionAccess | undefined): Promise<HopResult> {
		const p = this.tail.then(async () => {
			let wait: number;
			while ((wait = this.lastEnd + REQUEST_GAP_MS - this.now()) > 0) {
				await this.sleep(wait);
			}
			return this.perform(req, session);
		});
		this.tail = p.then(
			() => undefined,
			() => undefined,
		);
		return p;
	}

	private async perform(req: HopRequest, session: SessionAccess | undefined): Promise<HopResult> {
		if (!isAllowedUrl(req.url)) {
			throw new ForbiddenHostError();
		}
		let sent: Cookies | undefined;
		const headers = { ...req.headers };
		if (session) {
			sent = cleanCookies(await session.read());
			if (!sent) {
				throw new SignedOutError();
			}
			headers['Cookie'] = cookieHeader(sent);
		}

		const controller = new AbortController();
		const started = this.now();
		let response: Response | undefined;
		let status: number | undefined;
		try {
			const work = (async (): Promise<HopResult> => {
				const res = await this.fetchImpl(req.url, {
					method: req.method,
					headers,
					body: req.body,
					redirect: 'manual',
					signal: controller.signal,
				});
				response = res;
				status = res.status;
				return this.readHop(res, req, controller.signal);
			})();
			const outcome = await this.raceTimeout(work, controller);
			if (outcome === TIMED_OUT) {
				void response?.body?.cancel().catch(() => undefined);
				throw new NetworkError('Project Euler did not respond in time');
			}
			return outcome;
		} catch (err) {
			if (err instanceof NetworkError || err instanceof ForbiddenHostError || err instanceof SignedOutError) {
				throw err;
			}
			// Never copy the original message: it can carry the URL.
			throw new NetworkError();
		} finally {
			this.lastEnd = this.now();
			this.logHop(req.method, req.url, status, this.lastEnd - started);
			if (session && response) {
				await applySetCookie(sent, response.headers, session, this.now());
			}
		}
	}

	/** Reads (or cancels) the body of one hop's response. Runs inside the timeout. */
	private async readHop(res: Response, req: HopRequest, signal: AbortSignal): Promise<HopResult> {
		const locationHeader = res.headers.get('location');
		if (REDIRECT_STATUSES.has(res.status) && locationHeader !== null) {
			await cancelBody(res);
			let location: URL;
			try {
				location = new URL(locationHeader, req.url);
			} catch {
				throw new NetworkError('Project Euler sent an unreadable redirect');
			}
			if (!isAllowedUrl(location)) {
				throw new ForbiddenHostError();
			}
			return { status: res.status, headers: res.headers, body: undefined, location };
		}
		if (req.maxBytes !== undefined) {
			if (res.status !== 200) {
				await cancelBody(res);
				throw new NetworkError(`Download failed (HTTP ${res.status})`);
			}
			const declared = res.headers.get('content-length');
			if (declared !== null && Number(declared) > req.maxBytes) {
				await cancelBody(res);
				throw new NetworkError('Download is too large');
			}
		}
		const body = await readBody(res, req.maxBytes, signal);
		return { status: res.status, headers: res.headers, body, location: undefined };
	}

	private async raceTimeout<T>(work: Promise<T>, controller: AbortController): Promise<T | typeof TIMED_OUT> {
		let settled = false;
		work.catch(() => undefined);
		const timer = this.sleep(REQUEST_TIMEOUT_MS).then((): typeof TIMED_OUT => {
			if (!settled) {
				controller.abort();
			}
			return TIMED_OUT;
		});
		try {
			return await Promise.race([work, timer]);
		} finally {
			settled = true;
		}
	}

	private logHop(method: Method, url: string, status: number | undefined, ms: number): void {
		if (!this.log) {
			return;
		}
		let path = '?';
		try {
			path = new URL(url).pathname;
		} catch {
			// keep '?'
		}
		this.log(redact(`${method} ${path} ${status ?? 'ERR'} ${Math.round(ms)}ms`));
	}
}

function toPeResponse(chain: Chain): PeResponse {
	return {
		status: chain.final.status,
		url: chain.url,
		body: new TextDecoder('utf-8').decode(chain.final.body ?? new Uint8Array(0)),
		contentType: chain.final.headers.get('content-type') ?? '',
	};
}

async function cancelBody(res: Response): Promise<void> {
	try {
		await res.body?.cancel();
	} catch {
		// nothing to do
	}
}

/** Reads the whole body; with `maxBytes`, cancels and rejects as soon as the total exceeds it. */
async function readBody(res: Response, maxBytes: number | undefined, signal: AbortSignal): Promise<Uint8Array> {
	if (!res.body) {
		return new Uint8Array(0);
	}
	const reader = res.body.getReader();
	const onAbort = (): void => {
		reader.cancel().catch(() => undefined);
	};
	if (signal.aborted) {
		onAbort();
	}
	signal.addEventListener('abort', onAbort, { once: true });
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		total += value.byteLength;
		if (maxBytes !== undefined && total > maxBytes) {
			await reader.cancel().catch(() => undefined);
			throw new NetworkError('Download is too large');
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.byteLength;
	}
	return out;
}

/** Keeps only the allowed names with usable values; undefined when none remain. */
function cleanCookies(c: Cookies | undefined): Cookies | undefined {
	if (!c) {
		return undefined;
	}
	const out: Cookies = {};
	let any = false;
	for (const name of COOKIE_NAMES) {
		const v = c[name];
		if (typeof v === 'string' && COOKIE_VALUE_RE.test(v)) {
			out[name] = v;
			any = true;
		}
	}
	return any ? out : undefined;
}

function cookieHeader(c: Cookies): string {
	return COOKIE_NAMES.filter((n) => c[n] !== undefined)
		.map((n) => `${n}=${c[n]}`)
		.join('; ');
}

function isCookieName(name: string): name is CookieName {
	return (COOKIE_NAMES as readonly string[]).includes(name);
}

/** Applies Set-Cookie for the allowed names and writes the result if anything changed. */
async function applySetCookie(
	sent: Cookies | undefined,
	headers: Headers,
	session: SessionAccess,
	nowMs: number,
): Promise<void> {
	const next: Cookies = { ...(sent ?? {}) };
	let changed = false;
	for (const line of headers.getSetCookie()) {
		const parsed = parseSetCookie(line, nowMs);
		if (!parsed || !isCookieName(parsed.name)) {
			continue;
		}
		if (parsed.value === undefined) {
			if (next[parsed.name] !== undefined) {
				delete next[parsed.name];
				changed = true;
			}
		} else if (next[parsed.name] !== parsed.value) {
			next[parsed.name] = parsed.value;
			changed = true;
		}
	}
	if (!changed) {
		return;
	}
	const remaining = cleanCookies(next);
	await session.write(remaining ? { ...remaining } : undefined);
}

/** `value` undefined means the cookie is deleted. Returns undefined for a line that cannot be used. */
function parseSetCookie(line: string, nowMs: number): { name: string; value: string | undefined } | undefined {
	const parts = line.split(';');
	const pair = parts[0];
	const eq = pair.indexOf('=');
	if (eq <= 0) {
		return undefined;
	}
	const name = pair.slice(0, eq).trim();
	let value = pair.slice(eq + 1).trim();
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		value = value.slice(1, -1);
	}
	let maxAge: number | undefined;
	let expires: number | undefined;
	for (const attr of parts.slice(1)) {
		const i = attr.indexOf('=');
		const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
		const val = i < 0 ? '' : attr.slice(i + 1).trim();
		if (key === 'max-age' && /^-?\d+$/.test(val)) {
			maxAge = Number(val);
		} else if (key === 'expires') {
			const t = Date.parse(val);
			if (!Number.isNaN(t)) {
				expires = t;
			}
		}
	}
	let deleted = value === '';
	if (maxAge !== undefined) {
		deleted ||= maxAge <= 0;
	} else if (expires !== undefined) {
		deleted ||= expires <= nowMs;
	}
	if (!deleted && !COOKIE_VALUE_RE.test(value)) {
		return undefined;
	}
	return { name, value: deleted ? undefined : value };
}
