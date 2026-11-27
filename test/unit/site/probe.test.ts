import { describe, expect, it } from 'vitest';
import { describeMinimalReply, shapeOf } from '../../../src/site/probe';

describe('shapeOf', () => {
	it('replaces letters, numbers and bit strings with their lengths, keeping punctuation', () => {
		expect(shapeOf('someone##42##1100101010101010101010101')).toBe('A{7}##N{2}##B{25}');
	});

	it('treats a short 0/1 run as a number and escapes braces', () => {
		expect(shapeOf('{10}')).toBe('PN{2}P');
	});

	it('never contains a letter or digit from the input', () => {
		const s = shapeOf('Alice Smith, 2001-10-05: 9876543210');
		expect(s).not.toMatch(/Alice|Smith|2001|9876/);
		expect(s).toBe('A{5}_{1}A{5},_{1}N{4}-N{2}-N{2}:_{1}N{10}');
	});
});

describe('describeMinimalReply', () => {
	const bits = '11' + '0'.repeat(28);

	it('reports a bit string read 1-based against the problems solved here, without ids', () => {
		const lines = describeMinimalReply('/minimal=solved', 200, 'text/plain', `${bits}\n`, [1, 2]);
		expect(lines[0]).toContain('1 line(s)');
		expect(lines).toContain('  line 1: B{30}');
		expect(lines.at(-1)).toBe(
			'  bit string: 30 bits, 2 set; the 2 problem(s) solved here all set if read 1-based: yes, 0-based: no',
		);
	});

	it('says when the reply is empty', () => {
		expect(describeMinimalReply('/minimal=connected', 200, 'text/plain', '', [])[1]).toContain('empty');
	});

	it('does not shape an HTML page, only says whether it is signed in', () => {
		const html = '<!DOCTYPE html><html><form class="csrf_form" method="post" action="sign_out"></form></html>';
		const lines = describeMinimalReply('/minimal=profile', 200, 'text/html', html, []);
		expect(lines[1]).toBe('  HTML page; sign-out form present: yes. Not shaped.');
	});

	it('contains no value from the body', () => {
		const body = 'someuser##Spain##123##' + bits;
		expect(describeMinimalReply('/minimal=profile', 200, 'text/plain', body, [1]).join('\n')).not.toMatch(
			/someuser|Spain|123/,
		);
	});
});
