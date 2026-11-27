import { describe, expect, it } from 'vitest';
import { normaliseAnswer } from '../../src/answer';

// Values here are formatting examples only. `233,168` is the one example the plan itself gives.

describe('normaliseAnswer', () => {
	it.each([
		['233,168', '233168'],
		[' 42 ', '42'],
		['1,2,3', '1,2,3'],
		['-1,234', '-1234'],
		['1,234,567', '1234567'],
		['12,34', '12,34'],
		['1234,567', '1234,567'],
		['0.5', '0.5'],
		['42\n', '42'],
		['\t 7/9 \r\n', '7/9'],
		['x'.repeat(30), 'x'.repeat(30)],
	])('accepts %j as %j', (raw, value) => {
		expect(normaliseAnswer(raw)).toEqual({ ok: true, value });
	});

	it.each([
		['empty', ''],
		['whitespace only', '  \n\t '],
	])('rejects %s', (_name, raw) => {
		const r = normaliseAnswer(raw);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.reason).toMatch(/empty/i);
	});

	it('rejects 31 characters', () => {
		const r = normaliseAnswer('x'.repeat(31));
		expect(r.ok).toBe(false);
		expect(!r.ok && r.reason).toMatch(/30/);
	});

	it('measures the length after removing thousands separators', () => {
		// 30 digits written with separators is 39 characters, but 30 once normalised.
		const grouped = '123,' + '456,'.repeat(8) + '789';
		expect(grouped.replace(/,/g, '')).toHaveLength(30);
		expect(normaliseAnswer(grouped)).toEqual({ ok: true, value: grouped.replace(/,/g, '') });
	});

	it.each([
		['newline inside', '4\n2'],
		['carriage return inside', '4\r2'],
		['tab inside', '4\t2'],
		['NUL', '4\u00002'],
		['DEL', '4\u007f2'],
		['line separator', '4\u20282'],
	])('rejects a control character: %s', (_name, raw) => {
		const r = normaliseAnswer(raw);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.reason).toMatch(/control character|line break/i);
	});
});

describe('normaliseAnswer: only printable ASCII is sent (review fix)', () => {
	it.each([
		['zero-width space', '1234​'],
		['right-to-left override', '12‮34'],
		['left-to-right isolate', '⁦1234'],
		['word joiner', '12⁠34'],
		['soft hyphen', '12­34'],
		['mid-string BOM', '12﻿34'],
		['tag character', '1234\u{E0041}'],
		['non-ASCII digit', '١٢٣'],
	])('rejects a %s', (_label, raw) => {
		const r = normaliseAnswer(raw);
		expect(r.ok).toBe(false);
	});

	it('still accepts ordinary punctuation and letters', () => {
		expect(normaliseAnswer('-1.5e3/x_y')).toEqual({ ok: true, value: '-1.5e3/x_y' });
	});
});
