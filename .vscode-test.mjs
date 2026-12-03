import { defineConfig } from '@vscode/test-cli';

export default defineConfig([
	{
		// Release behaviour: Sync and Submit switched on (approved by the Project Euler team).
		label: 'default',
		files: 'out/test/*.test.js',
	},
	{
		// With EULER_COMPANION_DEV_FEATURES set, as in the "account features ON" launch
		// configuration. Makes no network request.
		label: 'account-features',
		files: 'out/test/features/*.test.js',
		env: { EULER_COMPANION_DEV_FEATURES: 'sync,submit' },
	},
]);
