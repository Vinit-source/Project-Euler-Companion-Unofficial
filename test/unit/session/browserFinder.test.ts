import { describe, expect, it } from 'vitest';
import { candidateBrowserPaths, findBrowser, type FinderEnv } from '../../../src/session/browserFinder';

function finder(platform: NodeJS.Platform, env: Record<string, string | undefined>, existing: string[]): FinderEnv & { checked: string[] } {
	const checked: string[] = [];
	return {
		platform,
		env,
		checked,
		exists(p: string) {
			checked.push(p);
			return existing.includes(p);
		},
	};
}

describe('candidateBrowserPaths', () => {
	it('darwin: Chrome, Edge, Brave, Chromium, each system then home', () => {
		expect(candidateBrowserPaths('darwin', { HOME: '/Users/me' })).toEqual([
			'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
			'/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
			'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
			'/Users/me/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
			'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
			'/Users/me/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
			'/Applications/Chromium.app/Contents/MacOS/Chromium',
			'/Users/me/Applications/Chromium.app/Contents/MacOS/Chromium',
		]);
	});

	it('darwin without HOME lists only system locations', () => {
		expect(candidateBrowserPaths('darwin', {})).toEqual([
			'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
			'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
			'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
			'/Applications/Chromium.app/Contents/MacOS/Chromium',
		]);
	});

	it('win32: browser first, then base folder, with case-insensitive env keys', () => {
		const env = {
			ProgramFiles: 'C:\\Program Files',
			'ProgramFiles(x86)': 'C:\\Program Files (x86)',
			LocalAppData: 'C:\\Users\\me\\AppData\\Local',
		};
		expect(candidateBrowserPaths('win32', env)).toEqual([
			'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
			'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
			'C:\\Users\\me\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe',
			'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
			'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
			'C:\\Users\\me\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
			'C:\\Program Files\\Chromium\\Application\\chrome.exe',
			'C:\\Program Files (x86)\\Chromium\\Application\\chrome.exe',
			'C:\\Users\\me\\AppData\\Local\\Chromium\\Application\\chrome.exe',
		]);
	});

	it('win32 skips unset or empty base folders', () => {
		expect(candidateBrowserPaths('win32', { PROGRAMFILES: 'C:\\PF', 'PROGRAMFILES(X86)': '', LOCALAPPDATA: undefined })).toEqual([
			'C:\\PF\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe',
			'C:\\PF\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
			'C:\\PF\\Chromium\\Application\\chrome.exe',
		]);
		expect(candidateBrowserPaths('win32', {})).toEqual([]);
	});

	const linux = [
		'/usr/bin/google-chrome',
		'/usr/bin/google-chrome-stable',
		'/opt/google/chrome/chrome',
		'/usr/bin/microsoft-edge',
		'/usr/bin/microsoft-edge-stable',
		'/opt/microsoft/msedge/msedge',
		'/usr/bin/brave-browser',
		'/usr/bin/brave',
		'/opt/brave.com/brave/brave',
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
		'/snap/bin/chromium',
	];

	it('linux: Chrome, Edge, Brave, Chromium at standard paths', () => {
		expect(candidateBrowserPaths('linux', { HOME: '/home/me' })).toEqual(linux);
	});

	it('other unix platforms use the linux list', () => {
		expect(candidateBrowserPaths('freebsd', {})).toEqual(linux);
	});
});

describe('findBrowser', () => {
	const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
	const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';

	it('returns the configured path when it is absolute and exists', () => {
		const f = finder('darwin', { HOME: '/Users/me' }, ['/opt/custom/chrome', chrome]);
		expect(findBrowser('  /opt/custom/chrome  ', f)).toBe('/opt/custom/chrome');
	});

	it('falls back to the search when the configured path is missing', () => {
		const f = finder('darwin', { HOME: '/Users/me' }, [brave]);
		expect(findBrowser('/opt/custom/chrome', f)).toBe(brave);
	});

	it('ignores a relative configured path even if it exists', () => {
		const f = finder('darwin', {}, ['chrome', brave]);
		expect(findBrowser('chrome', f)).toBe(brave);
		expect(f.checked).not.toContain('chrome');
	});

	it('uses the first existing candidate when nothing is configured', () => {
		const f = finder('darwin', {}, [brave, chrome]);
		expect(findBrowser('', f)).toBe(chrome);
		expect(findBrowser('   ', f)).toBe(chrome);
	});

	it('judges absoluteness by the target platform', () => {
		const winChrome = 'D:\\Apps\\chrome.exe';
		expect(findBrowser(winChrome, finder('win32', {}, [winChrome]))).toBe(winChrome);
		expect(findBrowser(winChrome, finder('linux', {}, [winChrome]))).toBeUndefined();
		expect(findBrowser('/usr/local/bin/chrome', finder('linux', {}, ['/usr/local/bin/chrome']))).toBe('/usr/local/bin/chrome');
	});

	it('returns undefined when nothing is found', () => {
		expect(findBrowser('', finder('linux', {}, []))).toBeUndefined();
		expect(findBrowser('/nope', finder('win32', { PROGRAMFILES: 'C:\\PF' }, []))).toBeUndefined();
	});

	it('treats an exists() that throws as not found', () => {
		const f: FinderEnv = {
			platform: 'linux',
			env: {},
			exists(p) {
				if (p === '/usr/bin/google-chrome') {
					throw new Error('EACCES');
				}
				return p === '/usr/bin/chromium';
			},
		};
		expect(findBrowser('', f)).toBe('/usr/bin/chromium');
	});
});
