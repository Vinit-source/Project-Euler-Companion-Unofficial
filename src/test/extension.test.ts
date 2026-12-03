import * as assert from 'assert';
import * as vscode from 'vscode';

const EXTENSION_ID = 'vinitgore.euler-companion';

const EXPECTED_COMMANDS = [
	'eulerCompanion.openProblem',
	'eulerCompanion.createSolution',
	'eulerCompanion.runSolution',
	'eulerCompanion.refreshProblems',
	'eulerCompanion.markSolved',
	'eulerCompanion.markUnsolved',
	'eulerCompanion.signIn',
	'eulerCompanion.signOut',
	'eulerCompanion.syncProgress',
	'eulerCompanion.submitAnswer',
];

// Must run first, before any other test activates the extension: opening a Solution File alone
// has to start the extension, or its Run Solution button never appears.
suite('Activation', () => {
	test('opening a Python file activates the extension without any other action', async function () {
		this.timeout(20_000);
		const ext = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(ext);
		assert.strictEqual(ext.isActive, false, 'something activated the extension before this test');
		const doc = await vscode.workspace.openTextDocument({ language: 'python', content: 'print("PLACEHOLDER")\n' });
		await vscode.window.showTextDocument(doc);
		for (let i = 0; i < 40 && !ext.isActive; i++) {
			await new Promise((r) => setTimeout(r, 250));
		}
		assert.strictEqual(ext.isActive, true, 'opening a Python file did not activate the extension');
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
	});
});

suite('Euler Companion smoke test', () => {
	test('activates and registers all ten commands', async () => {
		const ext = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(ext, `extension ${EXTENSION_ID} not found`);
		await ext.activate();
		assert.strictEqual(ext.isActive, true);
		const all = new Set(await vscode.commands.getCommands(true));
		for (const id of EXPECTED_COMMANDS) {
			assert.ok(all.has(id), `command ${id} is not registered`);
		}
	});
});

// The extension host may wrap globalThis.fetch (proxy support). PeClient relies on three
// behaviours of the fetch it is given; check them on the real host with loopback servers only.
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

interface Seen {
	method: string;
	url: string;
	cookie: string | undefined;
	body: string;
}

function server(handler: (req: http.IncomingMessage, res: http.ServerResponse, seen: Seen[]) => void) {
	const seen: Seen[] = [];
	const s = http.createServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			seen.push({ method: req.method ?? '', url: req.url ?? '', cookie: req.headers.cookie, body });
			handler(req, res, seen);
		});
	});
	return new Promise<{ url: string; seen: Seen[]; close: () => void }>((resolve) => {
		s.listen(0, '127.0.0.1', () => {
			const port = (s.address() as AddressInfo).port;
			resolve({ url: `http://127.0.0.1:${port}`, seen, close: () => s.close() });
		});
	});
}

suite('Extension-host fetch behaves as PeClient needs', () => {
	test('redirect: "manual" returns the raw 302 and never contacts the target', async () => {
		const target = await server((_q, res) => res.end('should not be reached'));
		const origin = await server((_q, res) => {
			res.writeHead(302, { Location: `${target.url}/elsewhere` });
			res.end();
		});
		try {
			const res = await globalThis.fetch(`${origin.url}/start`, {
				redirect: 'manual',
				headers: { Cookie: '__Host-PHPSESSID=PLACEHOLDER' },
			});
			assert.strictEqual(res.status, 302);
			assert.strictEqual(res.headers.get('location'), `${target.url}/elsewhere`);
			assert.strictEqual(origin.seen[0].cookie, '__Host-PHPSESSID=PLACEHOLDER');
			assert.strictEqual(target.seen.length, 0, 'redirect target was contacted');
		} finally {
			origin.close();
			target.close();
		}
	});

	test('a 307 after a POST is returned, not re-posted', async () => {
		const origin = await server((req, res) => {
			if (req.url === '/form') {
				res.writeHead(307, { Location: '/again' });
			}
			res.end();
		});
		try {
			const res = await globalThis.fetch(`${origin.url}/form`, {
				method: 'POST',
				redirect: 'manual',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ guess_1: 'PLACEHOLDER' }),
			});
			assert.strictEqual(res.status, 307);
			assert.strictEqual(origin.seen.length, 1, 'the POST was sent more than once');
			assert.strictEqual(origin.seen[0].method, 'POST');
		} finally {
			origin.close();
		}
	});

	test('getSetCookie() returns each Set-Cookie header separately', async () => {
		const origin = await server((_q, res) => {
			res.setHeader('Set-Cookie', ['keep_alive=PLACEHOLDER_A; Path=/; Secure', '__Host-PHPSESSID=PLACEHOLDER_B; Path=/; Secure']);
			res.end('ok');
		});
		try {
			const res = await globalThis.fetch(`${origin.url}/`, { redirect: 'manual' });
			assert.strictEqual(typeof res.headers.getSetCookie, 'function');
			assert.deepStrictEqual(res.headers.getSetCookie().length, 2);
		} finally {
			origin.close();
		}
	});
});

import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as nodePath from 'node:path';

suite('Solution File buttons', () => {
	test('a Solution File gets a Run Solution CodeLens; other files get none', async function () {
		this.timeout(20_000);
		const ext = vscode.extensions.getExtension(EXTENSION_ID);
		assert.ok(ext);
		await ext.activate();

		const folder = await fsp.realpath(await fsp.mkdtemp(nodePath.join(os.tmpdir(), 'euler-lens-')));
		const other = await fsp.realpath(await fsp.mkdtemp(nodePath.join(os.tmpdir(), 'euler-other-')));
		const config = vscode.workspace.getConfiguration('eulerCompanion');
		try {
			const solution = nodePath.join(folder, '0001-placeholder.py');
			const notes = nodePath.join(folder, 'notes.py');
			const outside = nodePath.join(other, '0001-placeholder.py');
			for (const f of [solution, notes, outside]) {
				await fsp.writeFile(f, 'print("PLACEHOLDER")\n');
			}
			await config.update('solutionsFolder', folder, vscode.ConfigurationTarget.Global);

			const titles = async (file: string): Promise<string[]> => {
				const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
				await vscode.window.showTextDocument(doc);
				const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', doc.uri, 10);
				return (lenses ?? []).filter((l) => l.command?.command.startsWith('eulerCompanion.')).map((l) => l.command!.command);
			};

			// The folder is scanned asynchronously after the setting changes.
			let found: string[] = [];
			for (let i = 0; i < 40 && !found.includes('eulerCompanion.runSolution'); i++) {
				await new Promise((r) => setTimeout(r, 250));
				found = await titles(solution);
			}
			assert.ok(found.includes('eulerCompanion.runSolution'), `no Run Solution lens, got: ${found.join(', ')}`);
			assert.ok(found.includes('eulerCompanion.openProblem'));
			// Submit is on in release builds, so its button appears beside Run Solution.
			assert.ok(found.includes('eulerCompanion.submitAnswer'), `no Submit Answer lens, got: ${found.join(', ')}`);

			assert.deepStrictEqual(await titles(notes), [], 'a file that is not a Solution File got buttons');
			assert.deepStrictEqual(await titles(outside), [], 'a file outside the Solutions Folder got buttons');
		} finally {
			await config.update('solutionsFolder', undefined, vscode.ConfigurationTarget.Global);
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');
			await fsp.rm(folder, { recursive: true, force: true });
			await fsp.rm(other, { recursive: true, force: true });
		}
	});
});
