import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Cooldown } from './account/cooldown';
import { SubmitService, type SubmitUi } from './account/submit';
import { droppedNotice, SyncService } from './account/sync';
import { normaliseAnswer } from './answer';
import { DATA_SUBFOLDER, LOG_CHANNEL_NAME, LOGIN_TIMEOUT_MS, OUTPUT_CHANNEL_NAME, PROBLEMS_VIEW_ID } from './constants';
import { findBrowser } from './session/browserFinder';
import { removeStaleProfiles, signInWithBrowser } from './session/loginWindow';
import { SessionStore } from './session/store';
import type { Cookies, SessionAccess } from './site/client';
import { isConnectedReply, isSignedIn, parseSignOutToken } from './site/parse';
import { paths } from './site/urls';
import { resolveFeatures, type Features } from './features';
import { makeLogger, type Logger } from './log';
import { FileCache } from './problems/cache';
import { ProblemService } from './problems/service';
import { ProgressStore } from './progress/store';
import { ProblemPanels } from './render/panel';
import { htmlToPlainText, listDocumentUrls } from './render/sanitize';
import { PeClient } from './site/client';
import { NotFoundError, PageChangedError, SignedOutError } from './site/errors';
import type { ProblemSummary } from './site/parse';
import { findSolutionFile, inferProblemNumber, writeSolutionFileIfAbsent } from './solutions/files';
import { configuredLanguage, currentSolutionsFolder, ensureSolutionsFolder, samePath, SolutionsIndex } from './solutions/folder';
import { runSolution } from './solutions/runner';
import { ProblemTreeProvider, type TreeNode } from './ui/problemTree';
import { SolutionLensProvider } from './ui/solutionLens';
import { problemLabel } from './render/page';

export const COMMAND_IDS = [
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
] as const;

/** Everything the command handlers share. */
interface Services {
	context: vscode.ExtensionContext;
	features: Features;
	output: vscode.OutputChannel;
	log: Logger;
	client: PeClient;
	problems: ProblemService;
	progress: ProgressStore;
	panels: ProblemPanels;
	solutions: SolutionsIndex;
	session: SessionStore;
	sync: SyncService;
	submit: SubmitService;
	/** Last short stdout line of each problem's latest run: a suggested Answer, memory only. */
	suggestions: Map<number, string>;
}

export function activate(context: vscode.ExtensionContext): void {
	// Release switches (both on since the Project Euler team approved them). The env override is
	// read only when VS Code was started for development (F5) or by the test runner.
	const features = resolveFeatures(context.extensionMode !== vscode.ExtensionMode.Production, process.env);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.sync', features.sync);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.submit', features.submit);
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.feature.account', features.sync || features.submit);

	const output = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
	// A separate log channel, so a program's printed answer and the extension's request log never mix.
	const logChannel = vscode.window.createOutputChannel(LOG_CHANNEL_NAME, { log: true });
	context.subscriptions.push(logChannel);
	const log = makeLogger((line) => logChannel.info(line));
	const storageDir = context.globalStorageUri.fsPath;
	void fs.mkdir(storageDir, { recursive: true }).catch(() => undefined);
	const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
	const client = new PeClient(globalThis.fetch.bind(globalThis), Date.now, sleep, log);
	const cache = new FileCache(path.join(storageDir, 'cache'));
	const problems = new ProblemService(client, cache, Date.now, log);
	const progress = new ProgressStore(context.globalState);
	const panels = new ProblemPanels(context.extensionUri, problems, cache.imageDir);
	const solutions = new SolutionsIndex();
	const session = new SessionStore(context.secrets, storageDir);
	const cooldown = new Cooldown(context.globalState, Date.now, path.join(storageDir, 'cooldown'));
	const sync = new SyncService({ client, session, progress, now: Date.now, log });
	const submitUi: SubmitUi = {
		askAnswer: (id, suggestion, validate) =>
			Promise.resolve(
				vscode.window.showInputBox({
					title: `Answer to Problem ${id}`,
					prompt: 'Your Answer, exactly as you want it sent to Project Euler',
					value: suggestion,
					ignoreFocusOut: true,
					validateInput: (v) => validate(v),
				}),
			),
		confirm: async (id, value) => {
			const choice = await vscode.window.showWarningMessage(
				`Submit "${value}" as your answer to Problem ${id}?`,
				{ modal: true },
				'Submit',
			);
			return choice === 'Submit';
		},
	};
	const submit = new SubmitService({ client, session, progress, cooldown, ui: submitUi, log });

	const s: Services = {
		context,
		features,
		output,
		log,
		client,
		problems,
		progress,
		panels,
		solutions,
		session,
		sync,
		submit,
		suggestions: new Map(),
	};

	// Sidebar
	const tree = new ProblemTreeProvider({
		list: () => problems.cachedList(),
		ensureList: async () => {
			await loadList(s);
		},
		solved: () => new Set(progress.solvedIds()),
		withFiles: () => solutions.withFiles(),
	});
	const view = vscode.window.createTreeView(PROBLEMS_VIEW_ID, { treeDataProvider: tree, showCollapseAll: true });
	const refreshTree = () => {
		tree.refresh();
		view.description = tree.description();
	};

	// Buttons on Solution Files: a CodeLens row above the first line and editor title buttons.
	// The title buttons' `when` clause reads this list of Solution File paths.
	const lens = new SolutionLensProvider({
		isSolutionFile: (fsPath) => solutions.isSolutionFile(fsPath),
		submitEnabled: features.submit,
	});
	const refreshSolutionButtons = () => {
		const paths = solutions.solutionFilePaths().flatMap((f) => {
			const uri = vscode.Uri.file(f);
			return uri.fsPath === uri.path ? [uri.fsPath] : [uri.fsPath, uri.path];
		});
		void vscode.commands.executeCommand('setContext', 'eulerCompanion.solutionFilePaths', paths);
		lens.refresh();
	};
	refreshSolutionButtons();
	context.subscriptions.push(
		lens,
		vscode.languages.registerCodeLensProvider({ scheme: 'file' }, lens),
		solutions.onDidChange(refreshSolutionButtons),
		vscode.workspace.onDidGrantWorkspaceTrust(() => lens.refresh()),
		output,
		panels,
		solutions,
		view,
		problems.onDidChangeList(refreshTree),
		progress.onDidChange(refreshTree),
		solutions.onDidChange(refreshTree),
		view.onDidChangeVisibility((e) => {
			if (e.visible) {
				void loadList(s);
				autoSyncOnce(s);
			}
		}),
	);
	if (view.visible) {
		autoSyncOnce(s);
	}

	const register = (id: (typeof COMMAND_IDS)[number], handler: (...args: unknown[]) => Promise<unknown>) => {
		context.subscriptions.push(
			vscode.commands.registerCommand(id, async (...args: unknown[]) => {
				try {
					await handler(...args);
				} catch (err) {
					reportError(s, id, err);
				}
			}),
		);
	};

	register('eulerCompanion.openProblem', (arg) => openProblem(s, arg));
	register('eulerCompanion.createSolution', (arg) => createSolution(s, arg));
	register('eulerCompanion.runSolution', (arg) => runSolutionCommand(s, arg));
	register('eulerCompanion.refreshProblems', async () => {
		await loadList(s, true);
	});
	register('eulerCompanion.markSolved', async (arg) => {
		const id = await resolveProblemId(s, arg);
		if (id !== undefined) {
			await progress.markSolved(id);
		}
	});
	register('eulerCompanion.markUnsolved', async (arg) => {
		const id = await resolveProblemId(s, arg);
		if (id !== undefined) {
			await progress.markUnsolved(id);
		}
	});

	// Account Features (on since the Project Euler team approved them; docs/adr/0002)
	const accountOn = features.sync || features.submit;
	if (accountOn) {
		void session.hasSession().then(
			(has) => setSignedInContext(has),
			// No usable keychain (common on Linux without a keyring): act signed out.
			() => setSignedInContext(false),
		);
		// Delete sign-in profiles a crash or quit may have left behind (they hold cookies).
		void removeStaleProfiles(os.tmpdir());
	}
	const requireFeature = (on: boolean): boolean => {
		if (!on) {
			void vscode.window.showInformationMessage('Euler Companion: this feature is not available in this version.');
		}
		return on;
	};
	register('eulerCompanion.signIn', async () => {
		if (requireFeature(accountOn)) {
			await signIn(s);
		}
	});
	register('eulerCompanion.signOut', async () => {
		if (requireFeature(accountOn)) {
			await signOut(s);
		}
	});
	register('eulerCompanion.syncProgress', async () => {
		if (requireFeature(features.sync)) {
			await withSignInRetry(s, () => syncCommand(s));
		}
	});
	register('eulerCompanion.submitAnswer', async (arg) => {
		if (!requireFeature(features.submit)) {
			return;
		}
		const id = await resolveProblemId(s, arg);
		if (id !== undefined) {
			if (await ensureSignedIn(s)) {
				await withSignInRetry(s, () => submitCommand(s, id));
			}
		}
	});
}

/** Aborts a sign-in in progress so its browser and temporary profile are cleaned up. */
let activeSignIn: { cancel: AbortController; done: PromiseLike<unknown> } | undefined;

/** The solution run in progress, stopped on deactivate so nothing outlives the window. */
let activeRun: AbortController | undefined;

export async function deactivate(): Promise<void> {
	// Kill a running solution (and its process group) before the extension host goes away; its
	// time-limit timer would die with the host and leave it running.
	activeRun?.abort();
	const pending = activeSignIn;
	if (pending) {
		pending.cancel.abort();
		// Give the clean-up (kill browser, delete profile) a few seconds before VS Code exits.
		await Promise.race([Promise.resolve(pending.done).catch(() => undefined), new Promise((r) => setTimeout(r, 4000))]);
	}
}

// ---------------------------------------------------------------------------------------------
// Problem list

/** A load in progress, shared so the sidebar and the tree do not fetch (or fail) twice at once. */
let listLoad: Promise<readonly ProblemSummary[] | undefined> | undefined;

function loadList(s: Services, force = false): Promise<readonly ProblemSummary[] | undefined> {
	if (!force && listLoad) {
		return listLoad;
	}
	const p = loadListOnce(s, force).finally(() => {
		if (listLoad === p) {
			listLoad = undefined;
		}
	});
	listLoad = p;
	return p;
}

async function loadListOnce(s: Services, force: boolean): Promise<readonly ProblemSummary[] | undefined> {
	try {
		return await s.problems.getList({ force });
	} catch (err) {
		const cached = s.problems.cachedList();
		if (!cached) {
			void vscode.window.showErrorMessage(`Euler Companion: could not load the problem list. ${messageOf(err)}`);
		} else if (force) {
			void vscode.window.showWarningMessage(`Euler Companion: could not refresh the problem list; showing the saved copy. ${messageOf(err)}`);
		}
		return cached;
	}
}

// ---------------------------------------------------------------------------------------------
// Problem number resolution (5.3): sidebar item → active editor file name → active problem tab → input box

function idFromArg(arg: unknown): number | undefined {
	if (typeof arg === 'number' && Number.isSafeInteger(arg) && arg > 0) {
		return arg;
	}
	if (arg instanceof vscode.Uri) {
		// Invoked from a Solution File's title-bar button or CodeLens.
		return arg.scheme === 'file' ? inferProblemNumber(arg.fsPath) : undefined;
	}
	if (arg && typeof arg === 'object') {
		const node = arg as Partial<TreeNode>;
		if (node.type === 'problem' && node.problem && Number.isSafeInteger(node.problem.id)) {
			return node.problem.id;
		}
	}
	return undefined;
}

async function resolveProblemId(s: Services, arg: unknown): Promise<number | undefined> {
	const fromArg = idFromArg(arg);
	if (fromArg !== undefined) {
		return fromArg;
	}
	const editor = vscode.window.activeTextEditor;
	if (editor && editor.document.uri.scheme === 'file') {
		const n = inferProblemNumber(editor.document.uri.fsPath);
		if (n !== undefined) {
			return n;
		}
	}
	const fromTab = s.panels.activeProblemId();
	if (fromTab !== undefined) {
		return fromTab;
	}
	const typed = await vscode.window.showInputBox({
		title: 'Project Euler problem number',
		prompt: 'Enter a problem number',
		validateInput: (v) => (/^\s*[1-9]\d{0,5}\s*$/.test(v) ? undefined : 'Enter a whole number, e.g. 15'),
	});
	return typed === undefined ? undefined : Number(typed.trim());
}

// ---------------------------------------------------------------------------------------------
// Open Problem…

async function openProblem(s: Services, arg: unknown): Promise<void> {
	const direct = idFromArg(arg);
	if (direct !== undefined) {
		await s.panels.open(direct);
		return;
	}
	const list = await loadList(s);
	if (!list) {
		return;
	}
	const solved = new Set(s.progress.solvedIds());
	const items = list.map((p) => ({
		label: `${solved.has(p.id) ? '$(pass-filled) ' : ''}${problemLabel(p.id, p.title)}`,
		description: `Solved by ${p.solvedBy.toLocaleString('en-US')}`,
		id: p.id,
	}));
	const picked = await vscode.window.showQuickPick(items, {
		title: 'Open Project Euler problem',
		placeHolder: 'Type a number or part of a title',
		matchOnDescription: false,
	});
	if (picked) {
		await s.panels.open(picked.id);
	}
}

// ---------------------------------------------------------------------------------------------
// Create Solution File

async function createSolution(s: Services, arg: unknown): Promise<void> {
	const id = await resolveProblemId(s, arg);
	if (id === undefined) {
		return;
	}
	const list = await loadList(s);
	const summary = list?.find((p) => p.id === id);
	if (!summary) {
		void vscode.window.showErrorMessage(`Euler Companion: there is no Problem ${id} in the problem list.`);
		return;
	}
	const folder = await ensureSolutionsFolder();
	if (!folder) {
		return;
	}
	const language = configuredLanguage();

	// Show the problem tab first, so the Solution File opens beside it.
	await s.panels.open(id).catch((err) => s.log(`open problem ${id} failed: ${messageOf(err)}`));

	let target: string;
	const existing = findSolutionFile(s.solutions.fileNames(), id, language);
	if (existing) {
		target = path.join(folder, existing);
	} else {
		let html = '';
		try {
			html = await s.problems.getProblemHtml(id);
		} catch (err) {
			if (err instanceof NotFoundError) {
				throw err;
			}
			s.log(`problem ${id} text unavailable for template: ${messageOf(err)}`);
		}
		const { path: written } = await writeSolutionFileIfAbsent(folder, {
			id,
			title: summary.title,
			plainText: html ? htmlToPlainText(html) : '',
			language,
		});
		target = written;
		if (html) {
			await downloadDataFiles(s, html, folder);
		}
		await s.solutions.rescan();
	}
	const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
	await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
}

async function downloadDataFiles(s: Services, html: string, folder: string): Promise<void> {
	const urls = listDocumentUrls(html);
	if (urls.length === 0) {
		return;
	}
	const dataDir = path.join(folder, DATA_SUBFOLDER);
	await fs.mkdir(dataDir, { recursive: true });
	for (const url of urls) {
		const saved = await s.problems.downloadDataFile(url, dataDir).catch((err) => {
			s.log(`data file download failed: ${messageOf(err)}`);
			return undefined;
		});
		if (!saved) {
			void vscode.window.showWarningMessage(`Euler Companion: could not download a data file for this problem: ${url}`);
		}
	}
}

// ---------------------------------------------------------------------------------------------
// Run Solution

async function runSolutionCommand(s: Services, arg: unknown): Promise<void> {
	if (!vscode.workspace.isTrusted) {
		void vscode.window.showWarningMessage('Euler Companion: Run Solution is disabled in an untrusted workspace.');
		return;
	}
	const folder = currentSolutionsFolder();
	if (!folder) {
		void vscode.window.showWarningMessage('Euler Companion: create a Solution File first; there is no Solutions Folder yet.');
		return;
	}
	const id = await resolveProblemId(s, arg);
	if (id === undefined) {
		return;
	}
	// Run exactly the Solution File the button was clicked on (or the one being edited), so with
	// both a .py and a .js for one problem the visible file is the one that runs.
	const clicked =
		arg instanceof vscode.Uri
			? arg
			: idFromArg(arg) === undefined
				? vscode.window.activeTextEditor?.document.uri
				: undefined;
	const clickedName =
		clicked?.scheme === 'file' && s.solutions.isSolutionFile(clicked.fsPath) && inferProblemNumber(clicked.fsPath) === id
			? path.basename(clicked.fsPath)
			: undefined;
	const name = clickedName ?? findSolutionFile(s.solutions.fileNames(), id, configuredLanguage());
	if (!name) {
		void vscode.window.showWarningMessage(`Euler Companion: Problem ${id} has no Solution File yet. Use "Create Solution File" first.`);
		return;
	}
	const file = path.join(folder, name);
	// Save unsaved edits to that file first.
	const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && samePath(d.uri.fsPath, file));
	if (open?.isDirty) {
		await open.save();
	}

	const config = vscode.workspace.getConfiguration('eulerCompanion');
	const runCommand = config.get<string[]>('runCommand') ?? [];
	const timeoutSeconds = Math.min(3600, Math.max(1, config.get<number>('runTimeoutSeconds') ?? 60));

	if (activeRun) {
		void vscode.window.showInformationMessage('Euler Companion: a solution is already running. Stop it from its notification first.');
		return;
	}
	s.output.show(true);
	s.output.appendLine(`--- Run ${name} ---`);
	const cts = new AbortController();
	activeRun = cts;
	const result = await vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Notification, title: `Running ${name}`, cancellable: true },
		(_p, token) => {
			token.onCancellationRequested(() => cts.abort());
			return runSolution(
				{
					file,
					problem: id,
					cwd: folder,
					runCommand: Array.isArray(runCommand) ? runCommand.map(String) : [],
					timeoutMs: timeoutSeconds * 1000,
					platform: process.platform,
					output: s.output,
					isTrusted: vscode.workspace.isTrusted,
				},
				cts.signal,
			);
		},
	).then(
		(r) => {
			activeRun = undefined;
			return r;
		},
		(err: unknown) => {
			activeRun = undefined;
			throw err;
		},
	);
	switch (result.kind) {
		case 'refused':
			void vscode.window.showWarningMessage(`Euler Companion: ${result.reason}`);
			break;
		case 'missingInterpreter':
			void vscode.window
				.showErrorMessage(
					`Euler Companion: "${result.command}" was not found. Install it, or set the command to use in the "eulerCompanion.runCommand" setting.`,
					'Open Settings',
				)
				.then((c) => {
					if (c) {
						void vscode.commands.executeCommand('workbench.action.openSettings', 'eulerCompanion.runCommand');
					}
				});
			break;
		case 'finished':
			if (result.lastLine !== undefined) {
				s.suggestions.set(id, result.lastLine);
			} else {
				s.suggestions.delete(id);
			}
			if (result.timedOut) {
				void vscode.window.showWarningMessage(`Euler Companion: ${name} was stopped after ${timeoutSeconds} s.`);
			} else {
				offerSubmitFromRun(s, id, result.exitCode, result.lastLine);
			}
			break;
	}
}

/**
 * After a clean run, offers "Submit this answer" with the run's last output line. The button only
 * opens the confirmation modal (it skips the answer box); nothing is sent without that confirmation.
 * Offered only when Submit is switched on, the program exited with code 0, the last line is a
 * valid answer, and the problem is not already marked Solved.
 */
function offerSubmitFromRun(s: Services, id: number, exitCode: number | null, lastLine: string | undefined): void {
	// The untouched template prints None (Python) or null/undefined (JavaScript): not an answer.
	const placeholder = lastLine !== undefined && /^(none|null|undefined)$/i.test(lastLine.trim());
	if (!s.features.submit || exitCode !== 0 || lastLine === undefined || placeholder || s.progress.isSolved(id)) {
		return;
	}
	const normalised = normaliseAnswer(lastLine);
	if (!normalised.ok) {
		return;
	}
	const value = normalised.value;
	void vscode.window
		.showInformationMessage(`Problem ${id} finished. Last line of output: ${value}`, 'Submit this answer')
		.then(async (choice) => {
			if (choice !== 'Submit this answer') {
				return;
			}
			try {
				if (await ensureSignedIn(s)) {
					await withSignInRetry(s, () => submitCommand(s, id, value));
				}
			} catch (err) {
				reportError(s, 'eulerCompanion.submitAnswer', err);
			}
		});
}

// ---------------------------------------------------------------------------------------------
// Account: sign in, sign out, sync, submit

function setSignedInContext(signedIn: boolean): void {
	void vscode.commands.executeCommand('setContext', 'eulerCompanion.signedIn', signedIn);
}

/** A SessionAccess over cookies held only in memory, used to verify a fresh sign-in. */
function memorySession(initial: Cookies): SessionAccess & { current: Cookies | undefined } {
	const m = {
		current: { ...initial } as Cookies | undefined,
		read: async () => (m.current ? { ...m.current } : undefined),
		write: async (c: Cookies | undefined) => {
			m.current = c ? { ...c } : undefined;
		},
	};
	return m;
}

async function signIn(s: Services): Promise<boolean> {
	const configured = vscode.workspace.getConfiguration('eulerCompanion').get<string>('browserPath') ?? '';
	const browserPath = findBrowser(configured, { platform: process.platform, env: process.env, exists: (p) => existsSync(p) });
	if (!browserPath) {
		const choice = await vscode.window.showErrorMessage(
			'Euler Companion: signing in needs Chrome, Edge, Brave or Chromium installed. If you have one in a non-standard place, set "eulerCompanion.browserPath".',
			'Open Settings',
		);
		if (choice) {
			void vscode.commands.executeCommand('workbench.action.openSettings', 'eulerCompanion.browserPath');
		}
		return false;
	}

	const verify = async (candidate: Cookies): Promise<Cookies | undefined> => {
		const mem = memorySession(candidate);
		try {
			// minimal=connected names the signed-in member (never logged); empty when signed out.
			const res = await s.client.getAuthed(paths.minimalConnected, mem);
			return isConnectedReply(res.body) ? mem.current : undefined;
		} catch (err) {
			if (!(err instanceof SignedOutError)) {
				s.log(`sign-in check failed: ${err instanceof Error ? err.name : 'Error'}`);
			}
			return undefined;
		}
	};

	if (activeSignIn) {
		void vscode.window.showInformationMessage('Euler Companion: a sign-in window is already open.');
		return false;
	}
	const cancel = new AbortController();
	const running = vscode.window.withProgress(
		{
			location: vscode.ProgressLocation.Notification,
			title: 'Sign in to Project Euler in the browser window that just opened.',
			cancellable: true,
		},
		(_p, token) => {
			token.onCancellationRequested(() => cancel.abort());
			return signInWithBrowser({
				browserPath,
				verify,
				timeoutMs: LOGIN_TIMEOUT_MS,
				cancel: cancel.signal,
				spawn,
				tmpDir: os.tmpdir(),
				log: s.log,
			});
		},
	);
	activeSignIn = { cancel, done: running };
	let result: Awaited<typeof running>;
	try {
		result = await running;
	} finally {
		activeSignIn = undefined;
	}

	s.log(`Sign-in: ended (${result.kind === 'signedIn' ? 'signed in' : result.kind}).`);
	switch (result.kind) {
		case 'signedIn':
			await s.session.withLock(() => s.session.write(result.cookies));
			setSignedInContext(true);
			void vscode.window.showInformationMessage('Euler Companion: signed in to Project Euler.');
			void autoSync(s);
			return true;
		case 'timeout':
			void vscode.window.showWarningMessage('Euler Companion: sign-in timed out. Run "Euler: Sign In" to try again.');
			return false;
		case 'closed':
			void vscode.window.showInformationMessage('Euler Companion: the sign-in window was closed before signing in.');
			return false;
		case 'failed':
			void vscode.window.showErrorMessage(`Euler Companion: could not start the sign-in browser. ${result.reason}`);
			return false;
		case 'cancelled':
			return false;
	}
}

async function signOut(s: Services): Promise<void> {
	let toldSite = false;
	try {
		await s.session.withLock(async () => {
			try {
				const about = await s.client.getAuthed(paths.about, s.session);
				const token = parseSignOutToken(about.body);
				if (!token) {
					throw new PageChangedError('Sign-out form not found');
				}
				const reply = await s.client.postAuthed(paths.signOut, { csrf_token: token }, s.session);
				// Only call it done if the reply no longer shows the signed-in sign-out form.
				toldSite = !isSignedIn(reply.body);
			} catch (err) {
				// SignedOutError: the site already considers this session signed out.
				toldSite = err instanceof SignedOutError;
				if (!toldSite) {
					s.log(`sign-out request failed: ${err instanceof Error ? err.name : 'Error'}`);
				}
			} finally {
				// Inside the lock, so no other window can write the cookies back afterwards.
				await s.session.clear();
			}
		});
	} catch (err) {
		// The lock could not be taken: still delete the cookies.
		s.log(`sign-out lock failed: ${err instanceof Error ? err.name : 'Error'}`);
		await s.session.clear();
	} finally {
		setSignedInContext(false);
	}
	if (toldSite) {
		void vscode.window.showInformationMessage('Euler Companion: signed out.');
	} else {
		void vscode.window.showWarningMessage(
			'Euler Companion: signed out in VS Code, but Project Euler could not be told. To be sure, remove the persistent login from your Account page on projecteuler.net.',
		);
	}
}

/** Deletes the stored cookies under the session lock (falls back to an unlocked delete). */
async function clearSession(s: Services): Promise<void> {
	await s.session.withLock(() => s.session.clear()).catch(() => s.session.clear());
	setSignedInContext(false);
}

/**
 * Runs a signed-in command. On SignedOutError: clear the stored cookies, offer "Open" (Sign In),
 * and if sign-in succeeds repeat the command once (6.4 "When signed out").
 */
/**
 * Before Submit asks for an answer: with no stored session, offer Sign In first, so the member
 * is not asked for the answer, signed in, and then asked again. True when a session is stored.
 */
async function ensureSignedIn(s: Services): Promise<boolean> {
	if (await s.session.hasSession().catch(() => false)) {
		return true;
	}
	const choice = await vscode.window.showInformationMessage(
		'Euler Companion: sign in to Project Euler to submit answers.',
		'Sign In',
	);
	return choice === 'Sign In' && (await signIn(s));
}

async function withSignInRetry(s: Services, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		return;
	} catch (err) {
		if (!(err instanceof SignedOutError)) {
			throw err;
		}
	}
	await clearSession(s);
	const choice = await vscode.window.showWarningMessage('Euler Companion: sign in to Project Euler to continue.', 'Sign In');
	if (choice !== 'Sign In' || !(await signIn(s))) {
		return;
	}
	try {
		await run();
	} catch (err) {
		if (err instanceof SignedOutError) {
			await clearSession(s);
			void vscode.window.showWarningMessage('Euler Companion: Project Euler still reports you as signed out.');
			return;
		}
		throw err;
	}
}

/** Whether this window has already tried its automatic sidebar Sync. */
let autoSyncTried = false;

/** The first time the sidebar is shown in this window, sync automatically (see autoSync). */
function autoSyncOnce(s: Services): void {
	if (autoSyncTried || !s.features.sync) {
		return;
	}
	autoSyncTried = true;
	void autoSync(s);
}

/**
 * A quiet Sync that the member did not click: only when Sync is switched on, only when already
 * signed in (it never opens the sign-in browser), and only when no window has synced within
 * AUTO_SYNC_MIN_AGE_MS. Says nothing on success; reports dropped Hand Marks and an unrecognised
 * page as a manual Sync would. A signed-out reply clears the stored cookies without a prompt.
 */
async function autoSync(s: Services): Promise<void> {
	if (!s.features.sync || !s.sync.autoSyncDue() || !(await s.session.hasSession().catch(() => false))) {
		return;
	}
	try {
		const r = await s.sync.sync();
		if (r.kind === 'synced') {
			s.log(`auto sync: ${r.solvedCount} solved`);
			const notice = droppedNotice(r.dropped);
			if (notice) {
				void vscode.window.showWarningMessage(notice);
			}
		} else if (r.kind === 'pageChanged') {
			void vscode.window.showWarningMessage(
				"Euler Companion: Project Euler's reply about your solved problems was not recognised, so your solved list was left as it was. The site may have changed.",
			);
		}
	} catch (err) {
		if (err instanceof SignedOutError) {
			await clearSession(s);
			return;
		}
		s.log(`auto sync failed: ${err instanceof Error ? err.name : 'Error'}`);
	}
}

async function syncCommand(s: Services): Promise<void> {
	const r = await vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Window, title: 'Syncing solved status from Project Euler' },
		() => s.sync.sync(),
	);
	switch (r.kind) {
		case 'tooSoon':
			void vscode.window.showInformationMessage(
				`Euler Companion: synced recently. Try again in ${Math.ceil(r.waitMs / 1000)} s.`,
			);
			break;
		case 'pageChanged':
			void vscode.window.showWarningMessage(
				"Euler Companion: Project Euler's reply about your solved problems was not recognised, so your solved list was left as it was. The site may have changed.",
			);
			break;
		case 'synced': {
			void vscode.window.showInformationMessage(`Euler Companion: synced. ${r.solvedCount} ${r.solvedCount === 1 ? 'problem' : 'problems'} solved.`);
			const notice = droppedNotice(r.dropped);
			if (notice) {
				void vscode.window.showWarningMessage(notice);
			}
			break;
		}
	}
}

async function submitCommand(s: Services, id: number, preset?: string): Promise<void> {
	const r = await s.submit.submit(id, s.suggestions.get(id), preset);
	switch (r.kind) {
		case 'busy':
			void vscode.window.showInformationMessage('Euler Companion: a submission is already in progress.');
			break;
		case 'coolingDown':
			void vscode.window.showInformationMessage(
				`Euler Companion: wait ${r.secondsLeft} s before submitting another answer.`,
			);
			break;
		case 'cancelled':
			break;
		case 'alreadySolved':
			void vscode.window.showInformationMessage(`Euler Companion: Project Euler already shows Problem ${id} as solved.`);
			break;
		case 'pageUnknown':
			void vscode.window.showWarningMessage(
				`Euler Companion: the page for Problem ${id} was not recognised, so nothing was sent. An outline of the page (no answers or tokens) is in the "Euler Companion Log" output panel.`,
			);
			break;
		case 'correct':
			void vscode.window.showInformationMessage(`Congratulations! Project Euler accepted your answer to Problem ${id}.`);
			break;
		case 'wrong':
			void vscode.window.showWarningMessage(
				`Euler Companion: Project Euler says that answer to Problem ${id} is not correct. You can try again in 60 seconds.`,
			);
			break;
		case 'unknown':
			void vscode.window.showWarningMessage(
				"The site's reply was not recognised. Check the problem on projecteuler.net before trying again.",
			);
			break;
	}
}

// ---------------------------------------------------------------------------------------------
// Errors

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

function reportError(s: Services, command: string, err: unknown): void {
	s.log(`${command} failed: ${err instanceof Error ? err.name : 'Error'}`);
	void vscode.window.showErrorMessage(`Euler Companion: ${messageOf(err)}`);
}
