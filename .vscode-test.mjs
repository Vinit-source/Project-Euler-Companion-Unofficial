import { defineConfig } from '@vscode/test-cli';
import * as os from 'node:os';
import * as path from 'node:path';

// VS Code puts its IPC socket in the user data folder, and macOS limits socket paths to 103
// characters. The default (.vscode-test/user-data in the checkout) is too long on CI runners.
const launchArgs = [`--user-data-dir=${path.join(os.tmpdir(), 'ec-vscode-test')}`];

export default defineConfig([
	{
		// Release behaviour: Sync and Submit switched on (approved by the Project Euler team).
		label: 'default',
		files: 'out/test/*.test.js',
		launchArgs,
	},
	{
		// With EULER_COMPANION_DEV_FEATURES set, as in the "account features ON" launch
		// configuration. Makes no network request.
		label: 'account-features',
		files: 'out/test/features/*.test.js',
		env: { EULER_COMPANION_DEV_FEATURES: 'sync,submit' },
		launchArgs,
	},
]);
