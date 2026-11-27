// Builds the problem webview's HTML document (PLAN.md 6.4 "Webview"). Pure; no `vscode`.
// The page is inert: no scripts, no `command:` links, and a CSP that allows only local styles,
// fonts and images served from the webview's own resource origin.
import { attributionLine, problemUrl } from '../constants';
import { escapeHtml } from './sanitize';

export interface PageInput {
	id: number;
	/** Problem title; empty when the list is unavailable (the heading is then `Problem N`). */
	title: string;
	/** Already sanitised and maths-rendered problem body. */
	bodyHtml: string;
	/** `webview.cspSource`. */
	cspSource: string;
	/** webview URI string of media/katex/katex.min.css */
	katexCssUri: string;
}

export interface MessagePageInput {
	title: string;
	message: string;
	/** `webview.cspSource`. */
	cspSource: string;
}

/** The webview Content-Security-Policy. Nothing more permissive: no scripts, no `https:`, no `data:`. */
export function contentSecurityPolicy(cspSource: string): string {
	const src = escapeHtml(cspSource);
	return `default-src 'none'; img-src ${src}; font-src ${src}; style-src ${src} 'unsafe-inline'`;
}

const STYLE = `
body {
	font-family: var(--vscode-font-family);
	font-size: var(--vscode-font-size);
	color: var(--vscode-foreground);
	background-color: var(--vscode-editor-background);
	line-height: 1.5;
	max-width: 52em;
	padding: 0 1.25em 2em;
}
h1 {
	font-size: 1.4em;
	font-weight: 600;
	border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-descriptionForeground));
	padding-bottom: 0.3em;
}
a { color: var(--vscode-textLink-foreground); }
a:hover, a:active { color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground)); }
img { max-width: 100%; height: auto; }
.center { text-align: center; }
img.center, div.center { display: block; margin-left: auto; margin-right: auto; }
.monospace, code, pre { font-family: var(--vscode-editor-font-family); }
pre {
	background-color: var(--vscode-textCodeBlock-background);
	padding: 0.5em 0.75em;
	overflow-x: auto;
}
blockquote {
	background-color: var(--vscode-textBlockQuote-background);
	border-left: 4px solid var(--vscode-textBlockQuote-border);
	margin: 0.75em 0;
	padding: 0.25em 0.75em;
}
table { border-collapse: collapse; }
th, td { border: 1px solid var(--vscode-descriptionForeground); padding: 0.2em 0.5em; }
hr { border: 0; border-top: 1px solid var(--vscode-descriptionForeground); }
.katex-display { overflow-x: auto; overflow-y: hidden; }
footer {
	margin-top: 2em;
	padding-top: 0.5em;
	border-top: 1px solid var(--vscode-panel-border, var(--vscode-descriptionForeground));
	color: var(--vscode-descriptionForeground);
	font-size: 0.9em;
}
.message { color: var(--vscode-descriptionForeground); }
body.vscode-dark img.dark_img,
body.vscode-high-contrast:not(.vscode-high-contrast-light) img.dark_img {
	filter: invert(1) hue-rotate(180deg);
}
`;

function documentShell(title: string, cspSource: string, extraHead: string, body: string): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(cspSource)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
${extraHead}<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

/** Full HTML document with the CSP, title, body, attribution line and problem link. */
export function buildProblemPage(input: PageInput): string {
	const label = input.title.trim() === '' ? `Problem ${input.id}` : problemLabel(input.id, input.title);
	const url = problemUrl(input.id);
	const body = `<h1>${escapeHtml(label)}</h1>
<main>
${input.bodyHtml}
</main>
<footer>
<p>${escapeHtml(attributionLine(input.id))}</p>
<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>
</footer>`;
	const head = `<link rel="stylesheet" href="${escapeHtml(input.katexCssUri)}">\n`;
	return documentShell(label, input.cspSource, head, body);
}

/** Loading and error states: a heading and one line of escaped text, same CSP. */
export function buildMessagePage(input: MessagePageInput): string {
	const body = `<h1>${escapeHtml(input.title)}</h1>
<p class="message">${escapeHtml(input.message)}</p>`;
	return documentShell(input.title, input.cspSource, '', body);
}

/** Tab title, e.g. `15 · Lattice Paths`. */
export function problemLabel(id: number, title: string): string {
	return `${id} · ${title}`;
}
