import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attributionLine, PRIVATE_WARNING, problemUrl } from '../../../src/constants';
import {
	dataFileName,
	extensionFor,
	findSolutionFile,
	inferProblemNumber,
	listSolutionFolder,
	problemIdsWithFiles,
	resolveSolutionsFolder,
	slugify,
	solutionFileName,
	solutionTemplate,
	writeSolutionFileIfAbsent,
	type TemplateInput,
} from '../../../src/solutions/files';

const FAKE_HOME = '/home/tester';

const p15: TemplateInput = {
	id: 15,
	title: 'Lattice Paths',
	plainText: 'Starting in the top left corner of a $2 \\times 2$ grid,\r\nhow many routes are there?',
	language: 'python',
};

describe('extensionFor', () => {
	it('maps languages to extensions', () => {
		expect(extensionFor('python')).toBe('.py');
		expect(extensionFor('javascript')).toBe('.js');
	});
});

describe('slugify', () => {
	it.each([
		['Su Doku', 'su-doku'],
		['$2 \\times 2$ Grids!', '2-times-2-grids'],
		['Lattice Paths', 'lattice-paths'],
		['  --Already--Dashed--  ', 'already-dashed'],
		['Ünïcode Títle', 'n-code-t-tle'],
		['$%^&*()', ''],
	])('%s → %s', (title, slug) => {
		expect(slugify(title)).toBe(slug);
	});

	it('cuts to 60 characters and trims a trailing dash left by the cut', () => {
		const title = `${'a'.repeat(59)} bcd`;
		expect(slugify(title)).toBe('a'.repeat(59));
		expect(slugify('x'.repeat(100))).toHaveLength(60);
	});
});

describe('solutionFileName', () => {
	it('names problem 15 per language', () => {
		expect(solutionFileName(15, 'Lattice Paths', 'python')).toBe('0015-lattice-paths.py');
		expect(solutionFileName(15, 'Lattice Paths', 'javascript')).toBe('0015-lattice-paths.js');
	});
	it('uses just the padded id when the slug is empty', () => {
		expect(solutionFileName(15, '!!! ???', 'python')).toBe('0015.py');
	});
	it('pads to four digits', () => {
		expect(solutionFileName(1, 'Multiples of 3 or 5', 'python')).toBe('0001-multiples-of-3-or-5.py');
		expect(solutionFileName(150, 'X', 'javascript')).toBe('0150-x.js');
	});
});

describe('resolveSolutionsFolder', () => {
	it('rejects an empty setting with reason "empty"', () => {
		expect(resolveSolutionsFolder('', FAKE_HOME)).toEqual({ ok: false, reason: 'empty' });
		expect(resolveSolutionsFolder('   ', FAKE_HOME)).toEqual({ ok: false, reason: 'empty' });
	});
	it('expands ~ and ~/', () => {
		expect(resolveSolutionsFolder('~/pe', FAKE_HOME)).toEqual({ ok: true, path: path.join(FAKE_HOME, 'pe') });
		expect(resolveSolutionsFolder('~', FAKE_HOME)).toEqual({ ok: true, path: path.normalize(FAKE_HOME) });
		expect(resolveSolutionsFolder('  ~/project-euler  ', FAKE_HOME)).toEqual({
			ok: true,
			path: path.join(FAKE_HOME, 'project-euler'),
		});
	});
	it.each(['../x', 'x', './x', '~other/x', 'project-euler'])('rejects relative path %s with a clear message', (s) => {
		const r = resolveSolutionsFolder(s, FAKE_HOME);
		expect(r.ok).toBe(false);
		if (!r.ok) {
			expect(r.reason).toMatch(/absolute path/);
			expect(r.reason).toContain('~/project-euler');
		}
	});
	it('accepts and normalises an absolute path', () => {
		const abs = path.resolve('/tmp/a/../b');
		expect(resolveSolutionsFolder(abs, FAKE_HOME)).toEqual({ ok: true, path: path.normalize(abs) });
		expect(resolveSolutionsFolder('~/a/../pe', FAKE_HOME)).toEqual({ ok: true, path: path.join(FAKE_HOME, 'pe') });
	});
});

describe('findSolutionFile', () => {
	const both = ['0015-lattice-paths.js', '0015-lattice-paths.py', '0150-x.py', 'notes.txt'];
	it('prefers the language extension when both exist', () => {
		expect(findSolutionFile(both, 15, 'python')).toBe('0015-lattice-paths.py');
		expect(findSolutionFile(both, 15, 'javascript')).toBe('0015-lattice-paths.js');
	});
	it('falls back to the first by name', () => {
		expect(findSolutionFile(['0015-z.rb', '0015-a.go'], 15, 'python')).toBe('0015-a.go');
		expect(findSolutionFile(['0150-x.py'], 150, 'javascript')).toBe('0150-x.py');
	});
	it('matches the bare-number name and ignores near misses and hidden files', () => {
		expect(findSolutionFile(['0015.py'], 15, 'python')).toBe('0015.py');
		expect(findSolutionFile(['00150-x.py', '0015x.py', '.0015-x.py', 'a0015-x.py'], 15, 'python')).toBeUndefined();
		expect(findSolutionFile([], 15, 'python')).toBeUndefined();
	});
});

describe('problemIdsWithFiles', () => {
	it('collects ids of solution-file names only', () => {
		const ids = problemIdsWithFiles(['0015-a.py', '0015-a.js', '0150.py', '0000-x.py', '.0007-x.py', 'notes.txt', '12-x.py']);
		expect([...ids].sort((a, b) => a - b)).toEqual([15, 150]);
	});
});

describe('inferProblemNumber', () => {
	it.each([
		['0015-lattice-paths.py', 15],
		['/home/tester/project-euler/0150-x.js', 150],
		['C:\\Users\\t\\pe\\0022-names-scores.py', 22],
		['7.py', 7],
	])('%s → %s', (name, n) => {
		expect(inferProblemNumber(name)).toBe(n);
	});
	it.each(['notes.py', '0000-x.py', '/0015-dir/scratch.py', ''])('%s → undefined', (name) => {
		expect(inferProblemNumber(name)).toBeUndefined();
	});
});

describe('dataFileName', () => {
	it('takes the basename of a resources URL', () => {
		expect(dataFileName('https://projecteuler.net/resources/documents/0022_names.txt')).toBe('0022_names.txt');
		expect(dataFileName('https://projecteuler.net/resources/documents/0022_names.txt?x=../y')).toBe('0022_names.txt');
		expect(dataFileName('https://projecteuler.net/resources/documents/0042%5Fwords.txt')).toBe('0042_words.txt');
	});
	it.each([
		'https://projecteuler.net/resources/documents/..%2Fx',
		'https://projecteuler.net/resources/documents/%2e%2e',
		'https://projecteuler.net/resources/documents/a%2Fb.txt',
		'https://projecteuler.net/resources/documents/..%5Cx',
		'https://projecteuler.net/resources/documents/%zz.txt',
		'https://projecteuler.net/resources/documents/',
		'https://projecteuler.net/resources/documents/.hidden',
		'https://projecteuler.net/resources/documents/a%20b.txt',
		'not a url',
	])('rejects %s', (url) => {
		expect(dataFileName(url)).toBeUndefined();
	});
});

describe('solutionTemplate', () => {
	it('has the header, problem text, contract and a Python stub for problem 15', () => {
		const text = solutionTemplate(p15);
		expect(text).toContain('# Problem 15: Lattice Paths\n');
		expect(text).toContain(`# ${problemUrl(15)}\n`);
		expect(text).toContain(`# ${attributionLine(15)}\n`);
		expect(text).not.toContain(PRIVATE_WARNING);
		expect(text).toContain('# Starting in the top left corner of a $2 \\times 2$ grid,\n# how many routes are there?\n');
		expect(text).toContain('# Print your answer as the last line of standard output.\n');
		expect(text).not.toContain('\r');
		expect(text).toContain('def solve():\n    # Your code here.\n    return None\n');
		expect(text.endsWith('if __name__ == "__main__":\n    print(solve())\n')).toBe(true);
	});

	it('adds the keep-private warning above problem 100 only', () => {
		expect(solutionTemplate({ ...p15, id: 150 })).toContain(`# ${PRIVATE_WARNING}\n`);
		expect(solutionTemplate({ ...p15, id: 100 })).not.toContain(PRIVATE_WARNING);
	});

	it('writes a JavaScript template with // comments and console.log', () => {
		const text = solutionTemplate({ ...p15, language: 'javascript' });
		expect(text.startsWith('// Problem 15: Lattice Paths\n')).toBe(true);
		expect(text).toContain(`// ${attributionLine(15)}\n`);
		expect(text).toContain('console.log(solve());\n');
		expect(text).not.toMatch(/\/\*|\*\//);
	});

	it('keeps every header line a line comment, whatever the problem text contains', () => {
		const nasty = 'a */ b\r\nc\rimport os\u2028process.exit(1)\u2029x\nfoo"""\n\n';
		for (const language of ['python', 'javascript'] as const) {
			const text = solutionTemplate({ id: 3, title: 'T\nprint(1)', plainText: nasty, language });
			const prefix = language === 'python' ? '#' : '//';
			const headerEnd = text.indexOf(`${prefix} Print your answer`);
			const headerLines = text.slice(0, headerEnd).split(/\r\n|[\r\n\u2028\u2029\u0085\v\f]/).filter(Boolean);
			for (const line of headerLines) {
				expect(line.startsWith(prefix)).toBe(true);
			}
			expect(text).not.toMatch(/[\u2028\u2029\r]/);
		}
	});

	it('contains no solving code: the stub only returns a placeholder', () => {
		for (const language of ['python', 'javascript'] as const) {
			const text = solutionTemplate({ ...p15, language });
			const code = text
				.split('\n')
				.filter((l) => !/^\s*(#|\/\/)/.test(l) && l.trim() !== '');
			expect(code).toEqual(
				language === 'python'
					? ['def solve():', '    return None', 'if __name__ == "__main__":', '    print(solve())']
					: ['function solve() {', '\treturn null;', '}', 'console.log(solve());'],
			);
		}
	});
});

describe('Solution Files on disk', () => {
	let dir: string;
	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'euler-files-'));
	});
	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it('creates 0015-lattice-paths.py (making the folder) with the attribution line', async () => {
		const folder = path.join(dir, 'nested', 'pe');
		const r = await writeSolutionFileIfAbsent(folder, p15);
		expect(r).toEqual({ path: path.join(folder, '0015-lattice-paths.py'), created: true });
		expect(await fs.readFile(r.path, 'utf8')).toContain(attributionLine(15));
	});

	it('creates 0015-lattice-paths.js for javascript', async () => {
		const r = await writeSolutionFileIfAbsent(dir, { ...p15, language: 'javascript' });
		expect(r).toEqual({ path: path.join(dir, '0015-lattice-paths.js'), created: true });
	});

	it('returns an existing file without overwriting it', async () => {
		const existing = path.join(dir, '0015-lattice-paths.py');
		await fs.writeFile(existing, 'MY OWN WORK\n');
		const r = await writeSolutionFileIfAbsent(dir, p15);
		expect(r).toEqual({ path: existing, created: false });
		expect(await fs.readFile(existing, 'utf8')).toBe('MY OWN WORK\n');
	});

	it('returns an existing file in another language or with another slug instead of making a second one', async () => {
		const existing = path.join(dir, '0015-old-name.js');
		await fs.writeFile(existing, 'MINE\n');
		const r = await writeSolutionFileIfAbsent(dir, p15);
		expect(r).toEqual({ path: existing, created: false });
		expect((await fs.readdir(dir)).sort()).toEqual(['0015-old-name.js']);
		expect(await fs.readFile(existing, 'utf8')).toBe('MINE\n');
	});

	it('lists only regular files, and [] for a missing folder', async () => {
		await fs.writeFile(path.join(dir, '0001-a.py'), '');
		await fs.mkdir(path.join(dir, 'data'));
		await fs.mkdir(path.join(dir, '0002-dir.py'));
		expect(await listSolutionFolder(dir)).toEqual(['0001-a.py']);
		expect(await listSolutionFolder(path.join(dir, 'missing'))).toEqual([]);
	});
});

describe('samePath', () => {
	it('matches a Windows path whatever the drive letter case (Node says C:, VS Code says c:)', async () => {
		const { samePath } = await import('../../../src/solutions/files');
		expect(samePath('C:\\Users\\me\\project-euler', 'c:\\Users\\me\\project-euler', 'win32')).toBe(true);
		expect(samePath('C:\\Users\\me\\Project-Euler\\', 'c:\\users\\me\\project-euler', 'win32')).toBe(true);
		expect(samePath('C:\\Users\\me\\project-euler', 'C:\\Users\\me\\other', 'win32')).toBe(false);
	});

	it('is case-sensitive on Linux and case-insensitive on macOS', async () => {
		const { samePath } = await import('../../../src/solutions/files');
		expect(samePath('/home/me/pe', '/home/me/PE', 'linux')).toBe(false);
		expect(samePath('/home/me/pe/', '/home/me/pe', 'linux')).toBe(true);
		expect(samePath('/Users/me/pe', '/Users/me/PE', 'darwin')).toBe(true);
	});
});
