import { describe, expect, it } from 'vitest';
import { isAllowedUrl, resolveSiteUrl, siteUrl } from '../../../src/site/urls';
import { ForbiddenHostError } from '../../../src/site/errors';

describe('isAllowedUrl', () => {
	it('accepts https://projecteuler.net URLs', () => {
		expect(isAllowedUrl('https://projecteuler.net/minimal=1')).toBe(true);
		expect(isAllowedUrl('https://PROJECTEULER.NET/problem=5')).toBe(true);
		expect(isAllowedUrl(new URL('https://projecteuler.net/'))).toBe(true);
	});
	it.each([
		['http:', 'http://projecteuler.net/minimal=1'],
		['other host', 'https://example.com/'],
		['subdomain', 'https://www.projecteuler.net/'],
		['suffix attack', 'https://projecteuler.net.evil.com/'],
		['trailing dot', 'https://projecteuler.net./'],
		['explicit port', 'https://projecteuler.net:8443/'],
		['default port spelled out is normalised away but other ports rejected', 'https://projecteuler.net:444/'],
		['username', 'https://user@projecteuler.net/'],
		['userinfo', 'https://user:pass@projecteuler.net/'],
		['javascript', 'javascript:alert(1)'],
		['data', 'data:text/html,hi'],
		['garbage', 'not a url'],
	])('rejects %s', (_label, url) => {
		expect(isAllowedUrl(url)).toBe(false);
	});
});

describe('resolveSiteUrl', () => {
	it('resolves relative resource links against the origin', () => {
		expect(resolveSiteUrl('resources/images/0015.png?1678992052')).toBe(
			'https://projecteuler.net/resources/images/0015.png?1678992052',
		);
		expect(resolveSiteUrl('resources/documents/0022_names.txt')).toBe(
			'https://projecteuler.net/resources/documents/0022_names.txt',
		);
		expect(resolveSiteUrl('/problem=3')).toBe('https://projecteuler.net/problem=3');
	});
	it('drops links that leave the site', () => {
		expect(resolveSiteUrl('//evil.com/x.png')).toBeUndefined();
		expect(resolveSiteUrl('https://evil.com/x')).toBeUndefined();
		expect(resolveSiteUrl('javascript:alert(1)')).toBeUndefined();
		expect(resolveSiteUrl('data:image/png;base64,AAAA')).toBeUndefined();
		expect(resolveSiteUrl('http://projecteuler.net/')).toBeUndefined();
		expect(resolveSiteUrl('')).toBeUndefined();
	});
});

describe('siteUrl', () => {
	it('builds absolute site URLs', () => {
		expect(siteUrl('/minimal=problems')).toBe('https://projecteuler.net/minimal=problems');
	});
	it('refuses anything that is not a plain site path', () => {
		expect(() => siteUrl('//evil.com/')).toThrow(ForbiddenHostError);
		expect(() => siteUrl('https://evil.com/')).toThrow(ForbiddenHostError);
		expect(() => siteUrl('minimal=1')).toThrow(ForbiddenHostError);
		expect(() => siteUrl('/\\evil.com')).toThrow(ForbiddenHostError);
	});
});
