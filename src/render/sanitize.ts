// Allowlist sanitiser and link/image rewriting (PLAN.md 6.4 "Sanitiser allowlist", "Problem text").
// No `vscode`.
import sanitizeHtml from 'sanitize-html';
import { HTMLElement, Node, NodeType, TextNode, parse } from 'node-html-parser';
import { isAllowedUrl, resolveSiteUrl } from '../site/urls';

export interface SanitizeOptions {
	/**
	 * Maps an absolute `https://projecteuler.net/...` image URL to the `src` to use in the webview
	 * (a `webview.asWebviewUri` string). Returns `undefined` when the image is not available; the
	 * image is then replaced by its `alt` text plus a link to the absolute URL.
	 */
	imageSrc(absoluteUrl: string): string | undefined;
}

const ALLOWED_TAGS = [
	'p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 'sub', 'sup', 'ul', 'ol', 'li', 'dl', 'dt',
	'dd', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'caption', 'h1',
	'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'img', 'hr',
];

const ALLOWED_CLASSES = ['center', 'dark_img', 'monospace'];

/**
 * Tags removed together with everything inside them (never unwrapped into text). This replaces
 * sanitize-html's default `nonTextTags`, so it repeats that list too.
 */
export const DROP_WITH_CONTENTS: readonly string[] = [
	'script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'frame', 'frameset', 'object',
	'embed', 'applet', 'svg', 'math', 'form', 'select', 'template', 'title', 'noembed', 'noframes',
	'xmp', 'plaintext', 'canvas', 'video', 'audio', 'head',
];
const DROP_SET = new Set(DROP_WITH_CONTENTS);

/** node-html-parser options: only the browser's raw-text elements are kept as raw text (not `pre`). */
const PARSE_OPTIONS = {
	comment: false,
	blockTextElements: { script: true, style: true, noscript: true, textarea: true, title: true, xmp: true },
	voidTag: { closingSlash: true },
};

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for use in HTML text or a double-quoted attribute value. */
export function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function tagOf(node: Node): string {
	return node instanceof HTMLElement ? (node.rawTagName ?? '').toLowerCase() : '';
}

/** Depth-first walk in document order that never enters the subtrees of `DROP_WITH_CONTENTS` tags. */
function walk(node: Node, visit: (n: Node) => void): void {
	for (const child of [...node.childNodes]) {
		if (child.nodeType === NodeType.ELEMENT_NODE && DROP_SET.has(tagOf(child))) {
			continue;
		}
		visit(child);
		if (child.nodeType === NodeType.ELEMENT_NODE) {
			walk(child, visit);
		}
	}
}

function elements(html: string, tag: string): HTMLElement[] {
	const out: HTMLElement[] = [];
	walk(parse(html, PARSE_OPTIONS), (n) => {
		if (n instanceof HTMLElement && tagOf(n) === tag) {
			out.push(n);
		}
	});
	return out;
}

/**
 * The site shows a word's explanation on hover: `<strong class="tooltip">evenly divisible<span
 * class="tooltiptext">divisible with no remainder</span></strong>`. Without the site's CSS the two
 * would run together, so the explanation is written after the word in parentheses:
 * `evenly divisible (divisible with no remainder)`. Runs before the allowlist pass, which then
 * treats the result like any other markup.
 */
export function inlineTooltips(html: string): string {
	const root = parse(html, PARSE_OPTIONS);
	let changed = false;
	walk(root, (n) => {
		if (n instanceof HTMLElement && n.classList.contains('tooltiptext')) {
			n.replaceWith(` (${n.innerHTML.trim()})`);
			changed = true;
		}
	});
	return changed ? root.toString() : html;
}

/**
 * Rewrites `<img>` elements: available images point at the webview URI, unavailable on-site images
 * become their alt text plus a link, anything else is removed. Returns the rewritten HTML and the
 * set of `src` values that were produced, which the final pass treats as the only allowed ones.
 */
function rewriteImages(html: string, opts: SanitizeOptions): { html: string; srcs: Set<string> } {
	const srcs = new Set<string>();
	const root = parse(html, PARSE_OPTIONS);
	walk(root, (n) => {
		if (!(n instanceof HTMLElement) || tagOf(n) !== 'img') {
			return;
		}
		const abs = resolveSiteUrl(n.getAttribute('src') ?? '');
		const alt = n.getAttribute('alt') ?? '';
		const webviewSrc = abs === undefined ? undefined : opts.imageSrc(abs);
		if (abs !== undefined && typeof webviewSrc === 'string' && webviewSrc !== '') {
			srcs.add(webviewSrc);
			n.setAttribute('src', webviewSrc); // other attributes (alt, class) are filtered by the final pass
		} else if (abs !== undefined) {
			const text = alt.trim() === '' ? '' : `${escapeHtml(alt)} `;
			n.replaceWith(`${text}<a href="${escapeHtml(abs)}">[image]</a>`);
		} else {
			n.remove();
		}
	});
	return { html: root.toString(), srcs };
}

/** Sanitises a problem's HTML fragment against the allowlist and rewrites links and images. */
export function sanitizeProblemHtml(html: string, opts: SanitizeOptions): string {
	const { html: rewritten, srcs } = rewriteImages(inlineTooltips(html), opts);
	// The final, authoritative pass: nothing reaches the output without going through this allowlist.
	return sanitizeHtml(rewritten, {
		allowedTags: ALLOWED_TAGS,
		allowedAttributes: {
			a: ['href'],
			img: ['src', 'alt'],
			td: ['colspan', 'rowspan'],
			th: ['colspan', 'rowspan'],
		},
		allowedClasses: { '*': ALLOWED_CLASSES },
		allowedStyles: {},
		allowedSchemes: ['https'],
		allowedSchemesByTag: {},
		allowedSchemesAppliedToAttributes: ['href', 'src'],
		allowProtocolRelative: false,
		disallowedTagsMode: 'discard',
		nonTextTags: [...DROP_WITH_CONTENTS],
		allowVulnerableTags: false,
		transformTags: {
			a: (tagName, attribs) => {
				const abs = resolveSiteUrl(attribs.href ?? '');
				if (abs === undefined || !isAllowedUrl(abs)) {
					return { tagName, attribs: {} };
				}
				const kept: Record<string, string> = { href: abs };
				if (attribs.class !== undefined) {
					kept.class = attribs.class;
				}
				return { tagName, attribs: kept };
			},
			img: (tagName, attribs) => {
				const src = attribs.src;
				if (src === undefined || !srcs.has(src)) {
					return { tagName, attribs: {} };
				}
				const kept: Record<string, string> = { src, alt: attribs.alt ?? '' };
				if (attribs.class !== undefined) {
					kept.class = attribs.class; // narrowed to the allowed classes by `allowedClasses`
				}
				return { tagName, attribs: kept };
			},
		},
		exclusiveFilter: (frame) => {
			if (frame.tag === 'a' && !frame.attribs.href) {
				return 'excludeTag'; // off-site or missing link: keep the inner text only
			}
			if (frame.tag === 'img' && !frame.attribs.src) {
				return true;
			}
			return false;
		},
	});
}

/** Absolute, allowed URLs of every `<img src>` in the fragment, de-duplicated, in document order. */
export function listImageUrls(html: string): string[] {
	const out = new Set<string>();
	for (const img of elements(html, 'img')) {
		const abs = resolveSiteUrl(img.getAttribute('src') ?? '');
		if (abs !== undefined) {
			out.add(abs);
		}
	}
	return [...out];
}

/** Absolute, allowed URLs of every `<a href>` pointing under `/resources/documents/`, de-duplicated. */
export function listDocumentUrls(html: string): string[] {
	const out = new Set<string>();
	for (const a of elements(html, 'a')) {
		const abs = resolveSiteUrl(a.getAttribute('href') ?? '');
		if (abs !== undefined && new URL(abs).pathname.startsWith('/resources/documents/')) {
			out.add(abs);
		}
	}
	return [...out];
}

/** Block tags that sit on their own lines, with a blank line before and after. */
const PARAGRAPH_TAGS = new Set([
	'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'blockquote', 'pre', 'table',
]);
/** Tags that start and end a line. */
const LINE_TAGS = new Set(['div', 'li', 'dt', 'dd', 'tr', 'caption', 'hr', 'thead', 'tbody']);
const CELL_TAGS = new Set(['td', 'th']);

/** The problem as plain text for a Solution File header: tags removed, entities decoded, TeX left as written. */
export function htmlToPlainText(html: string): string {
	let out = '';
	const newline = (): void => {
		out = out.replace(/[^\S\n]+$/, '');
		if (out !== '' && !out.endsWith('\n')) {
			out += '\n';
		}
	};
	const blankLine = (): void => {
		newline();
		if (out !== '' && !out.endsWith('\n\n')) {
			out += '\n';
		}
	};
	const emit = (node: Node, inPre: boolean): void => {
		for (const child of node.childNodes) {
			if (child instanceof TextNode) {
				const text = child.text; // entities decoded
				out += inPre ? text : text.replace(/\s+/g, ' ');
				continue;
			}
			if (!(child instanceof HTMLElement)) {
				continue;
			}
			const tag = tagOf(child);
			if (DROP_SET.has(tag)) {
				continue;
			}
			if (tag === 'br') {
				out += '\n';
				continue;
			}
			const boundary = PARAGRAPH_TAGS.has(tag) ? blankLine : LINE_TAGS.has(tag) ? newline : undefined;
			if (boundary) {
				boundary();
			} else if (CELL_TAGS.has(tag)) {
				out += ' ';
			}
			emit(child, inPre || tag === 'pre');
			if (boundary) {
				boundary();
			}
		}
	};
	emit(parse(inlineTooltips(html), PARSE_OPTIONS), false);

	const lines = out.split(/\r?\n/).map((line) => line.replace(/[^\S\n]+/g, ' ').trim());
	const kept: string[] = [];
	for (const line of lines) {
		if (line === '' && (kept.length === 0 || kept[kept.length - 1] === '')) {
			continue;
		}
		kept.push(line);
	}
	return kept.join('\n').trim();
}
