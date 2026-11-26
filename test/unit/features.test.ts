import { describe, expect, it } from 'vitest';
import { FEATURES, resolveFeatures } from '../../src/features';
import { redact } from '../../src/log';
import { USER_AGENT } from '../../src/constants';

describe('features', () => {
	it('ships with sync and submit switched off', () => {
		expect(FEATURES).toEqual({ sync: false, submit: false });
	});

	it('ignores the env variable outside development', () => {
		expect(resolveFeatures(false, { EULER_COMPANION_DEV_FEATURES: 'sync,submit' })).toEqual({ sync: false, submit: false });
	});

	it('lets a development host turn features on', () => {
		expect(resolveFeatures(true, { EULER_COMPANION_DEV_FEATURES: 'sync' })).toEqual({ sync: true, submit: false });
		expect(resolveFeatures(true, { EULER_COMPANION_DEV_FEATURES: ' Submit , sync ' })).toEqual({ sync: true, submit: true });
		expect(resolveFeatures(true, {})).toEqual({ sync: false, submit: false });
	});
});

describe('redact', () => {
	it('removes cookie values, tokens, guesses and query strings', () => {
		const line = redact('GET /x?a=1 Cookie: __Host-PHPSESSID=abc123; keep_alive=zzz csrf_token=tok guess_5=999');
		expect(line).not.toMatch(/abc123|zzz|tok\b|999|a=1/);
	});
	it('leaves ordinary lines alone', () => {
		expect(redact('GET /minimal=15 200 120ms')).toBe('GET /minimal=15 200 120ms');
	});
});

describe('constants', () => {
	it('builds the user agent from the package version', () => {
		expect(USER_AGENT).toMatch(/^euler-companion-vscode\/\d+\.\d+\.\d+ \(unofficial VS Code extension\)$/);
	});
});
