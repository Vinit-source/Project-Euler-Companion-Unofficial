// URL builders and the single origin check (PLAN.md 6.4 "Requests", "Problem text"). No `vscode`.
import { ORIGIN, SITE_HOST } from '../constants';
import { ForbiddenHostError } from './errors';

/** True only for `https:` URLs whose host is exactly `projecteuler.net`, with no port, username or password. */
export function isAllowedUrl(url: string | URL): boolean {
	let u: URL;
	try {
		u = typeof url === 'string' ? new URL(url) : new URL(url.href);
	} catch {
		return false;
	}
	return (
		u.protocol === 'https:' &&
		u.hostname === SITE_HOST &&
		u.port === '' &&
		u.username === '' &&
		u.password === ''
	);
}

/**
 * Resolves a link from problem HTML (e.g. `resources/images/0015.png?1678992052`) against
 * `ORIGIN + "/"`. Returns the absolute URL string, or `undefined` if it does not pass `isAllowedUrl`.
 */
export function resolveSiteUrl(relative: string): string | undefined {
	const trimmed = relative.trim();
	if (trimmed === '') {
		return undefined;
	}
	let u: URL;
	try {
		u = new URL(trimmed, ORIGIN + '/');
	} catch {
		return undefined;
	}
	return isAllowedUrl(u) ? u.href : undefined;
}

/** Absolute URL for a site path such as `/minimal=1`. Throws ForbiddenHostError if it would leave the site. */
export function siteUrl(path: string): string {
	if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
		throw new ForbiddenHostError(`Not a site path: ${path.slice(0, 40)}`);
	}
	const u = new URL(path, ORIGIN + '/');
	if (!isAllowedUrl(u)) {
		throw new ForbiddenHostError();
	}
	return u.href;
}

export const paths = {
	problemList: '/minimal=problems',
	minimalProblem: (id: number) => `/minimal=${id}`,
	problem: (id: number) => `/problem=${id}`,
	progress: '/progress',
	minimalSolved: '/minimal=solved',
	minimalConnected: '/minimal=connected',
	about: '/about',
	signIn: '/sign_in',
	signOut: '/sign_out',
} as const;
