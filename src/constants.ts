// All fixed numbers and strings (PLAN.md section 6.2). Deliberately not settings:
// users must not be able to weaken request spacing, the cool-down or the switches.

export const EXTENSION_VERSION: string = __EXTENSION_VERSION__;

export const ORIGIN = 'https://projecteuler.net';
export const SITE_HOST = 'projecteuler.net';
export const USER_AGENT = `euler-companion-vscode/${EXTENSION_VERSION} (unofficial VS Code extension)`;

export const REQUEST_GAP_MS = 1500;
export const REQUEST_TIMEOUT_MS = 20_000;
export const MAX_REDIRECTS = 3;
export const PROBLEM_LIST_TTL_MS = 24 * 60 * 60 * 1000;
export const SYNC_MIN_INTERVAL_MS = 60_000;
/** An automatic Sync (sidebar first opened, or just signed in) is skipped if any sync was this recent. */
export const AUTO_SYNC_MIN_AGE_MS = 60 * 60 * 1000;
export const WRONG_ANSWER_COOLDOWN_MS = 60_000;
export const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
export const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
export const ANSWER_MAX_LENGTH = 30;

export const COOKIE_NAMES = ['__Host-PHPSESSID', 'keep_alive'] as const;
export type CookieName = (typeof COOKIE_NAMES)[number];

/** SecretStorage key for the two session cookies. */
export const SECRET_KEY = 'eulerCompanion.session';

/** globalState keys. Neither is registered for Settings Sync. */
export const PROGRESS_KEY = 'eulerCompanion.progress';
export const COOLDOWN_KEY = 'eulerCompanion.cooldownUntil';

/** Cross-window session lock (section 5.6). */
export const SESSION_LOCK_FILE = 'session.lock';
export const SESSION_LOCK_WAIT_MS = 10_000;
export const SESSION_LOCK_STALE_MS = 30_000;
export const SESSION_LOCK_RETRY_MS = 100;

/** How many problems the Recent group shows. */
export const RECENT_COUNT = 10;

/** Run Solution keeps the last stdout line as a suggested Answer only if it is this short. */
export const SUGGESTION_MAX_LENGTH = 30;

/** Your programs' output (Run Solution). */
export const OUTPUT_CHANNEL_NAME = 'Euler Companion';
/** The extension's own log: requests, results, sign-in steps. Never values (see log.ts `redact`). */
export const LOG_CHANNEL_NAME = 'Euler Companion Log';
export const PROBLEM_VIEW_TYPE = 'eulerCompanion.problem';
export const PROBLEMS_VIEW_ID = 'eulerCompanion.problems';

export const DEFAULT_SOLUTIONS_FOLDER = '~/project-euler';
export const DATA_SUBFOLDER = 'data';

export function problemUrl(id: number): string {
	return `${ORIGIN}/problem=${id}`;
}

export function attributionLine(id: number): string {
	return `Problem ${id} from Project Euler, CC BY-NC-SA 4.0`;
}

export const PRIVATE_WARNING =
	'Project Euler locks accounts that publish solutions to problems beyond the first 100. Keep this file private.';
