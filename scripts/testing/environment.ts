/**
 * Allowlist: the shell and local .env files name a company, its URLs and real credentials, which would both hide the
 * failures of an image built without a company and reach external services.
 */
export function testEnvironment(run: string, databaseUrl: string): Record<string, string | undefined> {
	return {
		BETTER_AUTH_SECRETS: "1:local-disposable-test-secret-with-more-than-32-characters",
		// Bun refuses `test.only` in CI, which would silently skip the rest of the file.
		CI: "true",
		// Set but empty, so the .env Bun loads in each workspace cannot fill them.
		COMPANY_SLUG: "",
		DATABASE_URL: databaseUrl,
		// `packages/sql` loads the .env of the current directory by itself.
		DOTENV_CONFIG_PATH: "/dev/null",
		DOTENV_CONFIG_QUIET: "true",
		HOME: process.env.HOME,
		NODE_ENV: "test",
		PATH: process.env.PATH,
		TEMPLATE_DISPOSABLE_TEST_RUN: run,
		TMPDIR: process.env.TMPDIR,
		VITE_API_URL: "",
		VITE_APP_URL: "",
		VITE_COMPANY_SLUG: "",
	};
}
