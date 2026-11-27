import { defineConfig } from '@vscode/test-cli';

export default defineConfig([
	{
		// Release behaviour: Sync and Submit switched off.
		label: 'default',
		files: 'out/test/*.test.js',
	},
	{
		// Development behaviour with EULER_COMPANION_DEV_FEATURES set, as in the
		// "account features ON" launch configuration. Makes no network request.
		label: 'account-features',
		files: 'out/test/features/*.test.js',
		env: { EULER_COMPANION_DEV_FEATURES: 'sync,submit' },
	},
]);
