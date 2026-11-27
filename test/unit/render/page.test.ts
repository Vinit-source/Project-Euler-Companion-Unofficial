import { describe, expect, it } from 'vitest';
import { buildMessagePage, buildProblemPage, problemLabel, type PageInput } from '../../../src/render/page';

const CSP_SOURCE = 'https://file+.vscode-resource.vscode-cdn.net';
const KATEX_CSS = 'https://file+.vscode-resource.vscode-cdn.net/ext/media/katex/katex.min.css';
const EXPECTED_CSP = `default-src 'none'; img-src ${CSP_SOURCE}; font-src ${CSP_SOURCE}; style-src ${CSP_SOURCE} 'unsafe-inline'`;

function input(over: Partial<PageInput> = {}): PageInput {
	return {
		id: 15,
		title: 'Lattice Paths',
		bodyHtml: '<p>Starting in the top left corner of a <span class="katex">2×2</span> grid.</p>',
		cspSource: CSP_SOURCE,
		katexCssUri: KATEX_CSS,
		...over,
	};
}

function cspOf(html: string): string | undefined {
	const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
	return m?.[1];
}

describe('buildProblemPage', () => {
	it('has exactly the planned CSP', () => {
		const html = buildProblemPage(input());
		expect(cspOf(html)).toBe(EXPECTED_CSP);
		expect(html.match(/Content-Security-Policy/g)).toHaveLength(1);
	});

	it('puts the CSP before the stylesheet link and the inline style', () => {
		const html = buildProblemPage(input());
		const csp = html.indexOf('Content-Security-Policy');
		const link = html.indexOf('<link rel="stylesheet"');
		const style = html.indexOf('<style>');
		expect(csp).toBeGreaterThan(-1);
		expect(link).toBeGreaterThan(csp);
		expect(style).toBeGreaterThan(csp);
		expect(html).toContain(`<link rel="stylesheet" href="${KATEX_CSS}">`);
	});

	it('contains no script and no command: links', () => {
		const html = buildProblemPage(input());
		expect(html).not.toMatch(/<script/i);
		expect(html).not.toMatch(/command:/i);
		expect(html).not.toMatch(/script-src|data:|https:;/);
	});

	it('shows a title containing markup as text', () => {
		const html = buildProblemPage(input({ title: '<b>Bold</b> & "q"', bodyHtml: '<p>plain</p>' }));
		expect(html).not.toContain('<b>');
		expect(html).toContain('<h1>15 · &lt;b&gt;Bold&lt;/b&gt; &amp; &quot;q&quot;</h1>');
		expect(html).toContain('<title>15 · &lt;b&gt;Bold&lt;/b&gt; &amp; &quot;q&quot;</title>');
	});

	it('uses Problem N as the heading when the title is empty', () => {
		const html = buildProblemPage(input({ title: '' }));
		expect(html).toContain('<h1>Problem 15</h1>');
	});

	it('has the attribution line and a link to the problem', () => {
		const html = buildProblemPage(input());
		expect(html).toContain('Problem 15 from Project Euler, CC BY-NC-SA 4.0');
		expect(html).toContain('href="https://projecteuler.net/problem=15"');
	});

	it('passes the body HTML through unchanged', () => {
		const body = '<p class="center"><img class="dark_img" src="x" alt="grid"></p>';
		const html = buildProblemPage(input({ bodyHtml: body }));
		expect(html).toContain(body);
	});

	it('escapes the stylesheet URI and the CSP source', () => {
		const html = buildProblemPage(input({ katexCssUri: 'a"><x', cspSource: 'b"><y' }));
		expect(html).toContain('href="a&quot;&gt;&lt;x"');
		expect(html).not.toContain('<x');
		expect(html).not.toContain('<y');
	});

	it('inverts dark_img images in dark themes', () => {
		const html = buildProblemPage(input());
		expect(html).toMatch(/body\.vscode-dark img\.dark_img[^{]*\{\s*filter: invert\(1\) hue-rotate\(180deg\);/);
		expect(html).toMatch(/body\.vscode-high-contrast:not\(\.vscode-high-contrast-light\) img\.dark_img/);
	});

	it('uses theme variables for colours and limits image width', () => {
		const html = buildProblemPage(input());
		expect(html).toContain('var(--vscode-foreground)');
		expect(html).toContain('var(--vscode-editor-background)');
		expect(html).toContain('var(--vscode-textLink-foreground)');
		expect(html).toMatch(/img \{ max-width: 100%;/);
		expect(html).toMatch(/\.monospace[^{]*\{ font-family: var\(--vscode-editor-font-family\)/);
		expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
	});
});

describe('buildMessagePage', () => {
	it('escapes its title and message and uses the same CSP', () => {
		const html = buildMessagePage({ title: 'Problem <1>', message: '<img src=x onerror=alert(1)>', cspSource: CSP_SOURCE });
		expect(cspOf(html)).toBe(EXPECTED_CSP);
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(html).toContain('<h1>Problem &lt;1&gt;</h1>');
		expect(html).not.toContain('<img');
		expect(html).not.toMatch(/<script/i);
	});
});

describe('problemLabel', () => {
	it('formats the tab title', () => {
		expect(problemLabel(15, 'Lattice Paths')).toBe('15 · Lattice Paths');
	});
});
