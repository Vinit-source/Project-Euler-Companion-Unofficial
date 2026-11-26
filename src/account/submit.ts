// Submit Answer (PLAN.md 4 item 7, 6.4 "Submit"). No `vscode` import; the UI is injected.
import type { Logger } from '../log';
import type { ProgressStore } from '../progress/store';
import type { PeClient } from '../site/client';
import type { Cooldown } from './cooldown';
import type { LockedSession } from './sync';

export interface SubmitUi {
	/** Input box pre-filled with `suggestion`; undefined when cancelled. `validate` returns an error message or undefined. */
	askAnswer(id: number, suggestion: string | undefined, validate: (raw: string) => string | undefined): Promise<string | undefined>;
	/** Modal: `Submit "<value>" as your answer to Problem <id>?` with Submit / Cancel. True only for Submit. */
	confirm(id: number, value: string): Promise<boolean>;
}

export type SubmitOutcome =
	| { kind: 'busy' }
	| { kind: 'coolingDown'; secondsLeft: number }
	| { kind: 'cancelled' }
	| { kind: 'alreadySolved' }
	| { kind: 'pageUnknown' }
	| { kind: 'correct' }
	| { kind: 'wrong' }
	| { kind: 'unknown' };

export interface SubmitDeps {
	client: Pick<PeClient, 'getAuthed' | 'postAuthed'>;
	session: LockedSession;
	progress: ProgressStore;
	cooldown: Cooldown;
	ui: SubmitUi;
	log?: Logger;
}

export class SubmitService {
	constructor(deps: SubmitDeps) {
		throw new Error('not implemented');
	}

	/** True while a submission is in flight (from the first prompt to the end). */
	get busy(): boolean {
		throw new Error('not implemented');
	}

	/**
	 * Steps 1–6 of PLAN.md 6.4 "Submit", none repeated automatically. SignedOutError propagates
	 * (the caller runs the signed-out flow). The answer value is never logged or stored.
	 */
	submit(id: number, suggestion?: string): Promise<SubmitOutcome> {
		throw new Error('not implemented');
	}
}
