// Launch a browser with a temporary profile over --remote-debugging-pipe, let the member sign in,
// capture only the projecteuler.net session cookies, and clean up (PLAN.md 6.4 "Sign-in window",
// docs/adr/0001). No `vscode` import.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import type { Cookies } from '../site/client';

export type LoginResult =
	| { kind: 'signedIn'; cookies: Cookies }
	| { kind: 'cancelled' }
	| { kind: 'timeout' }
	| { kind: 'closed' } // the user closed the browser before signing in
	| { kind: 'failed'; reason: string };

export interface LoginDeps {
	browserPath: string;
	/**
	 * Checks candidate cookies against the site (production: `client.getAuthed('/progress', …)` on an
	 * in-memory session). Resolves with the cookies to keep (possibly rotated by the site) or
	 * undefined if they are not a signed-in session. Called at most once per navigation.
	 */
	verify(candidate: Cookies): Promise<Cookies | undefined>;
	timeoutMs: number;
	cancel: AbortSignal;
	/** Injected for tests; production passes node's `spawn`. */
	spawn(command: string, args: readonly string[], options: SpawnOptions): ChildProcess;
	/** Injected for tests; production uses os.tmpdir(). */
	tmpDir: string;
	log?: (line: string) => void;
}

/** Arguments passed to the browser, profile dir first. */
export function browserArgs(profileDir: string): string[] {
	throw new Error('not implemented');
}

export function signInWithBrowser(deps: LoginDeps): Promise<LoginResult> {
	throw new Error('not implemented');
}
