// Pure parsers for every page in PLAN.md section 3. No `vscode`, no network.

export interface ProblemSummary {
	id: number;
	title: string;
	published: string;
	solvedBy: number;
}

/** Parses `GET /minimal=problems`. Throws PageChangedError on a bad header. */
export function parseProblemList(text: string): ProblemSummary[] {
	throw new Error('not implemented');
}

/** Returns the HTML fragment from `GET /minimal=N`. Throws NotFoundError / PageChangedError. */
export function parseMinimalProblem(text: string): string {
	throw new Error('not implemented');
}

/** True when the page holds the `sign_out` csrf form. */
export function isSignedIn(html: string): boolean {
	throw new Error('not implemented');
}

/** The csrf_token of the sign_out form, if present. */
export function parseSignOutToken(html: string): string | undefined {
	throw new Error('not implemented');
}

export type ProblemPage =
	| { kind: 'signedOut' }
	| { kind: 'solved' } // never returns the answer value
	| { kind: 'open'; field: string; csrfToken: string }
	| { kind: 'unknown' };

export function parseProblemPage(html: string, id: number): ProblemPage {
	throw new Error('not implemented');
}

export type SubmitResult = 'correct' | 'wrong' | 'unknown';

/** Needs the phrase AND the image to agree; otherwise `unknown`. */
export function classifySubmitResult(html: string, id: number): SubmitResult {
	throw new Error('not implemented');
}

/** Parses `GET /progress`. Ignores `grid_levels`. Throws PageChangedError on a count mismatch. */
export function parseProgress(html: string): { solved: number[]; total: number } {
	throw new Error('not implemented');
}
