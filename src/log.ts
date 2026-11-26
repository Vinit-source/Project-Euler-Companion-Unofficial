// The single path to the log (PLAN.md section 6.4 "Logging"). No `vscode` import.
// Callers pass short descriptive lines: method, path, status, timing. `redact()` is applied to
// every line as a last line of defence against a secret slipping through.

export type Logger = (line: string) => void;

export const noopLogger: Logger = () => {};

const SECRET_PATTERNS: RegExp[] = [
	// cookie pairs and headers
	/(__Host-PHPSESSID|keep_alive|PHPSESSID)\s*=\s*[^;\s,]+/gi,
	/\b(cookie|set-cookie)\s*:\s*.*/gi,
	// form fields that can carry a token or an answer
	/\b(csrf_token|guess_\d+)\s*[=:]\s*[^&\s,;]+/gi,
	// query strings: the site paths we log never need one
	/\?[^\s]*/g,
];

export function redact(line: string): string {
	let out = String(line);
	for (const re of SECRET_PATTERNS) {
		out = out.replace(re, (m, name?: string) =>
			typeof name === 'string' && !m.startsWith('?') ? `${name}=[redacted]` : '?[redacted]',
		);
	}
	return out;
}

/** Wraps a raw sink so that everything written through it is redacted. */
export function makeLogger(sink: (line: string) => void): Logger {
	return (line: string) => sink(redact(line));
}
