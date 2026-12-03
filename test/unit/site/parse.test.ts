import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	classifySubmitResult,
	describeProblemPage,
	isSignedIn,
	parseMinimalProblem,
	parseProblemList,
	parseProblemPage,
	parseProgress,
	parseSignOutToken,
} from '../../../src/site/parse';
import { NotFoundError, PageChangedError } from '../../../src/site/errors';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');

const UNATTENDED =
	'<div style="display:none">The page has been left unattended for too long and that link/button is no longer active. Please refresh the page.</div>';
const SIGN_OUT = '<form class="csrf_form" method="post" action="sign_out"><input type="hidden" name="csrf_token" value="FAKE_TOKEN_123"></form>';

describe('parseProblemList', () => {
	const real = fixture('minimal-problems.txt');

	it('parses the real list', () => {
		const rows = parseProblemList(real);
		expect(rows).toHaveLength(1020);
		expect(rows[0]).toEqual({ id: 1, title: 'Multiples of 3 or 5', published: '2001-10-05 17:00:00', solvedBy: expect.any(Number) });
		expect(rows[0].solvedBy).toBeGreaterThan(0);
		expect(rows[rows.length - 1].id).toBe(1020);
		expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 1020 }, (_, i) => i + 1));
	});

	it('parses the same list with LF endings, trailing whitespace and trailing blank lines', () => {
		const lf = real.replace(/\r\n/g, '\n');
		expect(parseProblemList(lf)).toHaveLength(1020);
		expect(parseProblemList(lf.replace(/\n/g, '  \n') + '\n\n\r\n')).toHaveLength(1020);
	});

	it('rejoins a title that contains ##', () => {
		const text = 'ID##Title##Published##Solved By\n7##A##B##2001-01-01 00:00:00##5\n';
		expect(parseProblemList(text)).toEqual([{ id: 7, title: 'A##B', published: '2001-01-01 00:00:00', solvedBy: 5 }]);
	});

	it.each([
		['wrong header', real.replace('Solved By', 'Solvers')],
		['missing header', real.split('\r\n').slice(1).join('\r\n')],
		['HTML page', '<!DOCTYPE html><html></html>'],
		['empty', ''],
		['header only', 'ID##Title##Published##Solved By\r\n'],
	])('throws PageChangedError for %s', (_name, text) => {
		expect(() => parseProblemList(text)).toThrow(PageChangedError);
	});

	it.each([
		['too few parts', '1##Title##844439'],
		['non-numeric id', 'x##Title##2001-10-05 17:00:00##1'],
		['non-numeric solvedBy', '1##Title##2001-10-05 17:00:00##many'],
		['bad date', '1##Title##yesterday##1'],
		['empty title', '1####2001-10-05 17:00:00##1'],
		['duplicate id', '1##A##2001-10-05 17:00:00##1\n1##B##2001-10-05 17:00:00##1'],
		['blank line in the middle', '1##A##2001-10-05 17:00:00##1\n\n2##B##2001-10-05 17:00:00##1'],
	])('throws PageChangedError for a malformed row: %s', (_name, body) => {
		expect(() => parseProblemList(`ID##Title##Published##Solved By\n${body}\n`)).toThrow(PageChangedError);
	});
});

describe('parseMinimalProblem', () => {
	it('returns the fragment for real problems', () => {
		expect(parseMinimalProblem(fixture('minimal-1.txt'))).toMatch(/^<p>If we list all the natural numbers/);
		expect(parseMinimalProblem(fixture('minimal-6.txt'))).toContain('$$');
		expect(parseMinimalProblem(fixture('minimal-15.txt'))).toContain('resources/images/0015.png');
		expect(parseMinimalProblem(fixture('minimal-22.txt'))).toContain('resources/documents/0022_names.txt');
	});

	it('throws NotFoundError for minimal=1021', () => {
		expect(() => parseMinimalProblem(fixture('minimal-1021.txt'))).toThrow(NotFoundError);
		expect(() => parseMinimalProblem('  Data for that problem cannot be found\r\n')).toThrow(NotFoundError);
	});

	it.each([
		['<!DOCTYPE html>', '<!DOCTYPE html>\n<html lang="en"><head><title>Project Euler</title></head><body></body></html>'],
		['lower-case doctype after whitespace', '\n  <!doctype html><html></html>'],
		['empty', ''],
		['whitespace only', ' \r\n '],
	])('throws PageChangedError for %s', (_name, text) => {
		expect(() => parseMinimalProblem(text)).toThrow(PageChangedError);
	});
});

describe('isSignedIn / parseSignOutToken', () => {
	it('finds the sign-out form on signed-in fixtures', () => {
		for (const name of ['problem-open.html', 'problem-solved.html', 'submit-correct.html', 'progress.html']) {
			expect(isSignedIn(fixture(name)), name).toBe(true);
			expect(parseSignOutToken(fixture(name)), name).toBe('FAKE_SIGNOUT_TOKEN_123');
		}
	});

	it('takes the sign-out token, not the answer form token', () => {
		expect(parseSignOutToken(fixture('problem-open.html'))).toBe('FAKE_SIGNOUT_TOKEN_123');
	});

	it('reports signed out on the signed-out fixture', () => {
		expect(isSignedIn(fixture('signed-out.html'))).toBe(false);
		expect(parseSignOutToken(fixture('signed-out.html'))).toBeUndefined();
	});

	it.each([
		['reordered, single quotes', `<form action='sign_out' method='post' class='csrf_form'><input value='FAKE_TOKEN_123' name='csrf_token' type='hidden'></form>`],
		['unquoted, upper case', `<FORM METHOD=POST ACTION=sign_out CLASS=csrf_form><INPUT TYPE=HIDDEN NAME=csrf_token VALUE=FAKE_TOKEN_123></FORM>`],
		['extra class and whitespace', `<form  class="nav csrf_form"\n method="post"\n action="sign_out" ><div><input type="hidden" name="csrf_token" value="FAKE_TOKEN_123" /></div></form>`],
	])('detects the form by attributes: %s', (_name, html) => {
		expect(isSignedIn(html)).toBe(true);
		expect(parseSignOutToken(html)).toBe('FAKE_TOKEN_123');
	});

	it.each([
		['GET form', SIGN_OUT.replace('method="post"', 'method="get"')],
		['other action', SIGN_OUT.replace('sign_out', 'sign_in')],
		['no csrf_form class', SIGN_OUT.replace('csrf_form', 'other')],
		['empty token', SIGN_OUT.replace('FAKE_TOKEN_123', '')],
		['token outside the form', '<form class="csrf_form" method="post" action="sign_out"></form><input type="hidden" name="csrf_token" value="FAKE_TOKEN_123">'],
		['only mentioned in text', '<p>&lt;form class="csrf_form" method="post" action="sign_out"&gt;</p>'],
	])('is not fooled by %s', (_name, html) => {
		expect(isSignedIn(html)).toBe(false);
		expect(parseSignOutToken(html)).toBeUndefined();
	});
});

describe('parseProblemPage', () => {
	it('returns open with the answer form field and token', () => {
		expect(parseProblemPage(fixture('problem-open.html'), 5)).toEqual({
			kind: 'open',
			field: 'guess_5',
			csrfToken: 'FAKE_ANSWER_TOKEN_456',
		});
	});

	it('returns solved without exposing the answer', () => {
		const result = parseProblemPage(fixture('problem-solved.html'), 1);
		expect(result).toEqual({ kind: 'solved' });
		expect(JSON.stringify(result)).not.toContain('PLACEHOLDER');
	});

	it('returns signedOut without the sign-out form', () => {
		expect(parseProblemPage(fixture('signed-out.html'), 5)).toEqual({ kind: 'signedOut' });
		// An answer form alone does not make a page signed in.
		const noSignOut = fixture('problem-open.html').replace('action="sign_out"', 'action="elsewhere"');
		expect(parseProblemPage(noSignOut, 5)).toEqual({ kind: 'signedOut' });
	});

	it('returns unknown for a form belonging to another problem', () => {
		expect(parseProblemPage(fixture('problem-open.html'), 6)).toEqual({ kind: 'unknown' });
		expect(parseProblemPage(fixture('problem-open.html'), 50)).toEqual({ kind: 'unknown' });
	});

	it('returns noAnswerForm for a signed-in page with neither form nor solved marker', () => {
		expect(parseProblemPage(fixture('submit-unattended-only.html'), 1)).toEqual({ kind: 'noAnswerForm' });
		expect(parseProblemPage(fixture('progress.html'), 1)).toEqual({ kind: 'noAnswerForm' });
	});

	it('returns unknown when the answer form has no csrf token or the wrong field', () => {
		const open = fixture('problem-open.html');
		expect(parseProblemPage(open.replace('value="FAKE_ANSWER_TOKEN_456"', 'value=""'), 5)).toEqual({ kind: 'unknown' });
		expect(parseProblemPage(open.replace('name="guess_5"', 'name="guess_6"'), 5)).toEqual({ kind: 'unknown' });
		expect(parseProblemPage(open.replace('method="post" action="problem=5"', 'method="get" action="problem=5"'), 5)).toEqual({ kind: 'unknown' });
	});

	it('returns unknown when the solved marker and an answer form both appear', () => {
		const both = fixture('problem-open.html').replace('</form>\n</div>', '</form>\n<div>Completed on Thu, 26 Nov 2026, 22:17</div>\n</div>');
		expect(both).toContain('Completed on');
		expect(parseProblemPage(both, 5)).toEqual({ kind: 'unknown' });
	});
});

describe('classifySubmitResult', () => {
	it('returns correct when phrase and image agree', () => {
		expect(classifySubmitResult(fixture('submit-correct.html'), 1)).toBe('correct');
	});

	it('returns wrong when phrase and image agree', () => {
		expect(classifySubmitResult(fixture('submit-wrong.html'), 1)).toBe('wrong');
	});

	it('returns unknown when phrase and image disagree', () => {
		expect(classifySubmitResult(fixture('submit-disagree.html'), 1)).toBe('unknown');
	});

	it('returns unknown for a page with only the hidden unattended sentence', () => {
		expect(classifySubmitResult(fixture('submit-unattended-only.html'), 1)).toBe('unknown');
		expect(classifySubmitResult(UNATTENDED, 1)).toBe('unknown');
	});

	it('returns unknown for the correct page under another problem id', () => {
		expect(classifySubmitResult(fixture('submit-correct.html'), 2)).toBe('unknown');
		expect(classifySubmitResult(fixture('submit-correct.html'), 11)).toBe('unknown');
		const p21 = fixture('submit-correct.html').replace('problem 1 is correct', 'problem 21 is correct');
		expect(classifySubmitResult(p21, 1)).toBe('unknown');
		expect(classifySubmitResult(p21, 21)).toBe('correct');
	});

	it('returns unknown with only one of phrase and image', () => {
		const correct = fixture('submit-correct.html');
		const wrong = fixture('submit-wrong.html');
		expect(classifySubmitResult(correct.replace(/<img[^>]*>/, ''), 1)).toBe('unknown');
		expect(classifySubmitResult(correct.replace('Congratulations', 'Hello'), 1)).toBe('unknown');
		expect(classifySubmitResult(wrong.replace(/<img[^>]*>/, ''), 1)).toBe('unknown');
		expect(classifySubmitResult(wrong.replace('Sorry, but', 'Well,'), 1)).toBe('unknown');
	});

	it('returns unknown when both outcomes appear', () => {
		const both = fixture('submit-correct.html').replace(
			'</div>\n</div>',
			'<img src="/images/clipart/answer_wrong.png" alt="Wrong"><p>Sorry, but the answer you gave appears to be incorrect.</p></div>\n</div>',
		);
		expect(classifySubmitResult(both, 1)).toBe('unknown');
	});

	it('needs the image as a real img src, not text that mentions it', () => {
		const html = `${SIGN_OUT}<p>Congratulations, the answer you gave to problem 1 is correct.</p><p>/images/clipart/answer_correct.png</p>`;
		expect(classifySubmitResult(html, 1)).toBe('unknown');
	});

	it('matches the phrase across line breaks and inline tags', () => {
		const html = `<img alt="Correct" src="/images/clipart/answer_correct.png"><p>Congratulations, the answer you gave\n to <b>problem 1</b> is correct.</p>`;
		expect(classifySubmitResult(html, 1)).toBe('correct');
	});
});

describe('parseProgress', () => {
	const progress = fixture('progress.html');

	it('counts grid_0..grid_N and ignores grid_levels', () => {
		expect(progress).toContain('id="grid_levels" class="grid problems_solved_table"');
		expect(parseProgress(progress)).toEqual({ solved: [1, 7, 15], total: 20 });
	});

	it('handles cells with no t_N class', () => {
		expect(progress).toContain('<td class="tooltip four_digit problem_unsolved ">');
		const solved20 = progress
			.replace('Solved 3 out of 20', 'Solved 4 out of 20')
			.replace('<td class="tooltip four_digit problem_unsolved "><a href="problem=20">', '<td class="tooltip four_digit problem_solved "><a href="problem=20">');
		expect(parseProgress(solved20)).toEqual({ solved: [1, 7, 15, 20], total: 20 });
	});

	it('throws when the solved count disagrees with the heading', () => {
		expect(() => parseProgress(fixture('progress-count-mismatch.html'))).toThrow(PageChangedError);
	});

	it('throws when the total disagrees with the heading', () => {
		expect(() => parseProgress(progress.replace('out of 20 problems', 'out of 21 problems'))).toThrow(PageChangedError);
		const fewer = progress.replace(/<td class="tooltip problem_unsolved t_\d"><a href="problem=2">.*?<\/td>/, '');
		expect(fewer).not.toBe(progress);
		expect(() => parseProgress(fewer)).toThrow(PageChangedError);
	});

	it('reads the count from the heading, not other text', () => {
		const extra = progress.replace('<h3>Problems Solved</h3>', '<p>Solved 2 out of 10 problems</p><h3>Problems Solved</h3>');
		expect(parseProgress(extra)).toEqual({ solved: [1, 7, 15], total: 20 });
		const prose = progress.replace(/<h2 id="progress_heading">(.*?)<\/h2>/, '<div>$1</div>');
		expect(parseProgress(prose)).toEqual({ solved: [1, 7, 15], total: 20 });
	});

	it('throws when the heading is missing', () => {
		expect(() => parseProgress(progress.replace('Solved 3 out of 20 problems (15%)', 'Your progress'))).toThrow(PageChangedError);
	});

	it('throws when no grid tables are present', () => {
		expect(() => parseProgress(progress.replace(/id="grid_(\d)"/g, 'id="other_$1"'))).toThrow(PageChangedError);
	});

	it('throws when a solved cell has no problem link', () => {
		const noLink = progress.replace('<a href="problem=7">', '<a href="archives">');
		expect(() => parseProgress(noLink)).toThrow(PageChangedError);
	});

	it('throws on a signed-out page', () => {
		expect(() => parseProgress(fixture('signed-out.html'))).toThrow(PageChangedError);
	});

	it('does not put page content in the error message', () => {
		try {
			parseProgress(fixture('progress-count-mismatch.html'));
			expect.unreachable();
		} catch (e) {
			expect((e as Error).message).not.toContain('FAKE');
			expect((e as Error).message).not.toContain('<');
		}
	});
});

describe('parseProblemPage fails closed on unexpected form fields (review fix)', () => {
	const open = fixture('problem-open.html');
	const insertIntoForm = (extra: string) => open.replace('<input type="submit" value="Check">', `${extra}<input type="submit" value="Check">`);

	it('still reads the plain answer form as open', () => {
		expect(parseProblemPage(open, 5).kind).toBe('open');
	});
	it.each([
		['a CAPTCHA text box', '<input type="text" name="captcha" required>'],
		['a checkbox', '<input type="checkbox" name="confirm">'],
		['a select', '<select name="x"><option>1</option></select>'],
		['a textarea', '<textarea name="note"></textarea>'],
		['a named submit button', '<input type="submit" name="go" value="Go">'],
	])('returns unknown when the form also has %s', (_label, extra) => {
		expect(parseProblemPage(insertIntoForm(extra), 5)).toEqual({ kind: 'unknown' });
	});
});

describe('describeProblemPage (outline for an unrecognised page)', () => {
	it('lists forms, field names and markers but never a token or an answer', () => {
		for (const name of ['problem-open.html', 'problem-solved.html', 'submit-correct.html', 'signed-out.html']) {
			const html = fixture(name);
			const outline = describeProblemPage(html, 5).join('\n');
			expect(outline).not.toMatch(/FAKE_|TOKEN_\d|PLACEHOLDER/);
		}
		const open = describeProblemPage(fixture('problem-open.html'), 5).join('\n');
		expect(open).toMatch(/signed-in form yes/);
		expect(open).toMatch(/action=problem=5/);
		expect(open).toMatch(/input\[text\] guess_5/);
		expect(open).toMatch(/input\[hidden\] csrf_token/);
		const solved = describeProblemPage(fixture('problem-solved.html'), 5).join('\n');
		expect(solved).toMatch(/"Completed on" yes, "Answer:" yes/);
	});

	it('strips query strings and odd characters from actions and names', () => {
		const html = `${SIGN_OUT}<form method="post" action="problem=5?secret=abc#x"><input name="a b<c>" value="SECRETVALUE"></form>`;
		const outline = describeProblemPage(html, 5).join('\n');
		expect(outline).not.toMatch(/secret=abc|SECRETVALUE|FAKE_TOKEN_123|<c>/);
		expect(outline).toMatch(/action=problem=5 /);
	});
});
