// Wrong-answer cool-down that survives window reloads (PLAN.md section 4 item 8). No `vscode`.
import type { MementoLike } from '../util';

export class Cooldown {
	constructor(state: MementoLike, now: () => number) {
		throw new Error('not implemented');
	}

	/** Milliseconds left, 0 when not cooling down. */
	remainingMs(): number {
		throw new Error('not implemented');
	}

	/** Starts (or restarts) the cool-down for WRONG_ANSWER_COOLDOWN_MS, stored as an expiry time under COOLDOWN_KEY. */
	start(): Promise<void> {
		throw new Error('not implemented');
	}
}
