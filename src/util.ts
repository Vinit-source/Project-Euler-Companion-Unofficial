// Small shapes that let pure modules use VS Code services without importing `vscode`.

/** The subset of `vscode.Memento` (globalState) the pure modules use. */
export interface MementoLike {
	get<T>(key: string): T | undefined;
	update(key: string, value: unknown): Thenable<void>;
}

export interface DisposableLike {
	dispose(): void;
}

/** A minimal event emitter with the same calling shape as `vscode.EventEmitter`. */
export class Emitter<T> {
	private listeners = new Set<(value: T) => void>();

	readonly event = (listener: (value: T) => void): DisposableLike => {
		this.listeners.add(listener);
		return { dispose: () => this.listeners.delete(listener) };
	};

	fire(value: T): void {
		for (const l of [...this.listeners]) {
			l(value);
		}
	}

	dispose(): void {
		this.listeners.clear();
	}
}

/** An in-memory MementoLike for tests and for fallbacks. */
export class MemoryMemento implements MementoLike {
	private data = new Map<string, unknown>();
	get<T>(key: string): T | undefined {
		return this.data.get(key) as T | undefined;
	}
	update(key: string, value: unknown): Thenable<void> {
		if (value === undefined) {
			this.data.delete(key);
		} else {
			this.data.set(key, structuredClone(value));
		}
		return Promise.resolve();
	}
}
