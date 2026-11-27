import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PageChangedError } from '../../../src/site/errors';
import { isConnectedReply, parseMinimalSolved } from '../../../src/site/parse';

const fixture = (name: string) => readFileSync(join(__dirname, '..', '..', 'fixtures', name), 'utf8');

describe('parseMinimalSolved', () => {
	it('reads the ids from the hand-written fixture (CRLF, trailing line break)', () => {
		expect(parseMinimalSolved(fixture('minimal-solved.txt'))).toEqual([1, 7, 15]);
	});

	it('accepts LF, no trailing line break, and sorts', () => {
		expect(parseMinimalSolved('15##2024-03-04 05:06:07\n2##2024-01-02 03:04:05')).toEqual([2, 15]);
	});

	it('gives an empty list for an empty body (signed out, or nothing solved)', () => {
		expect(parseMinimalSolved('')).toEqual([]);
	});

	it.each([
		['HTML', '<!DOCTYPE html><html></html>'],
		['a line in another shape', '1##2024-01-02 03:04:05\r\n7##yesterday\r\n'],
		['an id of 0', '0##2024-01-02 03:04:05'],
		['a blank line in the middle', '1##2024-01-02 03:04:05\r\n\r\n7##2024-02-03 04:05:06'],
		['a repeated id', '1##2024-01-02 03:04:05\n1##2024-01-03 03:04:05'],
		['an extra field', '1##2024-01-02 03:04:05##x'],
	])('fails closed on %s', (_name, body) => {
		expect(() => parseMinimalSolved(body)).toThrow(PageChangedError);
	});
});

describe('isConnectedReply', () => {
	it('is true for a member name, as in the hand-written fixture', () => {
		expect(isConnectedReply(fixture('minimal-connected.txt'))).toBe(true);
		expect(isConnectedReply('SomeMember\n')).toBe(true);
	});

	it.each([
		['empty (signed out)', ''],
		['HTML', '<html></html>'],
		['two lines', 'a\nb'],
		['padded', ' SomeMember'],
		['too long', 'x'.repeat(65)],
	])('is false for %s', (_name, body) => {
		expect(isConnectedReply(body)).toBe(false);
	});
});
