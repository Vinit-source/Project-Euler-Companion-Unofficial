// Run a Solution File as a child process without a shell (PLAN.md 6.4 "Running"). No `vscode`.

import * as cp from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { SUGGESTION_MAX_LENGTH } from '../constants';

export interface RunOutput {
	append(text: string): void;
	appendLine(line: string): void;
}

export interface RunOptions {
	file: string;
	problem: number;
	/** The Solutions Folder; the process's working directory. */
	cwd: string;
	/** The `runCommand` setting; [] means choose by extension. */
	runCommand: readonly string[];
	timeoutMs: number;
	platform: NodeJS.Platform;
	output: RunOutput;
	isTrusted: boolean;
}

export type RunResult =
	| { kind: 'refused'; reason: string }
	| { kind: 'missingInterpreter'; command: string }
	| {
			kind: 'finished';
			exitCode: number | null;
			signal: string | null;
			timedOut: boolean;
			elapsedMs: number;
			/** Last non-empty stdout line if at most 30 characters. */
			lastLine?: string;
	  };

/** How much of stdout is kept in memory to find the last line. */
const STDOUT_TAIL_CHARS = 8 * 1024;
/** After the process exits, how long to wait for inherited pipes to close before closing them ourselves. */
const PIPE_GRACE_MS = 1000;

/** argv for the run: `runCommand` with `${file}`/`${problem}` substituted, or the default for the extension. Undefined for an unknown extension with no runCommand. */
export function buildArgv(
	file: string,
	problem: number,
	runCommand: readonly string[],
	platform: NodeJS.Platform,
): string[] | undefined {
	if (runCommand.length > 0) {
		// One pass, so a `${problem}` inside the file path is left alone.
		return runCommand.map((arg) =>
			arg.replace(/\$\{(file|problem)\}/g, (_m, key: string) => (key === 'file' ? file : String(problem))),
		);
	}
	const ext = path.extname(file).toLowerCase();
	if (ext === '.py') {
		// Windows: the `py` launcher that python.org installs, falling back to `python` (runSolution).
		return platform === 'win32' ? ['py', '-3', file] : ['python3', file];
	}
	if (ext === '.js' || ext === '.mjs') {
		return ['node', file];
	}
	return undefined;
}

function lastShortLine(tail: string): string | undefined {
	const lines = tail.split(/[\r\n]+/);
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i].trim();
		if (line) {
			return line.length <= SUGGESTION_MAX_LENGTH ? line : undefined;
		}
	}
	return undefined;
}

function killTree(child: cp.ChildProcess, platform: NodeJS.Platform): void {
	const pid = child.pid;
	if (pid === undefined) {
		return;
	}
	if (platform === 'win32') {
		try {
			const killer = cp.spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
				shell: false,
				stdio: 'ignore',
				windowsHide: true,
			});
			killer.on('error', () => child.kill());
		} catch {
			child.kill();
		}
		return;
	}
	try {
		// The child leads its own process group (spawned with `detached`), so this reaches grandchildren too.
		process.kill(-pid, 'SIGKILL');
	} catch {
		try {
			child.kill('SIGKILL');
		} catch {
			// Already gone.
		}
	}
}

function seconds(ms: number): string {
	return `${(ms / 1000).toFixed(2)} s`;
}

export async function runSolution(opts: RunOptions, cancel?: AbortSignal): Promise<RunResult> {
	if (!opts.isTrusted) {
		return {
			kind: 'refused',
			reason: 'Running solution code is disabled in an untrusted workspace. Trust the workspace to run it.',
		};
	}
	const argv = buildArgv(opts.file, opts.problem, opts.runCommand, opts.platform);
	if (argv === undefined || argv.length === 0 || !argv[0]) {
		return {
			kind: 'refused',
			reason: `There is no default way to run "${path.basename(opts.file)}". Set the eulerCompanion.runCommand setting to the command that runs it, e.g. ["node", "\${file}"].`,
		};
	}
	try {
		const stat = await fs.stat(opts.cwd);
		if (!stat.isDirectory()) {
			throw new Error('not a directory');
		}
	} catch {
		// Checked here so a missing folder is not mistaken for a missing interpreter (both are ENOENT).
		return { kind: 'refused', reason: `The solutions folder "${opts.cwd}" does not exist.` };
	}
	if (cancel?.aborted) {
		return { kind: 'refused', reason: 'Cancelled.' };
	}

	const first = await runArgv(argv, opts, cancel);
	const windowsDefaultPython = opts.platform === 'win32' && opts.runCommand.length === 0 && argv[0] === 'py';
	if (windowsDefaultPython && first.kind === 'missingInterpreter' && !cancel?.aborted) {
		// No `py` launcher (for example Python from the Microsoft Store): try `python`.
		const second = await runArgv(['python', opts.file], opts, cancel);
		return isStoreAliasStub(second) ? { kind: 'missingInterpreter', command: 'python' } : second;
	}
	return first;
}

/**
 * Windows' "App execution alias" stands in for `python` when Python is not installed: it prints
 * "Python was not found…" and exits with code 9009, instead of failing to start.
 */
function isStoreAliasStub(result: RunResult): boolean {
	return result.kind === 'finished' && !result.timedOut && result.exitCode === 9009;
}

function runArgv(argv: string[], opts: RunOptions, cancel?: AbortSignal): Promise<RunResult> {
	return new Promise<RunResult>((resolve) => {
		const started = Date.now();
		let settled = false;
		let exited = false;
		let timedOut = false;
		let killed = false;
		let killedWhileRunning = false;
		let endsWithNewline = true;
		let tail = '';
		let timer: NodeJS.Timeout | undefined;
		let graceTimer: NodeJS.Timeout | undefined;

		let child: cp.ChildProcess;
		try {
			child = cp.spawn(argv[0], argv.slice(1), {
				shell: false,
				cwd: opts.cwd,
				stdio: ['ignore', 'pipe', 'pipe'],
				windowsHide: true,
				detached: opts.platform !== 'win32',
			});
		} catch (err) {
			resolve({ kind: 'refused', reason: `Could not start "${argv[0]}": ${(err as Error).message}` });
			return;
		}

		const kill = (): void => {
			if (!killed) {
				killed = true;
				killedWhileRunning = !exited;
				killTree(child, opts.platform);
			}
		};
		const onAbort = (): void => kill();

		const cleanup = (): void => {
			settled = true;
			if (timer) {
				clearTimeout(timer);
			}
			if (graceTimer) {
				clearTimeout(graceTimer);
			}
			cancel?.removeEventListener('abort', onAbort);
		};

		const write = (text: string): void => {
			if (text) {
				opts.output.append(text);
				endsWithNewline = text.endsWith('\n');
			}
		};

		child.stdout?.setEncoding('utf8');
		child.stderr?.setEncoding('utf8');
		child.stdout?.on('data', (chunk: string) => {
			write(chunk);
			tail = (tail + chunk).slice(-STDOUT_TAIL_CHARS);
		});
		child.stderr?.on('data', (chunk: string) => write(chunk));

		child.on('error', (err: NodeJS.ErrnoException) => {
			if (settled || child.pid !== undefined) {
				// Errors after a successful start (e.g. a failed kill) are followed by `close`.
				return;
			}
			cleanup();
			if (err.code === 'ENOENT') {
				resolve({ kind: 'missingInterpreter', command: argv[0] });
			} else {
				resolve({ kind: 'refused', reason: `Could not start "${argv[0]}": ${err.message}` });
			}
		});

		child.on('exit', () => {
			exited = true;
			// A background grandchild may keep the pipes open; stop waiting for it after a moment.
			graceTimer = setTimeout(() => {
				child.stdout?.destroy();
				child.stderr?.destroy();
			}, PIPE_GRACE_MS);
		});

		child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
			if (settled) {
				return;
			}
			cleanup();
			// Stop anything the solution left running in the background (its process group), so
			// nothing it started outlives the run or the time limit.
			if (opts.platform !== 'win32' && child.pid !== undefined) {
				try {
					process.kill(-child.pid, 'SIGKILL');
				} catch {
					// ESRCH: nothing left in the group.
				}
			}
			const elapsedMs = Date.now() - started;
			if (!endsWithNewline) {
				opts.output.append('\n');
			}
			if (killedWhileRunning && opts.platform === 'win32') {
				// taskkill /F ends the process with exit code 1 and no signal. Report it as on
				// macOS and Linux, so a forced stop never looks like the program's own exit code.
				code = null;
				signal = 'SIGKILL';
			}
			const status = signal ? `signal ${signal}` : `exit code ${code}`;
			opts.output.appendLine(
				timedOut
					? `[Run timed out after ${seconds(elapsedMs)}; the process was killed (${status}). The limit is eulerCompanion.runTimeoutSeconds.]`
					: killed
						? `[Stopped after ${seconds(elapsedMs)} (${status}).]`
						: `[Finished in ${seconds(elapsedMs)} with ${status}.]`,
			);
			const lastLine = lastShortLine(tail);
			resolve({
				kind: 'finished',
				exitCode: code,
				signal: signal ?? null,
				timedOut,
				elapsedMs,
				...(lastLine !== undefined ? { lastLine } : {}),
			});
		});

		timer = setTimeout(() => {
			if (!exited) {
				timedOut = true;
			}
			kill();
		}, opts.timeoutMs);
		cancel?.addEventListener('abort', onAbort, { once: true });
	});
}
