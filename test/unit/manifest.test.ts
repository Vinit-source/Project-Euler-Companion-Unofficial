import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'));

describe('manifest', () => {
	it('shows a Sync button in the Problems view title only when sync is switched on', () => {
		const entry = pkg.contributes.menus['view/title'].find((m: { command: string }) => m.command === 'eulerCompanion.syncProgress');
		expect(entry).toBeDefined();
		expect(entry.when).toContain('view == eulerCompanion.problems');
		expect(entry.when).toContain('eulerCompanion.feature.sync');
	});

	it('hides account commands from the Command Palette unless their feature is on', () => {
		const palette = Object.fromEntries(pkg.contributes.menus.commandPalette.map((m: { command: string; when: string }) => [m.command, m.when]));
		expect(palette['eulerCompanion.syncProgress']).toBe('eulerCompanion.feature.sync');
		expect(palette['eulerCompanion.submitAnswer']).toBe('eulerCompanion.feature.submit');
	});

	it('has a Marketplace icon file and a matching banner', () => {
		expect(pkg.icon).toBe('media/icon.png');
		expect(existsSync(join(__dirname, '..', '..', pkg.icon))).toBe(true);
		expect(pkg.galleryBanner).toEqual({ color: '#1d2a3d', theme: 'dark' });
	});

	it('offers Sign In only when signed out and Sign Out only when signed in', () => {
		const palette = Object.fromEntries(pkg.contributes.menus.commandPalette.map((m: { command: string; when: string }) => [m.command, m.when]));
		expect(palette['eulerCompanion.signIn']).toContain('!eulerCompanion.signedIn');
		expect(palette['eulerCompanion.signOut']).toMatch(/(^|&& )eulerCompanion\.signedIn$/);
	});

	it('shows a loading message with a Refresh link while the sidebar is empty', () => {
		const welcome = pkg.contributes.viewsWelcome.find((w: { view: string }) => w.view === 'eulerCompanion.problems');
		expect(welcome.contents).toContain('command:eulerCompanion.refreshProblems');
		expect(pkg.pricing).toBe('Free');
	});
});
