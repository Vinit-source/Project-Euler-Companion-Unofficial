import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderMath } from '../../../src/render/math';
import { sanitizeProblemHtml } from '../../../src/render/sanitize';

const katexCount = (html: string) => (html.match(/class="katex"/g) ?? []).length;

describe('renderMath', () => {
	it('renders $a &lt; b$ as maths, decoding the entity first', () => {
		const out = renderMath('<p>$a &lt; b$</p>');
		expect(out).toContain('class="katex"');
		expect(out).not.toContain('katex-error');
		expect(out).toContain('&lt;'); // the "<" is still escaped in KaTeX's output
		expect(out).not.toContain('$');
	});

	it('uses display mode for $$…$$ and inline mode for $…$', () => {
		const display = renderMath('<p>$$x^2$$</p>');
		expect(display).toContain('katex-display');
		const inline = renderMath('<p>$x^2$</p>');
		expect(inline).toContain('class="katex"');
		expect(inline).not.toContain('katex-display');
	});

	it('handles several formulas and keeps surrounding text escaped', () => {
		const out = renderMath('<p>A &amp; B: $x$ and $$y$$ &lt;end&gt;</p>');
		expect(katexCount(out)).toBe(2);
		expect(out).toMatch(/^<p>A &amp; B: <span class="katex">/);
		expect(out).toMatch(/ &lt;end&gt;<\/p>$/);
	});

	it('leaves a $ inside an attribute alone', () => {
		const html = sanitizeProblemHtml('<img src="/a.png" alt="$x$ costs $5$">', {
			imageSrc: () => 'https://file+.vscode-resource.vscode-cdn.net/a.png',
		});
		expect(html).toContain('alt="$x$ costs $5$"');
		expect(renderMath(html)).toBe(html);
	});

	it('leaves a $ inside an href alone while rendering the link text', () => {
		const out = renderMath('<a href="https://projecteuler.net/x?a=$y$">$z$</a>');
		expect(out).toMatch(/^<a href="https:\/\/projecteuler\.net\/x\?a=\$y\$"><span class="katex">/);
	});

	it('does not render inside <pre> or <code>', () => {
		const html = '<pre>$a$</pre><p><code>$b$</code></p><pre><code>$$c$$</code></pre>';
		expect(renderMath(html)).toBe(html);
	});

	it('falls back to the original TeX text for invalid TeX', () => {
		const out = renderMath('<p>$\\frac{1}{$</p>');
		expect(out).not.toContain('class="katex"');
		expect(out).toContain('\\frac{1}{');
	});

	it('shows an undefined command as its source text', () => {
		const out = renderMath('<p>$\\notacommand{x}$</p>');
		expect(out).toContain('\\notacommand{x}');
	});

	it('treats \\$ as a literal dollar and leaves an unmatched $ alone', () => {
		expect(renderMath('<p>costs \\$5 today</p>')).toBe('<p>costs $5 today</p>');
		expect(renderMath('<p>only one $ here</p>')).toBe('<p>only one $ here</p>');
		expect(renderMath('<p>open $$ display</p>')).toBe('<p>open $$ display</p>');
	});

	it('does not let \\$ close a formula', () => {
		const out = renderMath('<p>$\\$5 + x$</p>');
		expect(katexCount(out)).toBe(1);
		expect(out).not.toContain('katex-error');
	});

	it('does not treat an encoded &#36; as a delimiter', () => {
		expect(renderMath('<p>&#36;x&#36;</p>')).toBe('<p>&#36;x&#36;</p>');
	});

	it('returns HTML without formulas unchanged, including void elements', () => {
		const html = sanitizeProblemHtml(
			'<p>a<br>b $5 &amp; more</p><hr><img src="/i.png" class="dark_img" alt="&quot;q&quot;"><p>&lt;c&gt;</p>',
			{ imageSrc: () => 'https://file+.vscode-resource.vscode-cdn.net/i.png' },
		);
		expect(html).toContain('$');
		expect(renderMath(html)).toBe(html);
	});

	it('does not enable KaTeX trust (\\href and \\url stay inert)', () => {
		const out = renderMath('<p>$\\href{javascript:alert(1)}{x}$ $\\url{https://example.com}$</p>');
		expect(out).not.toMatch(/<a\s/);
		expect(out).not.toMatch(/href=/);
	});

	it.skipIf(!existsSync(new URL('../../fixtures/minimal-6.txt', import.meta.url)))('renders the formulas in minimal-6', () => {
		const html = readFileSync(new URL('../../fixtures/minimal-6.txt', import.meta.url), 'utf8');
		const out = renderMath(sanitizeProblemHtml(html, { imageSrc: () => undefined }));
		expect(out).toContain('katex-display');
		expect(out).not.toContain('katex-error');
		expect(out).not.toMatch(/\$/);
	});
});
