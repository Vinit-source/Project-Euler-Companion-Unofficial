// Problem tabs: one webview panel per problem (PLAN.md 5.7, 6.4 "Webview").
// The webview is inert: scripts, forms and command URIs are off, and there is no message passing.
import * as vscode from 'vscode';
import { PROBLEM_VIEW_TYPE } from '../constants';
import type { ProblemService } from '../problems/service';
import { NotFoundError } from '../site/errors';
import { renderMath } from './math';
import { buildMessagePage, buildProblemPage, problemLabel } from './page';
import { listImageUrls, sanitizeProblemHtml } from './sanitize';

const MAX_IMAGES_PER_PROBLEM = 20;

interface Entry {
	readonly panel: vscode.WebviewPanel;
	readonly title: string;
	disposed: boolean;
	/** The last render ended in an error page; the next open() renders again. */
	failed: boolean;
	/** Incremented per render so a stale render never overwrites a newer one. */
	generation: number;
	readonly subscriptions: vscode.Disposable[];
}

export class ProblemPanels implements vscode.Disposable {
	private readonly extensionUri: vscode.Uri;
	private readonly service: ProblemService;
	private readonly imageDir: string;
	private readonly entries = new Map<number, Entry>();
	private readonly opening = new Map<number, Promise<void>>();
	private disposed = false;

	constructor(extensionUri: vscode.Uri, service: ProblemService, imageDir: string) {
		this.extensionUri = extensionUri;
		this.service = service;
		this.imageDir = imageDir;
	}

	/** Opens the problem in its own tab, or reveals the existing tab. */
	open(id: number): Promise<void> {
		const existing = this.entries.get(id);
		if (existing) {
			this.revealExisting(existing, id);
			return Promise.resolve();
		}
		const pending = this.opening.get(id);
		if (pending) {
			return pending;
		}
		const p = this.create(id).finally(() => this.opening.delete(id));
		this.opening.set(id, p);
		return p;
	}

	/** Problem id of the active problem tab, if a problem tab is active. */
	activeProblemId(): number | undefined {
		for (const [id, entry] of this.entries) {
			if (entry.panel.active) {
				return id;
			}
		}
		return undefined;
	}

	dispose(): void {
		this.disposed = true;
		for (const entry of [...this.entries.values()]) {
			entry.panel.dispose();
		}
		this.entries.clear();
		this.opening.clear();
	}

	private revealExisting(entry: Entry, id: number): void {
		// No column argument: reveal keeps the tab where it is.
		entry.panel.reveal(undefined, false);
		if (entry.failed) {
			void this.render(id, entry);
		}
	}

	private async create(id: number): Promise<void> {
		const title = await this.titleFor(id);
		if (this.disposed) {
			return;
		}
		// A double-click may have created the panel while the title was loading.
		const raced = this.entries.get(id);
		if (raced) {
			this.revealExisting(raced, id);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			PROBLEM_VIEW_TYPE,
			title,
			{ viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
			{
				enableScripts: false,
				enableCommandUris: false,
				enableForms: false,
				localResourceRoots: [vscode.Uri.file(this.imageDir), vscode.Uri.joinPath(this.extensionUri, 'media')],
				enableFindWidget: true,
				retainContextWhenHidden: false,
			},
		);
		panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'euler.svg');

		const entry: Entry = { panel, title, disposed: false, failed: false, generation: 0, subscriptions: [] };
		entry.subscriptions.push(
			panel.onDidDispose(() => {
				entry.disposed = true;
				if (this.entries.get(id) === entry) {
					this.entries.delete(id);
				}
				for (const s of entry.subscriptions) {
					s.dispose();
				}
				entry.subscriptions.length = 0;
			}),
		);
		this.entries.set(id, entry);

		await this.render(id, entry);
	}

	/** Tab title from the list; loads the list once if needed; falls back to `Problem N`. */
	private async titleFor(id: number): Promise<string> {
		const fallback = `Problem ${id}`;
		try {
			let summary = this.service.summary(id);
			if (!summary) {
				await this.service.getList();
				summary = this.service.summary(id);
			}
			return summary ? problemLabel(id, summary.title) : fallback;
		} catch {
			return fallback;
		}
	}

	private async render(id: number, entry: Entry): Promise<void> {
		const generation = ++entry.generation;
		const stale = () => entry.disposed || this.disposed || generation !== entry.generation;
		const webview = entry.panel.webview;

		entry.failed = false;
		webview.html = buildMessagePage({
			title: entry.title,
			message: `Loading Problem ${id}…`,
			cspSource: webview.cspSource,
		});

		try {
			const html = await this.service.getProblemHtml(id);
			if (stale()) {
				return;
			}

			const images = new Map<string, string>();
			// A cap keeps one odd page from triggering many downloads; the rest show as alt text + link.
			for (const url of listImageUrls(html).slice(0, MAX_IMAGES_PER_PROBLEM)) {
				const localPath = await this.service.getImage(url);
				if (stale()) {
					return;
				}
				if (localPath) {
					images.set(url, webview.asWebviewUri(vscode.Uri.file(localPath)).toString());
				}
			}

			const bodyHtml = renderMath(sanitizeProblemHtml(html, { imageSrc: (u) => images.get(u) }));
			const katexCssUri = webview
				.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'katex', 'katex.min.css'))
				.toString();
			const summary = this.service.summary(id);
			const page = buildProblemPage({
				id,
				title: summary?.title ?? '',
				bodyHtml,
				cspSource: webview.cspSource,
				katexCssUri,
			});
			if (stale()) {
				return;
			}
			webview.html = page;
		} catch (err) {
			if (stale()) {
				return;
			}
			entry.failed = true;
			// Never show the raw error: it may contain URLs or other detail.
			const message =
				err instanceof NotFoundError
					? `Project Euler has no Problem ${id}.`
					: `Could not load Problem ${id}. Check your connection and try again.`;
			webview.html = buildMessagePage({ title: entry.title, message, cspSource: webview.cspSource });
		}
	}
}
