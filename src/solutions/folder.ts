// The VS Code side of the Solutions Folder (PLAN.md 5.9): reading the setting, the one-time
// first-use question, and watching the folder for Solution Files appearing or disappearing.
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { DEFAULT_SOLUTIONS_FOLDER } from '../constants';
import { listSolutionFolder, problemIdsWithFiles, resolveSolutionsFolder, samePath, type Language } from './files';

export { samePath };

const SECTION = 'eulerCompanion';

export function configuredLanguage(): Language {
	const v = vscode.workspace.getConfiguration(SECTION).get<string>('language');
	return v === 'javascript' ? 'javascript' : 'python';
}

/** The folder from settings if it is set and valid; never prompts. */
export function currentSolutionsFolder(): string | undefined {
	const setting = vscode.workspace.getConfiguration(SECTION).get<string>('solutionsFolder') ?? '';
	const r = resolveSolutionsFolder(setting, os.homedir());
	return r.ok ? r.path : undefined;
}

/**
 * The Solutions Folder, asking once when the setting is empty (5.9). Returns undefined when the
 * user cancels or the setting is invalid (an error is shown).
 */
export async function ensureSolutionsFolder(): Promise<string | undefined> {
	const config = vscode.workspace.getConfiguration(SECTION);
	const setting = config.get<string>('solutionsFolder') ?? '';
	const r = resolveSolutionsFolder(setting, os.homedir());
	if (r.ok) {
		await fs.mkdir(r.path, { recursive: true });
		return r.path;
	}
	if (r.reason !== 'empty') {
		void vscode.window.showErrorMessage(`Euler Companion: the "eulerCompanion.solutionsFolder" setting is not valid. ${r.reason}`);
		return undefined;
	}

	const useDefault = `Use ${DEFAULT_SOLUTIONS_FOLDER}`;
	const browse = 'Browse…';
	const choice = await vscode.window.showInformationMessage(
		'Where should Euler Companion keep your Solution Files? You can change this later in Settings.',
		{ modal: true },
		useDefault,
		browse,
	);
	let chosen: string | undefined;
	if (choice === useDefault) {
		chosen = DEFAULT_SOLUTIONS_FOLDER;
	} else if (choice === browse) {
		const picked = await vscode.window.showOpenDialog({
			canSelectFiles: false,
			canSelectFolders: true,
			canSelectMany: false,
			openLabel: 'Use this folder',
			title: 'Folder for your Project Euler Solution Files',
		});
		chosen = picked?.[0]?.fsPath;
	}
	if (!chosen) {
		return undefined; // cancelled: create nothing, ask again next time
	}
	const resolved = resolveSolutionsFolder(chosen, os.homedir());
	if (!resolved.ok) {
		void vscode.window.showErrorMessage(`Euler Companion: ${resolved.reason}`);
		return undefined;
	}
	await fs.mkdir(resolved.path, { recursive: true });
	await config.update('solutionsFolder', chosen, vscode.ConfigurationTarget.Global);
	return resolved.path;
}

/**
 * Keeps the set of problem ids that have a Solution File, by watching the Solutions Folder
 * (whether or not it is part of the open workspace).
 */
export class SolutionsIndex implements vscode.Disposable {
	private ids = new Set<number>();
	private names: string[] = [];
	private watcher: vscode.FileSystemWatcher | undefined;
	private folder: string | undefined;
	private readonly emitter = new vscode.EventEmitter<void>();
	private readonly configSub: vscode.Disposable;
	private rescanTimer: ReturnType<typeof setTimeout> | undefined;

	readonly onDidChange = this.emitter.event;

	constructor() {
		this.configSub = vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration(`${SECTION}.solutionsFolder`)) {
				void this.reset();
			}
		});
		void this.reset();
	}

	withFiles(): ReadonlySet<number> {
		return this.ids;
	}

	fileNames(): readonly string[] {
		return this.names;
	}

	/** The Solutions Folder being watched, if the setting is set and valid. */
	folderPath(): string | undefined {
		return this.folder;
	}

	/** Full paths of every Solution File (files directly in the Solutions Folder named `NNNN-…` or `NNNN.…`). */
	solutionFilePaths(): string[] {
		const folder = this.folder;
		if (!folder) {
			return [];
		}
		return this.names.filter((n) => problemIdsWithFiles([n]).size > 0).map((n) => path.join(folder, n));
	}

	/** True when `fsPath` is a Solution File directly in the Solutions Folder. */
	isSolutionFile(fsPath: string): boolean {
		const folder = this.folder;
		return (
			folder !== undefined &&
			samePath(path.dirname(fsPath), folder) &&
			problemIdsWithFiles([path.basename(fsPath)]).size > 0
		);
	}

	/** Re-reads the folder now (after creating a file, for example). */
	async rescan(): Promise<void> {
		const folder = this.folder;
		const names = folder ? await listSolutionFolder(folder) : [];
		if (folder !== this.folder) {
			return; // the setting changed meanwhile
		}
		const namesChanged = names.length !== this.names.length || names.some((n, i) => n !== this.names[i]);
		this.names = names;
		const next = problemIdsWithFiles(names);
		const changed = namesChanged || next.size !== this.ids.size || [...next].some((id) => !this.ids.has(id));
		this.ids = next;
		if (changed) {
			this.emitter.fire();
		}
	}

	private scheduleRescan(): void {
		if (this.rescanTimer) {
			clearTimeout(this.rescanTimer);
		}
		this.rescanTimer = setTimeout(() => void this.rescan(), 150);
	}

	private async reset(): Promise<void> {
		this.watcher?.dispose();
		this.watcher = undefined;
		const configured = currentSolutionsFolder();
		// Store it in VS Code's own spelling (lower-case drive letter on Windows), so the paths given
		// to `when` clauses and compared with editor URIs match exactly.
		this.folder = configured === undefined ? undefined : vscode.Uri.file(configured).fsPath;
		if (this.folder) {
			const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.folder), '*'));
			w.onDidCreate(() => this.scheduleRescan());
			w.onDidDelete(() => this.scheduleRescan());
			w.onDidChange(() => this.scheduleRescan());
			this.watcher = w;
		}
		await this.rescan();
	}

	dispose(): void {
		if (this.rescanTimer) {
			clearTimeout(this.rescanTimer);
		}
		this.watcher?.dispose();
		this.configSub.dispose();
		this.emitter.dispose();
	}
}
