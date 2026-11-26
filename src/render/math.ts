// `$…$` and `$$…$$` to static KaTeX HTML (PLAN.md 6.4 "Maths"). No `vscode`.

/** Renders TeX found in text nodes of already-sanitised HTML. Attributes are never touched. */
export function renderMath(sanitizedHtml: string): string {
	throw new Error('not implemented');
}
