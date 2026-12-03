// Feature switches (PLAN.md section 5.5, docs/adr/0002). These are the release defaults and are
// deliberately not user settings. The Project Euler team approved Sync and Submit on 2026-12-03,
// so both are on. A development host can still force a switch on via an env variable.

export interface Features {
	readonly sync: boolean;
	readonly submit: boolean;
}

export const FEATURES: Features = Object.freeze({ sync: true, submit: true });

export const DEV_FEATURES_ENV = 'EULER_COMPANION_DEV_FEATURES';

/**
 * Returns the switches in effect. `isDevelopment` is true for ExtensionMode.Development and Test
 * (never for an installed .vsix, which runs in Production). It was
 * `context.extensionMode === ExtensionMode.Development`; outside development the env variable
 * is ignored.
 */
export function resolveFeatures(isDevelopment: boolean, env: Record<string, string | undefined>): Features {
	if (!isDevelopment) {
		return FEATURES;
	}
	const wanted = new Set(
		(env[DEV_FEATURES_ENV] ?? '')
			.split(',')
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean),
	);
	return Object.freeze({
		sync: FEATURES.sync || wanted.has('sync'),
		submit: FEATURES.submit || wanted.has('submit'),
	});
}
