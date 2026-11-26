// `$…$` and `$$…$$` to static KaTeX HTML (PLAN.md 6.4 "Maths"). No `vscode`.
import katex from 'katex';
import { HTMLElement, Node, TextNode, parse } from 'node-html-parser';


/** Elements whose text is never treated as maths. */
const NO_MATH_TAGS = new Set(['pre', 'code']);

const PARSE_OPTIONS = {
	comment: false,
	blockTextElements: { script: true, style: true, noscript: true, textarea: true, title: true, xmp: true },
};

/** Decodes HTML entities in an escaped text slice (no tags are parsed). */
function decodeEntities(raw: string): string {
	return new TextNode(raw).text;
}

function renderFormula(rawTex: string, displayMode: boolean, original: string): string {
	try {
		return katex.renderToString(decodeEntities(rawTex), { throwOnError: false, displayMode });
	} catch {
		// `original` is already-escaped HTML text, delimiters included.
		return original;
	}
}

/** Index of the next unescaped `delim` at or after `from`, or -1. A backslash escapes the next character. */
function findClosing(text: string, from: number, delim: string): number {
	for (let i = from; i < text.length; i++) {
		if (text[i] === '\\') {
			i++;
			continue;
		}
		if (text.startsWith(delim, i)) {
			return i;
		}
	}
	return -1;
}

/**
 * Replaces `$$…$$` and `$…$` in one escaped text node with KaTeX HTML. Text outside formulas is kept
 * as it was (still escaped); `\$` outside a formula becomes a literal `$`; an unmatched `$` stays.
 */
export function renderMathInText(raw: string): string {
	if (!raw.includes('$')) {
		return raw;
	}
	let out = '';
	let i = 0;
	while (i < raw.length) {
		const c = raw[i];
		if (c === '\\' && raw[i + 1] === '$') {
			out += '$';
			i += 2;
			continue;
		}
		if (c === '\\') {
			// Keep the backslash and whatever it escapes, so `\\$` cannot start a formula oddly.
			out += raw.slice(i, i + 2);
			i += 2;
			continue;
		}
		if (c !== '$') {
			out += c;
			i++;
			continue;
		}
		if (raw.startsWith('$$', i)) {
			const end = findClosing(raw, i + 2, '$$');
			if (end > i + 2) {
				out += renderFormula(raw.slice(i + 2, end), true, raw.slice(i, end + 2));
				i = end + 2;
				continue;
			}
			out += '$$';
			i += 2;
			continue;
		}
		const end = findClosing(raw, i + 1, '$');
		if (end > i + 1) {
			out += renderFormula(raw.slice(i + 1, end), false, raw.slice(i, end + 1));
			i = end + 1;
			continue;
		}
		out += '$';
		i++;
	}
	return out;
}

/** Collects text nodes outside `pre`/`code`, in document order. */
function collectText(node: Node, out: TextNode[]): void {
	for (const child of node.childNodes) {
		if (child instanceof TextNode) {
			out.push(child);
		} else if (child instanceof HTMLElement && !NO_MATH_TAGS.has((child.rawTagName ?? '').toLowerCase())) {
			collectText(child, out);
		}
	}
}

/** Renders TeX found in text nodes of already-sanitised HTML. Attributes are never touched. */
export function renderMath(sanitizedHtml: string): string {
	if (!sanitizedHtml.includes('$')) {
		return sanitizedHtml;
	}
	const texts: TextNode[] = [];
	collectText(parse(sanitizedHtml, PARSE_OPTIONS), texts);
	// Splice rendered text back into the original string by source range, so everything outside
	// the formulas (tags, attributes, other text) is kept byte for byte.
	let out = '';
	let pos = 0;
	for (const node of texts) {
		const [start, end] = node.range;
		if (start < pos || sanitizedHtml.slice(start, end) !== node.rawText) {
			continue; // range does not match the source: leave this text as it is
		}
		const rendered = renderMathInText(node.rawText);
		if (rendered !== node.rawText) {
			out += sanitizedHtml.slice(pos, start) + rendered;
			pos = end;
		}
	}
	return out + sanitizedHtml.slice(pos);
}
