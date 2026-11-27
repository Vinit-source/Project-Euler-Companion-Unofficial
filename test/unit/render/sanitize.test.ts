import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	htmlToPlainText,
	listDocumentUrls,
	listImageUrls,
	sanitizeProblemHtml,
	type SanitizeOptions,
} from '../../../src/render/sanitize';

const WEBVIEW = 'https://file+.vscode-resource.vscode-cdn.net/cache/';

/** imageSrc that maps every image to a fake webview URI and records what it was asked for. */
function available(): SanitizeOptions & { asked: string[] } {
	const asked: string[] = [];
	return {
		asked,
		imageSrc(abs: string) {
			asked.push(abs);
			return WEBVIEW + encodeURIComponent(abs);
		},
	};
}

const unavailable: SanitizeOptions = { imageSrc: () => undefined };

const clean = (html: string) => sanitizeProblemHtml(html, available());

describe('sanitizeProblemHtml: removals', () => {
	it('removes <script> with its contents', () => {
		const out = clean('<p>a</p><script>alert("x")</script><p>b</p>');
		expect(out).toBe('<p>a</p><p>b</p>');
	});

	it('removes onerror= and other on* attributes', () => {
		const out = clean('<p onclick="x()">t</p><img src="resources/images/a.png" onerror="alert(1)" alt="">');
		expect(out).not.toMatch(/onerror|onclick|alert/i);
		expect(out).toContain('<p>t</p>');
	});

	it('removes javascript: links but keeps their text', () => {
		const out = clean('<p><a href="javascript:alert(1)">click</a> <a href="JaVaScRiPt:alert(1)">two</a></p>');
		expect(out).toBe('<p>click two</p>');
	});

	it('removes <iframe> with its contents', () => {
		const out = clean('<p>a</p><iframe src="https://projecteuler.net/">inner</iframe>');
		expect(out).toBe('<p>a</p>');
	});

	it('removes <svg onload> with its contents', () => {
		const out = clean('<p>a</p><svg onload="alert(1)"><text>s</text><a href="/x">l</a></svg>');
		expect(out).toBe('<p>a</p>');
	});

	it('removes style= attributes and <style> elements', () => {
		const out = clean('<style>p{color:red}</style><p style="background:url(x)">t</p>');
		expect(out).toBe('<p>t</p>');
	});

	it('removes <form> with its contents', () => {
		const out = clean('<form action="https://projecteuler.net/x"><p>hi</p><input name="a"><button>go</button></form><p>after</p>');
		expect(out).toBe('<p>after</p>');
	});

	it.each(['object', 'textarea', 'select', 'template', 'math', 'noscript'])('removes <%s> with its contents', (tag) => {
		expect(clean(`<p>a</p><${tag}>secret</${tag}>`)).toBe('<p>a</p>');
	});

	it('removes a data: image', () => {
		const opts = available();
		const out = sanitizeProblemHtml('<p>x<img src="data:image/png;base64,AAAA" alt="pic"></p>', opts);
		expect(out).toBe('<p>x</p>');
		expect(opts.asked).toEqual([]);
	});

	it('removes ids, unknown attributes and unknown tags (keeping their text)', () => {
		const out = clean('<p id="p1" data-x="1" title="t"><marquee>m</marquee><font color="red">f</font></p>');
		expect(out).toBe('<p>mf</p>');
	});

	it('removes <embed> and <object> (void or not)', () => {
		expect(clean('<p>a<embed src="/x.swf"><object data="/y">fallback</object></p>')).toBe('<p>a</p>');
	});

	it('drops comments', () => {
		expect(clean('<p>a<!-- <script>x</script> -->b</p>')).toBe('<p>ab</p>');
	});

	it('keeps text escaped', () => {
		expect(clean('<p>a &lt; b &amp; c &gt; d</p>')).toBe('<p>a &lt; b &amp; c &gt; d</p>');
		expect(clean('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
	});
});

describe('sanitizeProblemHtml: allowlist', () => {
	it('keeps the allowed tags', () => {
		const html =
			'<div><p><b>b</b><strong>s</strong><i>i</i><em>e</em><u>u</u><sub>1</sub><sup>2</sup><span>x</span><br /></p>' +
			'<ul><li>l</li></ul><ol><li>o</li></ol><dl><dt>t</dt><dd>d</dd></dl><blockquote>q</blockquote>' +
			'<pre><code>c</code></pre><h1>1</h1><h2>2</h2><h3>3</h3><h4>4</h4><h5>5</h5><h6>6</h6><hr />' +
			'<table><caption>c</caption><thead><tr><th>h</th></tr></thead><tbody><tr><td>d</td></tr></tbody></table></div>';
		expect(clean(html)).toBe(html);
	});

	it('keeps only the allowed class values and drops an empty class attribute', () => {
		expect(clean('<div class="center dark_img evil">x</div>')).toBe('<div class="center dark_img">x</div>');
		expect(clean('<span class="monospace">x</span>')).toBe('<span class="monospace">x</span>');
		expect(clean('<p class="evil other">x</p>')).toBe('<p>x</p>');
	});

	it('keeps colspan and rowspan on cells only', () => {
		const out = clean('<table><tr><td colspan="2" rowspan="3" width="9">a</td><th colspan="2">b</th></tr></table>');
		expect(out).toBe('<table><tr><td colspan="2" rowspan="3">a</td><th colspan="2">b</th></tr></table>');
		expect(clean('<p colspan="2">x</p>')).toBe('<p>x</p>');
	});
});

describe('sanitizeProblemHtml: links', () => {
	it('rewrites a relative document link to an absolute https://projecteuler.net URL', () => {
		const out = clean('<p>Using <a href="resources/documents/0022_names.txt">names.txt</a></p>');
		expect(out).toBe('<p>Using <a href="https://projecteuler.net/resources/documents/0022_names.txt">names.txt</a></p>');
	});

	it('rewrites root-relative and absolute site links', () => {
		expect(clean('<a href="/problem=3">p</a>')).toBe('<a href="https://projecteuler.net/problem=3">p</a>');
		expect(clean('<a href="https://projecteuler.net/about">p</a>')).toBe('<a href="https://projecteuler.net/about">p</a>');
	});

	it.each([
		['other host', 'https://example.com/x'],
		['http', 'http://projecteuler.net/x'],
		['protocol-relative', '//example.com/x'],
		['look-alike host', 'https://projecteuler.net.evil.com/'],
		['userinfo', 'https://user@projecteuler.net/'],
		['data', 'data:text/html,<script>alert(1)</script>'],
		['vbscript', 'vbscript:x'],
		['empty', ''],
	])('turns an off-site link (%s) into plain text', (_name, href) => {
		const out = clean(`<p>see <a href="${href}">this</a>.</p>`);
		expect(out).toBe('<p>see this.</p>');
	});

	it('turns a link without href into plain text', () => {
		expect(clean('<p><a name="x">anchor</a></p>')).toBe('<p>anchor</p>');
	});

	it('does not let a webview URI through as a link', () => {
		expect(clean(`<a href="${WEBVIEW}x">w</a>`)).toBe('w');
	});
});

describe('sanitizeProblemHtml: images', () => {
	it('points an available relative image at the value from imageSrc, keeping alt and allowed classes', () => {
		const opts = available();
		const out = sanitizeProblemHtml(
			'<div class="center"><img src="resources/images/0015.png?1678992052" class="dark_img evil" alt="grid" width="5"></div>',
			opts,
		);
		const abs = 'https://projecteuler.net/resources/images/0015.png?1678992052';
		expect(opts.asked).toEqual([abs]);
		const expectedSrc = (WEBVIEW + encodeURIComponent(abs)).replace(/&/g, '&amp;');
		expect(out).toBe(`<div class="center"><img src="${expectedSrc}" alt="grid" class="dark_img" /></div>`);
	});

	it('handles upper-case tags and attributes', () => {
		const out = clean('<IMG SRC="resources/images/a.png" ALT="A">');
		expect(out).toContain(`src="${WEBVIEW}`);
		expect(out).toContain('alt="A"');
	});

	it('replaces an unavailable image with its alt text and a link to the absolute URL', () => {
		const out = sanitizeProblemHtml('<p><img src="resources/images/0015.png" alt="a 2&times;2 grid"></p>', unavailable);
		expect(out).toBe('<p>a 2×2 grid <a href="https://projecteuler.net/resources/images/0015.png">[image]</a></p>');
	});

	it('escapes the alt text of an unavailable image exactly once', () => {
		const out = sanitizeProblemHtml('<img src="/i.png" alt="a &amp; b &lt;script&gt;">', unavailable);
		expect(out).toBe('a &amp; b &lt;script&gt; <a href="https://projecteuler.net/i.png">[image]</a>');
	});

	it('gives an unavailable image with empty alt just the link', () => {
		const out = sanitizeProblemHtml('<img src="resources/images/x.png" alt="">', unavailable);
		expect(out).toBe('<a href="https://projecteuler.net/resources/images/x.png">[image]</a>');
	});

	it('drops off-site images entirely without asking imageSrc', () => {
		const opts = available();
		const out = sanitizeProblemHtml('<p>a<img src="https://example.com/t.png" alt="track">b<img src="http://projecteuler.net/x.png">c</p>', opts);
		expect(out).toBe('<p>abc</p>');
		expect(opts.asked).toEqual([]);
	});

	it('drops an image whose src was not produced by imageSrc', () => {
		const out = sanitizeProblemHtml('<img src="/x.png">', { imageSrc: () => 'javascript:alert(1)' });
		expect(out).toBe('');
	});

	it('does not rewrite images hidden in removed elements', () => {
		const opts = available();
		const out = sanitizeProblemHtml('<form><img src="/a.png"></form><textarea><img src="/b.png"></textarea>', opts);
		expect(out).toBe('');
		expect(opts.asked).toEqual([]);
	});

	it('rewrites images inside <pre>', () => {
		const out = clean('<pre><img src="/a.png" alt=""></pre>');
		expect(out).toMatch(/^<pre><img src="https:\/\/file\+\.vscode-resource/);
	});
});

describe('listImageUrls', () => {
	it('lists absolute allowed image URLs, de-duplicated, in document order', () => {
		const html =
			'<img src="resources/images/b.png?1"><p><img src="/a.png"></p><img src="resources/images/b.png?1">' +
			'<img src="https://example.com/x.png"><img src="data:image/png;base64,AA"><img alt="no src">';
		expect(listImageUrls(html)).toEqual([
			'https://projecteuler.net/resources/images/b.png?1',
			'https://projecteuler.net/a.png',
		]);
	});

	it('ignores images inside removed elements', () => {
		expect(listImageUrls('<script><img src="/s.png"></script><svg><img src="/v.png"></svg><img src="/ok.png">')).toEqual([
			'https://projecteuler.net/ok.png',
		]);
	});
	it('lists the same URLs that sanitizeProblemHtml asks imageSrc for', () => {
		const html =
			'<p><img src="/a.png?x=1&amp;y=2" alt=""><IMG SRC="resources/images/b.png"></p><img src="/a.png?x=1&amp;y=2">' +
			'<form><img src="/f.png"></form><img src="https://example.com/z.png">';
		const opts = available();
		sanitizeProblemHtml(html, opts);
		expect([...new Set(opts.asked)]).toEqual(listImageUrls(html));
		expect(listImageUrls(html)).toEqual([
			'https://projecteuler.net/a.png?x=1&y=2',
			'https://projecteuler.net/resources/images/b.png',
		]);
	});
});

describe('listDocumentUrls', () => {
	it('lists only links under /resources/documents/, de-duplicated, in document order', () => {
		const html =
			'<a href="resources/documents/0022_names.txt">n</a><a href="/problem=1">p</a>' +
			'<a href="resources/documents/0042_words.txt">w</a><a href="https://projecteuler.net/resources/documents/0022_names.txt">again</a>' +
			'<a href="https://example.com/resources/documents/evil.txt">e</a><a href="resources/images/x.png">i</a>';
		expect(listDocumentUrls(html)).toEqual([
			'https://projecteuler.net/resources/documents/0022_names.txt',
			'https://projecteuler.net/resources/documents/0042_words.txt',
		]);
	});
});

describe('htmlToPlainText', () => {
	it('keeps TeX exactly as written, with entities decoded', () => {
		expect(htmlToPlainText('<p>If $a &lt; b$ then $$\\sum_{k=1}^n k$$ holds.</p>')).toBe(
			'If $a < b$ then $$\\sum_{k=1}^n k$$ holds.',
		);
	});

	it('turns blocks and breaks into lines, with at most one blank line in a row', () => {
		const html = '<p>First   para\n  continues.</p>\n\n<p>Second<br>line two</p><ul><li>one</li><li>two</li></ul><div>d</div><h2>Head</h2>';
		expect(htmlToPlainText(html)).toBe('First para continues.\n\nSecond\nline two\n\none\ntwo\n\nd\n\nHead');
	});

	it('puts table rows on separate lines', () => {
		expect(htmlToPlainText('<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>')).toBe('1 2\n3 4');
	});

	it('decodes entities and drops tags and script contents', () => {
		expect(htmlToPlainText('<p>A &amp; B&nbsp;&times; <b>bold</b> <a href="x">link</a></p><script>bad()</script>')).toBe(
			'A & B × bold link',
		);
	});

	it('trims and returns an empty string for empty input', () => {
		expect(htmlToPlainText('  <p> </p>  ')).toBe('');
	});
});

describe('saved fixtures (read-only)', () => {
	const fixture = (name: string) => new URL(`../../fixtures/${name}`, import.meta.url);

	it.skipIf(!existsSync(fixture('minimal-15.txt')))('rewrites the image in minimal-15', () => {
		const html = readFileSync(fixture('minimal-15.txt'), 'utf8');
		const urls = listImageUrls(html);
		expect(urls).toHaveLength(1);
		expect(urls[0]).toMatch(/^https:\/\/projecteuler\.net\/resources\/images\/0015\.png/);
		const out = sanitizeProblemHtml(html, available());
		expect(out).toContain(`src="${WEBVIEW}`);
		expect(out).toContain('class="dark_img"');
		expect(out).toContain('$2 \\times 2$');
	});

	it.skipIf(!existsSync(fixture('minimal-22.txt')))('rewrites the document link in minimal-22', () => {
		const html = readFileSync(fixture('minimal-22.txt'), 'utf8');
		expect(listDocumentUrls(html)).toEqual(['https://projecteuler.net/resources/documents/0022_names.txt']);
		expect(sanitizeProblemHtml(html, available())).toContain(
			'<a href="https://projecteuler.net/resources/documents/0022_names.txt">names.txt</a>',
		);
	});
});

describe('tooltips (the site explains a word on hover)', () => {
	const PROBLEM_5 = readFileSync(new URL('../../fixtures/minimal-5.txt', import.meta.url), 'utf8');

	it('the problem tab shows the explanation after the word, in parentheses', () => {
		const html = clean(PROBLEM_5);
		expect(html).toContain('<strong>evenly divisible (divisible with no remainder)</strong> by all');
		expect(html).not.toContain('tooltip');
	});

	it('the Solution File header does the same', () => {
		expect(htmlToPlainText(PROBLEM_5)).toContain(
			'number that is evenly divisible (divisible with no remainder) by all of the numbers',
		);
	});

	it('keeps markup inside the explanation through the allowlist, and strips what is not allowed', () => {
		const html = clean('<b class="tooltip">x<span class="tooltiptext">a <i>b</i><script>c</script></span></b>');
		expect(html).toBe('<b>x (a <i>b</i>)</b>');
	});

	it('leaves text without tooltips unchanged', () => {
		expect(htmlToPlainText('<p>plain <strong>text</strong></p>')).toBe('plain text');
	});
});
