// Builds the problem webview's HTML document (PLAN.md 6.4 "Webview"). Pure; no `vscode`.

export interface PageInput {
	id: number;
	title: string;
	/** Already sanitised and maths-rendered problem body. */
	bodyHtml: string;
	/** `webview.cspSource`. */
	cspSource: string;
	/** webview URI string of media/katex/katex.min.css */
	katexCssUri: string;
}

/** Full HTML document with the CSP, title, body, attribution line and problem link. */
export function buildProblemPage(input: PageInput): string {
	throw new Error('not implemented');
}

/** Tab title, e.g. `15 · Lattice Paths`. */
export function problemLabel(id: number, title: string): string {
	return `${id} · ${title}`;
}
