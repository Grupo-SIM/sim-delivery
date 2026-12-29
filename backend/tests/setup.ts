import "./support/network";
import { isLocal } from "./support/loopback";

/**
 * Global test bootstrap (registered via bunfig.toml `[test] preload`). It runs before any test imports the `sql`
 * client, which reads DATABASE_URL when it loads.
 *
 * Bun loads `backend/.env`, and its DATABASE_URL may be a remote server. Only the disposable runner
 * (`scripts/test-runner.ts`) provides a database; every other run gets an address where nothing listens.
 */
if (!process.env.TEMPLATE_DISPOSABLE_TEST_RUN) {
	process.env.DATABASE_URL = "postgresql://unit-tests-have-no-database@127.0.0.1:1/none";
} else if (!isLocal(process.env.DATABASE_URL ?? "postgresql://missing.invalid")) {
	throw new Error("Tests only run against a disposable database on this machine");
}

// Unit tests build absolute URLs from APP_URL (e.g. review links); give them a stable origin when the environment has none.
process.env.APP_URL ??= "http://localhost:3000";
