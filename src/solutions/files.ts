// Solution File paths, names, templates and lookup (PLAN.md 5.9, 6.4 "Solution files"). No `vscode`.

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { attributionLine, PRIVATE_WARNING, problemUrl } from '../constants';

export type Language = 'python' | 'javascript';

const SLUG_MAX_LENGTH = 60;

export function extensionFor(language: Language): '.py' | '.js' {
	return language === 'javascript' ? '.js' : '.py';
}

/** Lower-case; runs of chars outside a-z0-9 → one `-`; trim `-`; max 60 chars. */
export function slugify(title: string): string {
	return title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, SLUG_MAX_LENGTH)
		.replace(/-+$/, '');
}

function padId(id: number): string {
	return String(id).padStart(4, '0');
}

/** `0015-lattice-paths.py`, or `0015.py` when the slug is empty. */
export function solutionFileName(id: number, title: string, language: Language): string {
	const slug = slugify(title);
	return `${padId(id)}${slug ? `-${slug}` : ''}${extensionFor(language)}`;
}

/** Validates the `solutionsFolder` setting: `~` expands to `home`; relative paths are rejected. Empty → ok:false with reason 'empty'. */
export function resolveSolutionsFolder(
	setting: string,
	home: string,
): { ok: true; path: string } | { ok: false; reason: string } {
	const trimmed = setting.trim();
	if (!trimmed) {
		return { ok: false, reason: 'empty' };
	}
	let expanded = trimmed;
	if (trimmed === '~') {
		expanded = home;
	} else if (trimmed.startsWith('~/') || (process.platform === 'win32' && trimmed.startsWith('~\\'))) {
		expanded = path.join(home, trimmed.slice(2));
	}
	if (!path.isAbsolute(expanded)) {
		return {
			ok: false,
			reason: `The solutions folder must be an absolute path, such as "~/project-euler". "${trimmed}" is not.`,
		};
	}
	return { ok: true, path: path.normalize(expanded) };
}

function compareNames(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Of `fileNames` (basenames directly in the folder), the one for `id`; prefers `language`'s extension, then first by name. */
export function findSolutionFile(fileNames: readonly string[], id: number, language: Language): string | undefined {
	const padded = padId(id);
	const candidates = fileNames
		.filter(
			(name) => !name.startsWith('.') && (name.startsWith(`${padded}-`) || name.startsWith(`${padded}.`)),
		)
		.sort(compareNames);
	const ext = extensionFor(language);
	return candidates.find((name) => path.extname(name).toLowerCase() === ext) ?? candidates[0];
}

/** Problem ids that have at least one Solution File among `fileNames`. */
export function problemIdsWithFiles(fileNames: readonly string[]): Set<number> {
	const ids = new Set<number>();
	for (const name of fileNames) {
		const match = /^(\d{4})[-.]/.exec(name);
		if (match) {
			const id = Number(match[1]);
			if (id > 0) {
				ids.add(id);
			}
		}
	}
	return ids;
}

/** Leading digits of a file's basename as a problem number (`0015-lattice-paths.py` → 15). */
export function inferProblemNumber(fileName: string): number | undefined {
	const base = fileName.split(/[\\/]/).pop() ?? '';
	const match = /^\d+/.exec(base);
	if (!match) {
		return undefined;
	}
	const n = Number(match[0]);
	return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** Basename of a data-file URL, or undefined if it is not a safe plain file name. */
export function dataFileName(url: string): string | undefined {
	let pathname: string;
	try {
		pathname = new URL(url).pathname;
	} catch {
		return undefined;
	}
	const raw = pathname.slice(pathname.lastIndexOf('/') + 1);
	let name: string;
	try {
		name = decodeURIComponent(raw);
	} catch {
		return undefined;
	}
	return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? name : undefined;
}

export interface TemplateInput {
	id: number;
	title: string;
	/** The problem statement as plain text, TeX left as written. */
	plainText: string;
	language: Language;
}

/**
 * Everything a language might treat as the end of a line comment. JavaScript ends `//` comments at
 * U+2028/U+2029 as well as CR/LF, so all of them are split here and every piece gets its own prefix.
 */
const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029\u0085\v\f]/;

/** Full text of a new Solution File: header comment, then code that prints the Answer as the last line. */
export function solutionTemplate(input: TemplateInput): string {
	const { id, language } = input;
	const prefix = language === 'javascript' ? '//' : '#';
	const comment = (text: string): string => (text ? `${prefix} ${text}` : prefix);
	const title = input.title.split(LINE_BREAKS).join(' ').trim();

	const header: string[] = [];
	if (language === 'python') {
		// Pins the encoding so nothing in the title on line 1 or 2 can be read as a PEP 263 declaration.
		header.push('# -*- coding: utf-8 -*-');
	}
	header.push(comment(`Problem ${id}: ${title}`));
	header.push(comment(problemUrl(id)));
	header.push(comment(attributionLine(id)));
	if (id > 100) {
		header.push(comment(PRIVATE_WARNING));
	}
	header.push(comment(''));
	const body = input.plainText.split(LINE_BREAKS).map((line) => line.replace(/\s+$/, ''));
	while (body.length > 0 && body[0] === '') {
		body.shift();
	}
	while (body.length > 0 && body[body.length - 1] === '') {
		body.pop();
	}
	for (const line of body) {
		header.push(comment(line));
	}
	header.push(comment(''));
	header.push(comment('Print your answer as the last line of standard output.'));

	const stub =
		language === 'javascript'
			? 'function solve() {\n\t// Your code here.\n\treturn null;\n}\n\nconsole.log(solve());\n'
			: 'def solve():\n    # Your code here.\n    return None\n\n\nif __name__ == "__main__":\n    print(solve())\n';

	return `${header.join('\n')}\n\n\n${stub}`;
}

/** Creates the file with the `wx` flag. Never overwrites: returns created:false if it already exists. */
export async function writeSolutionFileIfAbsent(
	folder: string,
	input: TemplateInput,
): Promise<{ path: string; created: boolean }> {
	await fs.mkdir(folder, { recursive: true });
	const existing = findSolutionFile(await listSolutionFolder(folder), input.id, input.language);
	if (existing !== undefined) {
		return { path: path.join(folder, existing), created: false };
	}
	const target = path.join(folder, solutionFileName(input.id, input.title, input.language));
	try {
		await fs.writeFile(target, solutionTemplate(input), { encoding: 'utf8', flag: 'wx' });
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
			return { path: target, created: false };
		}
		throw err;
	}
	return { path: target, created: true };
}

/** Basenames of regular files directly in `folder`; [] if it does not exist. */
export async function listSolutionFolder(folder: string): Promise<string[]> {
	try {
		const entries = await fs.readdir(folder, { withFileTypes: true });
		return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === 'ENOENT' || code === 'ENOTDIR') {
			return [];
		}
		throw err;
	}
}

/**
 * True when two file-system paths name the same place. Windows and macOS file systems are normally
 * case-insensitive, and VS Code spells a Windows drive letter in lower case while Node does not.
 */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
	const p = platform === 'win32' ? path.win32 : path.posix;
	const ra = p.resolve(a);
	const rb = p.resolve(b);
	return platform === 'win32' || platform === 'darwin' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}
