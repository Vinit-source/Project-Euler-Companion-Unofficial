// Locate a Chromium-based browser the user already has (PLAN.md 6.4 "Sign-in window"). No `vscode`.
// Only checks fixed paths; never runs a shell or `which`.
import * as path from 'node:path';

export interface FinderEnv {
	platform: NodeJS.Platform;
	env: Record<string, string | undefined>;
	exists(path: string): boolean;
}

const MAC_APPS = [
	'Google Chrome.app/Contents/MacOS/Google Chrome',
	'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
	'Brave Browser.app/Contents/MacOS/Brave Browser',
	'Chromium.app/Contents/MacOS/Chromium',
];

const WINDOWS_APPS = [
	'Google\\Chrome\\Application\\chrome.exe',
	'Microsoft\\Edge\\Application\\msedge.exe',
	'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
	'Chromium\\Application\\chrome.exe',
];

const WINDOWS_BASES = ['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'];

const LINUX_PATHS = [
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

/** Windows env keys are case-insensitive; an empty value counts as unset. */
function envLookupInsensitive(env: Record<string, string | undefined>, name: string): string | undefined {
	const wanted = name.toLowerCase();
	for (const [key, value] of Object.entries(env)) {
		if (key.toLowerCase() === wanted && value !== undefined && value.trim() !== '') {
			return value;
		}
	}
	return undefined;
}

/** Standard install locations in order: Chrome, Edge, Brave, Chromium. */
export function candidateBrowserPaths(platform: NodeJS.Platform, env: Record<string, string | undefined>): string[] {
	if (platform === 'win32') {
		const bases = WINDOWS_BASES.map((name) => envLookupInsensitive(env, name)).filter(
			(value): value is string => value !== undefined,
		);
		const out: string[] = [];
		for (const app of WINDOWS_APPS) {
			for (const base of bases) {
				const candidate = path.win32.join(base, app);
				if (!out.includes(candidate)) {
					out.push(candidate);
				}
			}
		}
		return out;
	}
	if (platform === 'darwin') {
		const home = env.HOME !== undefined && env.HOME.trim() !== '' ? env.HOME : undefined;
		const out: string[] = [];
		for (const app of MAC_APPS) {
			out.push(path.posix.join('/Applications', app));
			if (home !== undefined) {
				out.push(path.posix.join(home, 'Applications', app));
			}
		}
		return out;
	}
	return [...LINUX_PATHS];
}

function safeExists(finder: FinderEnv, candidate: string): boolean {
	try {
		return finder.exists(candidate);
	} catch {
		return false;
	}
}

/** The `browserPath` setting if it exists, otherwise the first candidate that exists. */
export function findBrowser(configuredPath: string, finder: FinderEnv): string | undefined {
	const configured = (configuredPath ?? '').trim();
	const isAbsolute = finder.platform === 'win32' ? path.win32.isAbsolute : path.posix.isAbsolute;
	if (configured !== '' && isAbsolute(configured) && safeExists(finder, configured)) {
		return configured;
	}
	return candidateBrowserPaths(finder.platform, finder.env).find((candidate) => safeExists(finder, candidate));
}
