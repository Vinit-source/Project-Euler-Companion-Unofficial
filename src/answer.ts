// Answer normalisation (PLAN.md 6.4 "Submit" step 2). No `vscode`.
import { ANSWER_MAX_LENGTH } from './constants';

const THOUSANDS_RE = /^-?\d{1,3}(,\d{3})+$/;
// C0/C1 control characters (including tab, CR, LF) and the Unicode line/paragraph separators.
const CONTROL_RE = /[\p{Cc}\u2028\u2029]/u;

/**
 * Trims the answer and removes thousands separators from a plain grouped number (`233,168` →
 * `233168`). Anything else, such as `1,2,3`, is kept as written. Leading and trailing whitespace,
 * including a trailing newline from a paste, is removed before the checks.
 */
export function normaliseAnswer(raw: string): { ok: true; value: string } | { ok: false; reason: string } {
	let value = raw.trim();
	if (value === '') {
		return { ok: false, reason: 'The answer is empty.' };
	}
	if (CONTROL_RE.test(value)) {
		return { ok: false, reason: 'The answer contains a line break or another control character.' };
	}
	if (THOUSANDS_RE.test(value)) {
		value = value.replace(/,/g, '');
	}
	if (value.length > ANSWER_MAX_LENGTH) {
		return {
			ok: false,
			reason: `The answer is ${value.length} characters long; the site accepts at most ${ANSWER_MAX_LENGTH}.`,
		};
	}
	return { ok: true, value };
}
