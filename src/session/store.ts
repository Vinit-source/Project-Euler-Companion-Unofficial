// SessionStore: the two cookies in SecretStorage + a cross-window lock (PLAN.md 5.6). No `vscode`
// import: SecretStorage is passed in through the `SecretsLike` shape.
import type { Cookies, SessionAccess } from '../site/client';

/** The subset of `vscode.SecretStorage` used here. */
export interface SecretsLike {
	get(key: string): Thenable<string | undefined>;
	store(key: string, value: string): Thenable<void>;
	delete(key: string): Thenable<void>;
}

export class SessionStore implements SessionAccess {
	/** `lockDir` is `context.globalStorageUri.fsPath`. */
	constructor(secrets: SecretsLike, lockDir: string, now?: () => number, sleep?: (ms: number) => Promise<void>) {
		throw new Error('not implemented');
	}

	/** Stored cookies (only the two allowed names, non-empty values), or undefined. */
	read(): Promise<Cookies | undefined> {
		throw new Error('not implemented');
	}

	/** Stores only the allowed names; `undefined` or no cookies deletes the secret. */
	write(c: Cookies | undefined): Promise<void> {
		throw new Error('not implemented');
	}

	hasSession(): Promise<boolean> {
		throw new Error('not implemented');
	}

	/** Runs `fn` holding `session.lock` (created with `wx`); waits up to 10 s; a lock older than 30 s is stale; always released. */
	withLock<T>(fn: () => Promise<T>): Promise<T> {
		throw new Error('not implemented');
	}

	clear(): Promise<void> {
		throw new Error('not implemented');
	}
}
