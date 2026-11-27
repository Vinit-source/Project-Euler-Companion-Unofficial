// Development-only probe of the signed-in `minimal=` pages (Task 10). The Project Euler team
// pointed to `minimal=solved`, `minimal=profile` and `minimal=connected` as lighter than
// `/progress`, but their signed-in format is unknown. These helpers describe a reply's *shape*
// without its values, so the output can be logged and shared: letters, numbers and bit strings
// become `A{n}`, `N{n}` and `B{n}`; only punctuation and whitespace runs are shown as they are.

/** Paths probed, in order. */
export const PROBE_PATHS = ['/minimal=connected', '/minimal=solved', '/minimal=profile'] as const;

const MAX_SHAPE_LENGTH = 300;
const MAX_LINES = 6;
/** A digit run of only 0 and 1 at least this long is treated as a bit string. */
const MIN_BITS = 20;

/**
 * Shape of one line: `[A-Za-z]+` → `A{n}`, digit runs → `B{n}` (only 0/1, length ≥ MIN_BITS) or
 * `N{n}`, whitespace runs → `_{n}`, other non-ASCII → `U{n}`. Printable ASCII punctuation is kept,
 * except `{` and `}`, which become `P`. Cut to MAX_SHAPE_LENGTH.
 */
export function shapeOf(line: string): string {
	let out = '';
	for (const m of line.matchAll(/[A-Za-z]+|[0-9]+|\s+|[^\x00-\x7F]+|[\s\S]/g)) {
		const t = m[0];
		if (/^[A-Za-z]/.test(t)) {
			out += `A{${t.length}}`;
		} else if (/^[0-9]/.test(t)) {
			out += /^[01]+$/.test(t) && t.length >= MIN_BITS ? `B{${t.length}}` : `N{${t.length}}`;
		} else if (/^\s/.test(t)) {
			out += `_{${t.length}}`;
		} else if (/^[^\x00-\x7F]/.test(t)) {
			out += `U{${t.length}}`;
		} else if (t === '{' || t === '}' || /[\x00-\x1F\x7F]/.test(t)) {
			out += 'P';
		} else {
			out += t;
		}
		if (out.length > MAX_SHAPE_LENGTH) {
			return `${out.slice(0, MAX_SHAPE_LENGTH)}…`;
		}
	}
	return out;
}

/**
 * Value-free description of one reply. For each bit string found it reports its length, how many
 * bits are set, and whether every problem in `knownSolved` has its bit set when the string is read
 * 1-based (first bit = Problem 1) or 0-based (first bit = Problem 0). No ids are printed.
 */
export function describeMinimalReply(
	path: string,
	status: number,
	contentType: string,
	body: string,
	knownSolved: readonly number[],
): string[] {
	const isHtml = /<html|<!doctype/i.test(body.slice(0, 500));
	const lines = body.split(/\r?\n/);
	if (lines.length > 0 && lines[lines.length - 1] === '') {
		lines.pop();
	}
	const out = [
		`${path}: HTTP ${status}, ${contentType || 'no content type'}, ${body.length} characters, ` +
			`${lines.length} line(s), ${isHtml ? 'an HTML page' : 'not HTML'}`,
	];
	if (body.length === 0) {
		out.push('  (empty: the reply a signed-out request gets)');
		return out;
	}
	if (isHtml) {
		const signedIn = /<form[^>]*action="sign_out"/i.test(body);
		out.push(`  HTML page; sign-out form present: ${signedIn ? 'yes' : 'no'}. Not shaped.`);
		return out;
	}
	lines.slice(0, MAX_LINES).forEach((line, i) => out.push(`  line ${i + 1}: ${shapeOf(line)}`));
	if (lines.length > MAX_LINES) {
		out.push(`  … ${lines.length - MAX_LINES} more line(s)`);
	}
	for (const m of body.matchAll(/[0-9]+/g)) {
		const bits = m[0];
		if (!/^[01]+$/.test(bits) || bits.length < MIN_BITS) {
			continue;
		}
		const ones = [...bits].filter((c) => c === '1').length;
		const oneBased = knownSolved.length > 0 && knownSolved.every((id) => bits[id - 1] === '1');
		const zeroBased = knownSolved.length > 0 && knownSolved.every((id) => bits[id] === '1');
		out.push(
			`  bit string: ${bits.length} bits, ${ones} set; the ${knownSolved.length} problem(s) solved here ` +
				`all set if read 1-based: ${oneBased ? 'yes' : 'no'}, 0-based: ${zeroBased ? 'yes' : 'no'}`,
		);
	}
	return out;
}
