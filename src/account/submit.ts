// Submit Answer (PLAN.md 4 item 7, 6.4 "Submit"). No `vscode` import; the UI is injected.
import { normaliseAnswer } from '../answer';
import type { Logger } from '../log';
import { noopLogger } from '../log';
import type { ProgressStore } from '../progress/store';
import type { PeClient } from '../site/client';
import { PageChangedError, SignedOutError } from '../site/errors';
import { classifySubmitResult, describeProblemPage, parseMinimalSolved, parseProblemPage } from '../site/parse';
import { paths } from '../site/urls';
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

function validateAnswer(raw: string): string | undefined {
	const result = normaliseAnswer(raw);
	return result.ok ? undefined : result.reason;
}

export class SubmitService {
	private readonly deps: SubmitDeps;
	private readonly log: Logger;
	private inFlight = false;

	constructor(deps: SubmitDeps) {
		this.deps = deps;
		this.log = deps.log ?? noopLogger;
	}

	/** True while a submission is in flight (from the first prompt to the end). */
	get busy(): boolean {
		return this.inFlight;
	}

	/**
	 * Steps 1–6 of PLAN.md 6.4 "Submit", none repeated automatically. SignedOutError propagates
	 * (the caller runs the signed-out flow). The answer value is never logged or stored.
	 */
	/**
	 * `preset` is an answer the member chose to submit from a finished run's notification. When it
	 * is a valid answer the input box is skipped, but the confirmation modal is not: one
	 * confirmation, one request, exactly as for a typed answer. An invalid preset falls back to
	 * the input box, pre-filled with it.
	 */
	async submit(id: number, suggestion?: string, preset?: string): Promise<SubmitOutcome> {
		// Step 1. Everything up to setting `inFlight` runs synchronously, so two calls in the same
		// tick cannot both pass this check.
		if (this.inFlight) {
			return { kind: 'busy' };
		}
		const cooling = this.coolingDown();
		if (cooling) {
			return cooling;
		}
		this.inFlight = true;
		try {
			return await this.run(id, preset ?? suggestion, preset);
		} finally {
			this.inFlight = false;
		}
	}

	/** Solved ids from `minimal=solved`; empty when the reply is empty or not recognised. Never logged. */
	private async solvedOnSite(): Promise<number[]> {
		const { client, session } = this.deps;
		const res = await client.getAuthed(paths.minimalSolved, session);
		try {
			return parseMinimalSolved(res.body);
		} catch (err) {
			if (err instanceof PageChangedError) {
				return [];
			}
			throw err;
		}
	}

	private coolingDown(): SubmitOutcome | undefined {
		const ms = this.deps.cooldown.remainingMs();
		return ms > 0 ? { kind: 'coolingDown', secondsLeft: Math.ceil(ms / 1000) } : undefined;
	}

	private async run(id: number, suggestion: string | undefined, preset: string | undefined): Promise<SubmitOutcome> {
		const { client, session, progress, cooldown, ui } = this.deps;

		// Step 2. The value lives only in this local; it is never logged, stored or put in an error.
		// A valid preset (from "Submit this answer" after a run) skips only the input box.
		const raw =
			preset !== undefined && normaliseAnswer(preset).ok ? preset : await ui.askAnswer(id, suggestion, validateAnswer);
		if (raw === undefined) {
			return { kind: 'cancelled' };
		}
		const normalised = normaliseAnswer(raw);
		if (!normalised.ok) {
			return { kind: 'cancelled' };
		}
		const value = normalised.value;

		// Step 3. The modal shows exactly the value that would be sent.
		if (!(await ui.confirm(id, value))) {
			this.log(`submit: problem ${id} → cancelled`);
			return { kind: 'cancelled' };
		}

		// Steps 4–6 under one lock: the GET, the POST with that GET's token, and nothing else.
		return session.withLock<SubmitOutcome>(async () => {
			// A cool-down started meanwhile (for example in another window) still applies.
			const cooling = this.coolingDown();
			if (cooling) {
				this.log(`submit: problem ${id} → cooling down`);
				return cooling;
			}

			const body = (await client.getAuthed(paths.problem(id), session)).body;
			const page = parseProblemPage(body, id);
			if (page.kind === 'solved') {
				await progress.markSolved(id);
				this.log(`submit: problem ${id} → already solved`);
				return { kind: 'alreadySolved' };
			}
			if (page.kind === 'signedOut') {
				this.log(`submit: problem ${id} → signed out`);
				throw new SignedOutError();
			}
			if (page.kind === 'noAnswerForm') {
				// No answer form while signed in: the site shows none for a solved problem. Confirm
				// with the tiny minimal=solved list rather than trusting the page's wording.
				if ((await this.solvedOnSite()).includes(id)) {
					await progress.markSolved(id);
					this.log(`submit: problem ${id} → already solved (no answer form; minimal=solved lists it)`);
					return { kind: 'alreadySolved' };
				}
			}
			if (page.kind === 'unknown' || page.kind === 'noAnswerForm') {
				this.log(`submit: problem ${id} → page not recognised; its outline (no values):`);
				for (const line of describeProblemPage(body, id)) {
					this.log(`submit: page outline: ${line}`);
				}
				return { kind: 'pageUnknown' };
			}

			// Step 5. Exactly one POST, with the field name and token from the GET above.
			const reply = await client.postAuthed(
				paths.problem(id),
				{ [page.field]: value, csrf_token: page.csrfToken },
				session,
			);

			// Step 6.
			const result = classifySubmitResult(reply.body, id);
			this.log(`submit: problem ${id} → ${result}`);
			if (result === 'correct') {
				await progress.markSolved(id);
				return { kind: 'correct' };
			}
			if (result === 'wrong') {
				await cooldown.start();
				return { kind: 'wrong' };
			}
			return { kind: 'unknown' };
		});
	}
}
