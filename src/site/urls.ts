// URL builders and the single origin check (PLAN.md 6.4 "Requests", "Problem text"). No `vscode`.

/** True only for `https:` URLs whose host is exactly `projecteuler.net`, with no port, username or password. */
export function isAllowedUrl(url: string | URL): boolean {
	throw new Error('not implemented');
}

/**
 * Resolves a link from problem HTML (e.g. `resources/images/0015.png?1678992052`) against
 * `ORIGIN + "/"`. Returns the absolute URL string, or `undefined` if it does not pass `isAllowedUrl`.
 */
export function resolveSiteUrl(relative: string): string | undefined {
	throw new Error('not implemented');
}

/** Absolute URL for a site path such as `/minimal=1`. Throws ForbiddenHostError if it would leave the site. */
export function siteUrl(path: string): string {
	throw new Error('not implemented');
}

export const paths = {
	problemList: '/minimal=problems',
	minimalProblem: (id: number) => `/minimal=${id}`,
	problem: (id: number) => `/problem=${id}`,
	progress: '/progress',
	about: '/about',
	signIn: '/sign_in',
	signOut: '/sign_out',
} as const;
