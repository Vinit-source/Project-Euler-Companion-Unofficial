// Run a Solution File as a child process without a shell (PLAN.md 6.4 "Running"). No `vscode`.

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

/** argv for the run: `runCommand` with `${file}`/`${problem}` substituted, or the default for the extension. Undefined for an unknown extension with no runCommand. */
export function buildArgv(
	file: string,
	problem: number,
	runCommand: readonly string[],
	platform: NodeJS.Platform,
): string[] | undefined {
	throw new Error('not implemented');
}

export function runSolution(opts: RunOptions, cancel?: AbortSignal): Promise<RunResult> {
	throw new Error('not implemented');
}
