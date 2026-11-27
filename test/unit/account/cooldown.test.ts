import { describe, expect, it } from 'vitest';
import { Cooldown } from '../../../src/account/cooldown';
import { COOLDOWN_KEY, WRONG_ANSWER_COOLDOWN_MS } from '../../../src/constants';
import { MemoryMemento } from '../../../src/util';

const T0 = 1_700_000_000_000;

function fakeClock(start = T0): { now: () => number; set: (t: number) => void; advance: (ms: number) => void } {
	let t = start;
	return {
		now: () => t,
		set: (v) => {
			t = v;
		},
		advance: (ms) => {
			t += ms;
		},
	};
}

describe('Cooldown', () => {
	it('is inactive by default', () => {
		const clock = fakeClock();
		expect(new Cooldown(new MemoryMemento(), clock.now).remainingMs()).toBe(0);
	});

	it('start() gives the full 60 000 ms and stores an expiry time', async () => {
		const state = new MemoryMemento();
		const clock = fakeClock();
		const cooldown = new Cooldown(state, clock.now);
		await cooldown.start();
		expect(WRONG_ANSWER_COOLDOWN_MS).toBe(60_000);
		expect(cooldown.remainingMs()).toBe(60_000);
		expect(state.get(COOLDOWN_KEY)).toBe(T0 + 60_000);
	});

	it('counts down with the clock', async () => {
		const clock = fakeClock();
		const cooldown = new Cooldown(new MemoryMemento(), clock.now);
		await cooldown.start();
		clock.advance(1_500);
		expect(cooldown.remainingMs()).toBe(58_500);
		clock.advance(30_000);
		expect(cooldown.remainingMs()).toBe(28_500);
	});

	it('still applies after re-creating the Cooldown from the same stored state', async () => {
		const state = new MemoryMemento();
		const clock = fakeClock();
		await new Cooldown(state, clock.now).start();
		clock.advance(20_000);
		expect(new Cooldown(state, clock.now).remainingMs()).toBe(40_000);
	});

	it('expires to 0', async () => {
		const clock = fakeClock();
		const cooldown = new Cooldown(new MemoryMemento(), clock.now);
		await cooldown.start();
		clock.advance(60_000);
		expect(cooldown.remainingMs()).toBe(0);
		clock.advance(10 * 60_000);
		expect(cooldown.remainingMs()).toBe(0);
	});

	it('restarting resets the full window', async () => {
		const clock = fakeClock();
		const cooldown = new Cooldown(new MemoryMemento(), clock.now);
		await cooldown.start();
		clock.advance(45_000);
		await cooldown.start();
		expect(cooldown.remainingMs()).toBe(60_000);
	});

	it('a clock moved backwards neither clears it nor makes it exceed 60 000', async () => {
		const clock = fakeClock();
		const cooldown = new Cooldown(new MemoryMemento(), clock.now);
		await cooldown.start();
		clock.set(T0 - 60 * 60_000);
		expect(cooldown.remainingMs()).toBe(60_000);
	});

	it.each([
		['NaN', NaN],
		['Infinity', Infinity],
		['a string', 'abc'],
		['null', null],
		['an object', { until: T0 + 1000 }],
	])('treats a stored %s as no cool-down', async (_label, value) => {
		const state = new MemoryMemento();
		await state.update(COOLDOWN_KEY, value);
		const clock = fakeClock();
		expect(new Cooldown(state, clock.now).remainingMs()).toBe(0);
	});
});

describe('Cooldown mirror file (review fix: second window sees it at once)', () => {
	it('a second window with its own (stale) state sees a cool-down started by the first', async () => {
		const { mkdtempSync, rmSync } = await import('node:fs');
		const { join } = await import('node:path');
		const { tmpdir } = await import('node:os');
		const { MemoryMemento } = await import('../../../src/util');
		const { Cooldown } = await import('../../../src/account/cooldown');
		const dir = mkdtempSync(join(tmpdir(), 'euler-cooldown-'));
		try {
			const file = join(dir, 'cooldown');
			let t = 1_000_000;
			const now = () => t;
			const windowA = new Cooldown(new MemoryMemento(), now, file);
			const windowB = new Cooldown(new MemoryMemento(), now, file); // globalState not yet propagated
			expect(windowB.remainingMs()).toBe(0);
			await windowA.start();
			expect(windowB.remainingMs()).toBe(60_000);
			t += 59_000;
			expect(windowB.remainingMs()).toBe(1_000);
			t += 1_000;
			expect(windowB.remainingMs()).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('ignores a missing or garbage mirror file', async () => {
		const { MemoryMemento } = await import('../../../src/util');
		const { Cooldown } = await import('../../../src/account/cooldown');
		expect(new Cooldown(new MemoryMemento(), () => 5, '/nonexistent/dir/cooldown').remainingMs()).toBe(0);
	});
});
