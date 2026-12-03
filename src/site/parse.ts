// Pure parsers for every page in PLAN.md section 3. No `vscode`, no network.
//
// Error messages never quote page content from signed-in pages: those pages carry csrf tokens and,
// on solved problems, the member's answer.
import { parse, type HTMLElement } from 'node-html-parser';
import { NotFoundError, PageChangedError } from './errors';

export interface ProblemSummary {
	id: number;
	title: string;
	published: string;
	solvedBy: number;
}

const LIST_HEADER = 'ID##Title##Published##Solved By';
const PUBLISHED_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const NOT_FOUND_TEXT = 'Data for that problem cannot be found';

/** Parses `GET /minimal=problems`. Throws PageChangedError on a bad header. */
export function parseProblemList(text: string): ProblemSummary[] {
	const lines = text.split(/\r?\n/).map((l) => l.trimEnd());
	while (lines.length > 0 && lines[lines.length - 1] === '') {
		lines.pop();
	}
	if (lines[0] !== LIST_HEADER) {
		throw new PageChangedError('Problem list header not recognised');
	}
	const rows: ProblemSummary[] = [];
	const seen = new Set<number>();
	for (let i = 1; i < lines.length; i++) {
		const bad = () => new PageChangedError(`Problem list line ${i + 1} not recognised`);
		const parts = lines[i].split('##');
		if (parts.length < 4) {
			throw bad();
		}
		const idText = parts[0];
		const solvedByText = parts[parts.length - 1];
		const published = parts[parts.length - 2];
		const title = parts.slice(1, -2).join('##');
		if (!/^\d+$/.test(idText) || !/^\d+$/.test(solvedByText) || !PUBLISHED_RE.test(published)) {
			throw bad();
		}
		const id = Number(idText);
		if (id < 1 || !Number.isSafeInteger(id) || seen.has(id) || title.trim() === '') {
			throw bad();
		}
		seen.add(id);
		rows.push({ id, title, published, solvedBy: Number(solvedByText) });
	}
	if (rows.length === 0) {
		throw new PageChangedError('Problem list is empty');
	}
	return rows;
}

/** Returns the HTML fragment from `GET /minimal=N`. Throws NotFoundError / PageChangedError. */
export function parseMinimalProblem(text: string): string {
	const trimmed = text.trim();
	if (trimmed === NOT_FOUND_TEXT) {
		throw new NotFoundError();
	}
	if (trimmed === '' || /^<!doctype/i.test(trimmed)) {
		throw new PageChangedError('Problem text not recognised');
	}
	return trimmed;
}

// ---------------------------------------------------------------------------------------------
// HTML helpers

function root(html: string): HTMLElement {
	return parse(html);
}

/** Visible-ish text with every run of whitespace collapsed to one space. */
function flatText(el: HTMLElement): string {
	return el.text.replace(/\s+/g, ' ');
}

function attr(el: HTMLElement, name: string): string {
	return (el.getAttribute(name) ?? '').trim();
}

function isPost(form: HTMLElement): boolean {
	return attr(form, 'method').toLowerCase() === 'post';
}

/** Value of the non-empty hidden `csrf_token` input inside `form`, if any. */
function hiddenCsrfToken(form: HTMLElement): string | undefined {
	for (const input of form.querySelectorAll('input')) {
		if (attr(input, 'type').toLowerCase() === 'hidden' && attr(input, 'name') === 'csrf_token') {
			const value = input.getAttribute('value') ?? '';
			if (value !== '') {
				return value;
			}
		}
	}
	return undefined;
}

/** The token of `<form class="csrf_form" method="post" action="sign_out">`, matched by attributes. */
function signOutToken(doc: HTMLElement): string | undefined {
	for (const form of doc.querySelectorAll('form')) {
		if (form.classList.contains('csrf_form') && isPost(form) && attr(form, 'action') === 'sign_out') {
			const token = hiddenCsrfToken(form);
			if (token !== undefined) {
				return token;
			}
		}
	}
	return undefined;
}

/** True when the page holds the `sign_out` csrf form. */
export function isSignedIn(html: string): boolean {
	return signOutToken(root(html)) !== undefined;
}

/** The csrf_token of the sign_out form, if present. */
export function parseSignOutToken(html: string): string | undefined {
	return signOutToken(root(html));
}

// ---------------------------------------------------------------------------------------------
// minimal=solved and minimal=connected (signed-in plain-text pages; formats observed 2026-11-27)

/** One `minimal=solved` line: the problem id and when it was solved, e.g. `7##2024-02-03 04:05:06`. */
const SOLVED_LINE = /^([1-9][0-9]{0,5})##[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/;
const MAX_CONNECTED_LENGTH = 64;

/**
 * The solved problem ids from `minimal=solved`, sorted. One line per solved problem, CRLF or LF,
 * an optional trailing line break. An empty body gives `[]`; it is also what a signed-out request
 * gets, so the caller must confirm the session (`isConnectedReply`) before trusting it. Anything
 * else (HTML, a line in another shape, a repeated id) throws PageChangedError: never a partial list.
 */
export function parseMinimalSolved(body: string): number[] {
	const lines = body.split(/\r?\n/);
	if (lines[lines.length - 1] === '') {
		lines.pop();
	}
	const ids = new Set<number>();
	for (const line of lines) {
		const m = SOLVED_LINE.exec(line);
		if (!m) {
			throw new PageChangedError('minimal=solved reply was not recognised');
		}
		const id = Number(m[1]);
		if (ids.has(id)) {
			throw new PageChangedError('minimal=solved reply repeats a problem');
		}
		ids.add(id);
	}
	return [...ids].sort((a, b) => a - b);
}

/**
 * True when a `minimal=connected` reply names a signed-in member: one short line with no markup.
 * A signed-out request gets an empty body. The name itself is never returned or logged.
 */
export function isConnectedReply(body: string): boolean {
	const name = body.replace(/\r?\n$/, '');
	return name.length > 0 && name.length <= MAX_CONNECTED_LENGTH && name.trim() === name && !/[\r\n<>]/.test(name);
}

// ---------------------------------------------------------------------------------------------
// Problem page

export type ProblemPage =
	| { kind: 'signedOut' }
	| { kind: 'solved' } // never returns the answer value
	| { kind: 'open'; field: string; csrfToken: string }
	/** Signed in, no answer form of any kind, no "Completed on": most likely solved; confirm elsewhere. */
	| { kind: 'noAnswerForm' }
	| { kind: 'unknown' };

const PROBLEM_ACTION_RE = /^\/?problem=\d+$/;

function hasGuessInput(form: HTMLElement): boolean {
	return form.querySelectorAll('input').some((i) => attr(i, 'name').startsWith('guess_'));
}

export function parseProblemPage(html: string, id: number): ProblemPage {
	const doc = root(html);
	if (signOutToken(doc) === undefined) {
		return { kind: 'signedOut' };
	}
	const forms = doc.querySelectorAll('form');
	// Any answer-looking form, for this problem or another.
	const anyAnswerForm = forms.some((f) => PROBLEM_ACTION_RE.test(attr(f, 'action')) || hasGuessInput(f));
	const completed = flatText(doc).includes('Completed on');

	const field = `guess_${id}`;
	const actions = new Set([`problem=${id}`, `/problem=${id}`]);
	const open: { field: string; csrfToken: string }[] = [];
	for (const form of forms) {
		if (!isPost(form) || !actions.has(attr(form, 'action'))) {
			continue;
		}
		const hasField = form.querySelectorAll('input').some((i) => attr(i, 'name') === field);
		const token = hiddenCsrfToken(form);
		// Fail closed: a form asking for anything beyond the answer, the token and an unnamed submit
		// button (a CAPTCHA, a confirmation box, …) is not one this extension may post.
		const onlyExpected = form.querySelectorAll('input, select, textarea').every((el) => {
			if ((el.rawTagName ?? '').toLowerCase() !== 'input') {
				return false;
			}
			const name = attr(el, 'name');
			const type = attr(el, 'type').toLowerCase();
			return name === field || name === 'csrf_token' || (type === 'submit' && name === '');
		});
		if (hasField && token !== undefined && onlyExpected) {
			open.push({ field, csrfToken: token });
		}
	}

	if (open.length === 1 && !completed) {
		return { kind: 'open', field: open[0].field, csrfToken: open[0].csrfToken };
	}
	if (!anyAnswerForm) {
		// The real solved page differs from the hand-written fixture (Task 10), so "Completed on"
		// is not relied on alone: a signed-in page with no answer form is reported as such, and
		// the caller confirms with minimal=solved before calling it solved.
		return completed ? { kind: 'solved' } : { kind: 'noAnswerForm' };
	}
	return { kind: 'unknown' };
}

// ---------------------------------------------------------------------------------------------
// Submit result

export type SubmitResult = 'correct' | 'wrong' | 'unknown';

const CORRECT_IMG = '/images/clipart/answer_correct.png';
const WRONG_IMG = '/images/clipart/answer_wrong.png';
const WRONG_PHRASE = 'Sorry, but the answer you gave appears to be incorrect';

/** Needs the phrase AND the image to agree; otherwise `unknown`. */
export function classifySubmitResult(html: string, id: number): SubmitResult {
	const doc = root(html);
	const text = flatText(doc);
	const srcs = new Set(doc.querySelectorAll('img').map((img) => attr(img, 'src')));

	const correctPhrase = text.includes(`Congratulations, the answer you gave to problem ${id} is correct`);
	const correctImg = srcs.has(CORRECT_IMG);
	const wrongPhrase = text.includes(WRONG_PHRASE);
	const wrongImg = srcs.has(WRONG_IMG);
	// Any "correct" phrase at all, even for another problem, counts as a conflicting signal.
	const anyCorrectPhrase = /Congratulations, the answer you gave to problem \d+ is correct/.test(text);

	if ((anyCorrectPhrase || correctImg) && (wrongPhrase || wrongImg)) {
		return 'unknown';
	}
	if (correctPhrase && correctImg) {
		return 'correct';
	}
	if (wrongPhrase && wrongImg) {
		return 'wrong';
	}
	return 'unknown';
}

// ---------------------------------------------------------------------------------------------
// Progress page

const GRID_ID_RE = /^grid_\d+$/;
const HEADING_RE = /Solved (\d[\d,]*) out of (\d[\d,]*) problems/;

/** Parses `GET /progress`. Ignores `grid_levels`. Throws PageChangedError on a count mismatch. */
export function parseProgress(html: string): { solved: number[]; total: number } {
	const doc = root(html);

	// Prefer a real heading element; fall back to the page text. The cell counts below cross-check it.
	const headings = doc.querySelectorAll('h1, h2, h3, h4, h5, h6').map(flatText);
	const m = [...headings, flatText(doc)].map((t) => HEADING_RE.exec(t)).find((x) => x !== null);
	if (!m) {
		throw new PageChangedError('Progress heading not found');
	}
	const headSolved = Number(m[1].replace(/,/g, ''));
	const headTotal = Number(m[2].replace(/,/g, ''));

	const grids = doc.querySelectorAll('table').filter((t) => GRID_ID_RE.test(attr(t, 'id')));
	if (grids.length === 0) {
		throw new PageChangedError('Progress grid not found');
	}

	const solved = new Set<number>();
	let cells = 0;
	for (const grid of grids) {
		for (const td of grid.querySelectorAll('td')) {
			const isSolved = td.classList.contains('problem_solved');
			const isUnsolved = td.classList.contains('problem_unsolved');
			if (!isSolved && !isUnsolved) {
				continue;
			}
			if (isSolved && isUnsolved) {
				throw new PageChangedError('Progress cell is both solved and unsolved');
			}
			cells++;
			if (isUnsolved) {
				continue;
			}
			const id = solvedCellId(td);
			if (id === undefined) {
				throw new PageChangedError('Solved progress cell has no problem link');
			}
			if (solved.has(id)) {
				throw new PageChangedError('Progress grid lists a problem twice');
			}
			solved.add(id);
		}
	}

	if (solved.size !== headSolved) {
		throw new PageChangedError('Solved count does not match the progress heading');
	}
	if (cells !== headTotal) {
		throw new PageChangedError('Problem count does not match the progress heading');
	}
	return { solved: [...solved].sort((a, b) => a - b), total: headTotal };
}

function solvedCellId(td: HTMLElement): number | undefined {
	for (const a of td.querySelectorAll('a')) {
		const m = /^\/?problem=(\d+)$/.exec(attr(a, 'href'));
		if (m) {
			const id = Number(m[1]);
			return id >= 1 && Number.isSafeInteger(id) ? id : undefined;
		}
	}
	return undefined;
}

/** Only these characters survive in a name or path shown by describeProblemPage. */
function safeToken(s: string): string {
	return s.replace(/[^A-Za-z0-9_\-=/.]/g, '?').slice(0, 40);
}

/**
 * A safe outline of a problem page that was not recognised, for the log: whether the signed-in
 * and solved markers are present, and each form's method, action path and field names and types.
 * It never includes any attribute value other than those, or any page text: no csrf_token value,
 * no answer, no username.
 */
export function describeProblemPage(html: string, id: number): string[] {
	const doc = root(html);
	const text = flatText(doc);
	const lines = [
		`problem ${id}: signed-in form ${signOutToken(doc) !== undefined ? 'yes' : 'no'}, ` +
			`"Completed on" ${text.includes('Completed on') ? 'yes' : 'no'}, ` +
			`"Answer:" ${text.includes('Answer:') ? 'yes' : 'no'}`,
	];
	const forms = doc.querySelectorAll('form');
	lines.push(`${forms.length} form(s)`);
	forms.forEach((form, i) => {
		const action = safeToken(attr(form, 'action').split(/[?#]/)[0]);
		const fields = form
			.querySelectorAll('input, select, textarea, button')
			.map((el) => {
				const tag = (el.rawTagName ?? '').toLowerCase();
				const type = safeToken(attr(el, 'type').toLowerCase());
				const name = safeToken(attr(el, 'name'));
				return `${tag}${type ? `[${type}]` : ''}${name ? ` ${name}` : ''}`;
			});
		lines.push(
			`form ${i + 1}: method=${safeToken(attr(form, 'method').toLowerCase()) || '-'} action=${action || '-'} ` +
				`class=${safeToken(attr(form, 'class')) || '-'} fields: ${fields.join(', ') || 'none'}`,
		);
	});
	return lines;
}
