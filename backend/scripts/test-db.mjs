// Starts a throwaway MySQL with empty Relive tables, runs a command against it, and throws it away again:
//   npm test -w backend                                         all tests
//   node scripts/test-db.mjs npx vitest run src/app.e2e.test.ts one file
// Nothing to set up, and nothing real is touched: the address is always this computer's. The first run downloads MySQL
// (about 250 MB, kept for later). Mock providers, no Turnstile and no email, so nothing is billed or sent.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDB } from "mysql-memory-server";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [command, ...args] = process.argv.slice(2);
if (!command) { console.error("Usage: node scripts/test-db.mjs <command>"); process.exit(1); }

// The same MySQL as relivedb. The name matters: the tests refuse any other (src/database/clients.ts).
const db = await createDB({
  version: "8.0.x", dbName: "relive_test", username: "relive", downloadBinaryOnce: true, logLevel: "ERROR",
  initSQLString: "ALTER DATABASE relive_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
});
const env = {
  ...process.env, DATABASE_URL: `mysql://${db.username}@127.0.0.1:${db.port}/${db.dbName}`,
  NODE_ENV: "test", OTP_PROVIDER: "mock", PAN_PROVIDER: "mock", BUREAU_PROVIDER: "mock", TURNSTILE_SECRET_KEY: "", SMTP_URL: "", CGREEN_DB_URL: "",
};
// Windows needs the shell for npx.cmd, and the shell splits arguments on spaces: quote those.
const windows = process.platform === "win32";
const quote = (arg) => (windows && /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);
const run = (name, rest, stdio = "inherit") => spawnSync(quote(name), rest.map(quote), { cwd: root, env, stdio, shell: windows }).status ?? 1;

let status = 1;
try {
  status = run("npx", ["prisma", "migrate", "deploy"], ["ignore", "ignore", "inherit"]) || run(command, args);
} finally {
  await db.stop();
}
process.exit(status);
