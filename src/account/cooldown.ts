// Wrong-answer cool-down that survives window reloads (PLAN.md section 4 item 8). No `vscode`.
import { COOLDOWN_KEY, WRONG_ANSWER_COOLDOWN_MS } from '../constants';
import type { MementoLike } from '../util';

export class Cooldown {
	private readonly state: MementoLike;
	private readonly now: () => number;

	constructor(state: MementoLike, now: () => number) {
		this.state = state;
		this.now = now;
	}

	/**
	 * Milliseconds left, 0 when not cooling down. Read from storage on every call, so a Cooldown
	 * built after a window reload sees a cool-down started before it. A missing or non-finite
	 * stored value means no cool-down. If the clock has moved backwards (expiry further away than
	 * a full cool-down), the result is capped at WRONG_ANSWER_COOLDOWN_MS: never shorter than the
	 * proper wait, never unbounded.
	 */
	remainingMs(): number {
		const expiry = this.state.get<unknown>(COOLDOWN_KEY);
		if (typeof expiry !== 'number' || !Number.isFinite(expiry)) {
			return 0;
		}
		const left = expiry - this.now();
		return Math.min(Math.max(0, left), WRONG_ANSWER_COOLDOWN_MS);
	}

	/** Starts (or restarts) the cool-down for WRONG_ANSWER_COOLDOWN_MS, stored as an expiry time under COOLDOWN_KEY. */
	async start(): Promise<void> {
		await this.state.update(COOLDOWN_KEY, this.now() + WRONG_ANSWER_COOLDOWN_MS);
	}
}
