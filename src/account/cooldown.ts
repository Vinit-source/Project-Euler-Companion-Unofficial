// Wrong-answer cool-down that survives window reloads (PLAN.md section 4 item 8). No `vscode`.
import * as fs from 'node:fs';
import { COOLDOWN_KEY, WRONG_ANSWER_COOLDOWN_MS } from '../constants';
import type { MementoLike } from '../util';

export class Cooldown {
	private readonly state: MementoLike;
	private readonly now: () => number;
	private readonly mirrorFile: string | undefined;

	/**
	 * `mirrorFile` (optional) is a file in globalStorage that also holds the expiry. globalState
	 * reaches other VS Code windows only after a delay, so without the file a second window could
	 * still see no cool-down right after a wrong answer in the first. The longer of the two wins.
	 */
	constructor(state: MementoLike, now: () => number, mirrorFile?: string) {
		this.state = state;
		this.now = now;
		this.mirrorFile = mirrorFile;
	}

	/**
	 * Milliseconds left, 0 when not cooling down. Read from storage on every call, so a Cooldown
	 * built after a window reload sees a cool-down started before it. A missing or non-finite
	 * stored value means no cool-down. If the clock has moved backwards (expiry further away than
	 * a full cool-down), the result is capped at WRONG_ANSWER_COOLDOWN_MS: never shorter than the
	 * proper wait, never unbounded.
	 */
	remainingMs(): number {
		const expiry = Math.max(asExpiry(this.state.get<unknown>(COOLDOWN_KEY)), this.readMirror());
		if (expiry === 0) {
			return 0;
		}
		const left = expiry - this.now();
		return Math.min(Math.max(0, left), WRONG_ANSWER_COOLDOWN_MS);
	}

	/** Starts (or restarts) the cool-down for WRONG_ANSWER_COOLDOWN_MS, stored as an expiry time under COOLDOWN_KEY. */
	async start(): Promise<void> {
		const expiry = this.now() + WRONG_ANSWER_COOLDOWN_MS;
		if (this.mirrorFile) {
			try {
				await fs.promises.writeFile(this.mirrorFile, String(expiry), { mode: 0o600 });
			} catch {
				// globalState below still records it for this window and after a reload.
			}
		}
		await this.state.update(COOLDOWN_KEY, expiry);
	}

	private readMirror(): number {
		if (!this.mirrorFile) {
			return 0;
		}
		try {
			return asExpiry(Number(fs.readFileSync(this.mirrorFile, 'utf8').trim()));
		} catch {
			return 0;
		}
	}
}

function asExpiry(v: unknown): number {
	return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}
