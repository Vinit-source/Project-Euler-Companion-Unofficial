// Locate a Chromium-based browser the user already has (PLAN.md 6.4 "Sign-in window"). No `vscode`.

export interface FinderEnv {
	platform: NodeJS.Platform;
	env: Record<string, string | undefined>;
	exists(path: string): boolean;
}

/** Standard install locations in order: Chrome, Edge, Brave, Chromium. */
export function candidateBrowserPaths(platform: NodeJS.Platform, env: Record<string, string | undefined>): string[] {
	throw new Error('not implemented');
}

/** The `browserPath` setting if it exists, otherwise the first candidate that exists. */
export function findBrowser(configuredPath: string, finder: FinderEnv): string | undefined {
	throw new Error('not implemented');
}
