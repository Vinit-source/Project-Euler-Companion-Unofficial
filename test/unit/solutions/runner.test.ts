import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildArgv, runSolution, type RunOptions, type RunOutput } from '../../../src/solutions/runner';

class RecordingOutput implements RunOutput {
	text = '';
	lines: string[] = [];
	append(text: string): void {
		this.text += text;
	}
	appendLine(line: string): void {
		this.lines.push(line);
		this.text += `${line}\n`;
	}
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === 'EPERM';
	}
}

async function waitUntil(check: () => boolean, ms: number): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (check()) {
			return true;
		}
		await new Promise((r) => setTimeout(r, 50));
	}
	return check();
}

describe('buildArgv', () => {
	it('picks the interpreter by extension', () => {
		expect(buildArgv('/pe/0015-a.py', 15, [], 'darwin')).toEqual(['python3', '/pe/0015-a.py']);
		expect(buildArgv('/pe/0015-a.py', 15, [], 'linux')).toEqual(['python3', '/pe/0015-a.py']);
		expect(buildArgv('C:\\pe\\0015-a.py', 15, [], 'win32')).toEqual(['py', '-3', 'C:\\pe\\0015-a.py']);
		expect(buildArgv('/pe/0015-a.js', 15, [], 'darwin')).toEqual(['node', '/pe/0015-a.js']);
		expect(buildArgv('/pe/0015-a.mjs', 15, [], 'darwin')).toEqual(['node', '/pe/0015-a.mjs']);
		expect(buildArgv('/pe/0015-a.rb', 15, [], 'darwin')).toBeUndefined();
	});

	it('substitutes ${file} and ${problem} in every element without splitting', () => {
		expect(buildArgv('/pe/a b;c.rb', 7, ['ruby', '--', '${file}', 'p=${problem}', '${file}${file}'], 'darwin')).toEqual([
			'ruby',
			'--',
			'/pe/a b;c.rb',
			'p=7',
			'/pe/a b;c.rb/pe/a b;c.rb',
		]);
	});

	it('does not substitute inside an already substituted file path', () => {
		expect(buildArgv('/pe/${problem}.py', 7, ['x', '${file}'], 'darwin')).toEqual(['x', '/pe/${problem}.py']);
	});
});

describe('runSolution', () => {
	let dir: string;
	const pidsToReap: number[] = [];

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-run-'));
	});
	afterEach(async () => {
		for (const pid of pidsToReap.splice(0)) {
			try {
				process.kill(pid, 'SIGKILL');
			} catch {
				// Already gone.
			}
		}
		await fs.rm(dir, { recursive: true, force: true });
	});

	function opts(file: string, extra: Partial<RunOptions> = {}): RunOptions & { output: RecordingOutput } {
		return {
			file,
			problem: 1,
			cwd: dir,
			runCommand: [process.execPath, '${file}'],
			timeoutMs: 10_000,
			platform: process.platform,
			output: new RecordingOutput(),
			isTrusted: true,
			...extra,
		} as RunOptions & { output: RecordingOutput };
	}

	it('runs a script, streams stdout and stderr, and reports the exit code and elapsed time', async () => {
		const file = path.join(dir, '0001-x.js');
		await fs.writeFile(file, 'console.error("to-stderr"); console.log("line-one"); console.log("ok-short"); process.exit(3);\n');
		const o = opts(file);
		const r = await runSolution(o);
		expect(r).toMatchObject({ kind: 'finished', exitCode: 3, signal: null, timedOut: false, lastLine: 'ok-short' });
		expect(o.output.text).toContain('to-stderr');
		expect(o.output.text).toContain('line-one\nok-short\n');
		expect(o.output.lines.at(-1)).toMatch(/exit code 3/);
		expect(o.output.lines.at(-1)).toMatch(/\d+\.\d+ s/);
	});

	it('ignores a last line longer than 30 characters and trailing blank lines', async () => {
		const file = path.join(dir, '0002-x.js');
		await fs.writeFile(file, 'console.log("ok-short"); console.log("this-line-is-definitely-longer-than-30"); console.log("   ");\n');
		const r = await runSolution(opts(file));
		expect(r.kind).toBe('finished');
		expect(r.kind === 'finished' && r.lastLine).toBeUndefined();

		const file2 = path.join(dir, '0003-x.js');
		await fs.writeFile(file2, 'process.stdout.write("x".repeat(20000) + "\\n  exactly-thirty-characters-ok \\n\\n");\n');
		const r2 = await runSolution(opts(file2));
		expect(r2).toMatchObject({ kind: 'finished', lastLine: 'exactly-thirty-characters-ok' });
	});

	it('is refused in an untrusted workspace and spawns nothing', async () => {
		const marker = path.join(dir, 'RAN');
		const file = path.join(dir, '0004-x.js');
		await fs.writeFile(file, `require("fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`);
		const o = opts(file, { isTrusted: false });
		const r = await runSolution(o);
		expect(r.kind).toBe('refused');
		expect(o.output.text).toBe('');
		await new Promise((res) => setTimeout(res, 300));
		await expect(fs.stat(marker)).rejects.toThrow();
		// Even a command that does not exist is not attempted.
		const r2 = await runSolution(opts(file, { isTrusted: false, runCommand: ['definitely-not-a-real-binary-xyz'] }));
		expect(r2.kind).toBe('refused');
	});

	it('refuses an unknown extension with no runCommand, pointing to the setting', async () => {
		const file = path.join(dir, '0005-x.rb');
		await fs.writeFile(file, '');
		const r = await runSolution(opts(file, { runCommand: [] }));
		expect(r.kind).toBe('refused');
		expect(r.kind === 'refused' && r.reason).toContain('eulerCompanion.runCommand');
	});

	it('reports a missing interpreter', async () => {
		const file = path.join(dir, '0006-x.js');
		await fs.writeFile(file, '');
		const r = await runSolution(opts(file, { runCommand: ['definitely-not-a-real-binary-xyz', '${file}'] }));
		expect(r).toEqual({ kind: 'missingInterpreter', command: 'definitely-not-a-real-binary-xyz' });
	});

	it('refuses when the solutions folder is missing rather than blaming the interpreter', async () => {
		const file = path.join(dir, '0006-x.js');
		await fs.writeFile(file, '');
		const r = await runSolution(opts(file, { cwd: path.join(dir, 'missing') }));
		expect(r.kind).toBe('refused');
	});

	it('passes a custom runCommand as argv with no shell interpretation', async () => {
		const file = path.join(dir, 'a b;touch PWNED.js');
		await fs.writeFile(file, 'console.log("ran-ok");\n');
		const r = await runSolution(opts(file, { runCommand: [process.execPath, '${file}'] }));
		expect(r).toMatchObject({ kind: 'finished', exitCode: 0, lastLine: 'ran-ok' });
		const listing = await fs.readdir(dir);
		expect(listing.filter((n) => n.startsWith('PWNED'))).toEqual([]);
		expect(listing).toEqual(['a b;touch PWNED.js']);
	});

	it('substitutes ${problem} and runs in the solutions folder', async () => {
		const file = path.join(dir, '0007-x.js');
		await fs.writeFile(file, 'console.log(process.argv[2] + "@" + require("path").basename(process.cwd()));\n');
		const r = await runSolution(opts(file, { problem: 7, runCommand: [process.execPath, '${file}', 'p${problem}'] }));
		expect(r).toMatchObject({ kind: 'finished', lastLine: `p7@${path.basename(dir)}` });
	});

	it('kills a script that loops forever, and its grandchild, at the timeout', async () => {
		const pidFile = path.join(dir, 'grandchild.pid');
		const file = path.join(dir, '0008-loop.js');
		const grandchild = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
		await fs.writeFile(
			file,
			[
				'const cp = require("child_process");',
				`cp.spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: "inherit" });`,
				'console.log("looping");',
				'for (;;) {}',
				'',
			].join('\n'),
		);
		const o = opts(file, { timeoutMs: 1500 });
		const started = Date.now();
		const r = await runSolution(o);
		const took = Date.now() - started;

		const pid = Number(await fs.readFile(pidFile, 'utf8').catch(() => '0'));
		if (pid > 0) {
			pidsToReap.push(pid);
		}
		expect(r).toMatchObject({ kind: 'finished', timedOut: true, exitCode: null, signal: 'SIGKILL' });
		expect(took).toBeGreaterThanOrEqual(1400);
		expect(took).toBeLessThan(6000);
		expect(o.output.lines.at(-1)).toMatch(/timed out/);
		expect(o.output.lines.at(-1)).toMatch(/SIGKILL/);
		if (process.platform !== 'win32') {
			expect(pid).toBeGreaterThan(0);
			expect(await waitUntil(() => !isAlive(pid), 3000)).toBe(true);
		}
	});

	it('stops the process tree when cancelled, without calling it a timeout', async () => {
		const file = path.join(dir, '0009-loop.js');
		await fs.writeFile(file, 'for (;;) {}\n');
		const ac = new AbortController();
		setTimeout(() => ac.abort(), 300);
		const o = opts(file, { timeoutMs: 10_000 });
		const r = await runSolution(o, ac.signal);
		expect(r).toMatchObject({ kind: 'finished', timedOut: false, signal: 'SIGKILL' });
		expect(r.kind === 'finished' && r.elapsedMs).toBeLessThan(5000);
		expect(o.output.lines.at(-1)).not.toMatch(/timed out/);
	});

	it('reports a forced stop on Windows as SIGKILL, not as the exit code taskkill leaves', async () => {
		// Off Windows there is no taskkill, so this also covers the fallback to child.kill().
		const file = path.join(dir, '0011-loop.js');
		await fs.writeFile(file, 'for (;;) {}\n');
		const o = opts(file, { timeoutMs: 500, platform: 'win32' });
		const r = await runSolution(o);
		expect(r).toMatchObject({ kind: 'finished', timedOut: true, exitCode: null, signal: 'SIGKILL' });
		expect(o.output.lines.at(-1)).toMatch(/killed \(signal SIGKILL\)/);
	});

	it('does not hang when a finished script leaves a background process holding stdout', async () => {
		const pidFile = path.join(dir, 'bg.pid');
		const file = path.join(dir, '0010-bg.js');
		const bg = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
		await fs.writeFile(
			file,
			[
				'const cp = require("child_process");',
				`cp.spawn(process.execPath, ["-e", ${JSON.stringify(bg)}], { stdio: "inherit" });`,
				'setTimeout(() => { console.log("done-early"); process.exit(0); }, 300);',
				'',
			].join('\n'),
		);
		const r = await runSolution(opts(file, { timeoutMs: 20_000 }));
		const pid = Number(await fs.readFile(pidFile, 'utf8').catch(() => '0'));
		if (pid > 0) {
			pidsToReap.push(pid);
		}
		expect(r).toMatchObject({ kind: 'finished', exitCode: 0, timedOut: false, lastLine: 'done-early' });
		expect(r.kind === 'finished' && r.elapsedMs).toBeLessThan(5000);
		// Review fix: the leftover background process is killed when the run ends (POSIX).
		if (process.platform !== 'win32' && pid > 0) {
			await new Promise((res) => setTimeout(res, 100));
			expect(() => process.kill(pid, 0)).toThrow();
		}
	});
});
