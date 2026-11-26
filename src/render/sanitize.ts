// Allowlist sanitiser and link/image rewriting (PLAN.md 6.4 "Sanitiser allowlist", "Problem text").
// No `vscode`.

export interface SanitizeOptions {
	/**
	 * Maps an absolute `https://projecteuler.net/...` image URL to the `src` to use in the webview
	 * (a `webview.asWebviewUri` string). Returns `undefined` when the image is not available; the
	 * image is then replaced by its `alt` text plus a link to the absolute URL.
	 */
	imageSrc(absoluteUrl: string): string | undefined;
}

/** Sanitises a problem's HTML fragment against the allowlist and rewrites links and images. */
export function sanitizeProblemHtml(html: string, opts: SanitizeOptions): string {
	throw new Error('not implemented');
}

/** Absolute, allowed URLs of every `<img src>` in the fragment, de-duplicated, in document order. */
export function listImageUrls(html: string): string[] {
	throw new Error('not implemented');
}

/** Absolute, allowed URLs of every `<a href>` pointing under `/resources/documents/`, de-duplicated. */
export function listDocumentUrls(html: string): string[] {
	throw new Error('not implemented');
}

/** The problem as plain text for a Solution File header: tags removed, entities decoded, TeX left as written. */
export function htmlToPlainText(html: string): string {
	throw new Error('not implemented');
}
