// Runs a command against the Neon staging branch, never production:
//   node scripts/staging.mjs                     check the connection settings only
//   node scripts/staging.mjs npx vitest run src  then run the command
// Reads backend/.env.staging (git-ignored: DATABASE_URL and DATABASE_URL_UNPOOLED of the staging branch; the audit
// URLs are derived from them, as in .env). Refuses if any URL names a production endpoint: the one below or any host
// in .env. Forces mock providers, no Turnstile and no email, so nothing is billed or sent.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";

const PRODUCTION_ENDPOINT = "ep-nameless-butterfly-b3ldooui";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stop = (message) => { console.error(`staging: REFUSED. ${message}`); process.exit(1); };
const read = (file) => (existsSync(file) ? parse(readFileSync(file)) : {});
const endpoint = (url) => new URL(url).hostname.split(".")[0].replace(/-pooler$/, "");

const stagingFile = resolve(root, ".env.staging");
if (!existsSync(stagingFile)) stop(`${stagingFile} not found. Put the staging branch's DATABASE_URL and DATABASE_URL_UNPOOLED there.`);
const staging = read(stagingFile);
for (const key of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) if (!staging[key]) stop(`${key} is missing from .env.staging.`);
const audit = (url) => { const next = new URL(url); next.pathname = "/relive_audit"; return next.toString(); };
const urls = {
  DATABASE_URL: staging.DATABASE_URL,
  DATABASE_URL_UNPOOLED: staging.DATABASE_URL_UNPOOLED,
  AUDIT_DATABASE_URL: staging.AUDIT_DATABASE_URL || audit(staging.DATABASE_URL),
  AUDIT_DATABASE_URL_UNPOOLED: staging.AUDIT_DATABASE_URL_UNPOOLED || audit(staging.DATABASE_URL_UNPOOLED),
};

// Production endpoints: the known one, plus every database host the regular env files point at.
const production = new Set([PRODUCTION_ENDPOINT]);
for (const file of [resolve(root, ".env"), resolve(root, "../frontend/.env.local")]) {
  for (const [key, value] of Object.entries(read(file))) if (/DATABASE_URL/.test(key) && value) production.add(endpoint(value));
}
for (const [key, value] of Object.entries(urls)) {
  let id;
  try { id = endpoint(value); } catch { stop(`${key} is not a valid URL.`); }
  // Whole-string check too: Neon also routes by an ?options=endpoint%3D... parameter.
  const named = [...production].find((prod) => id === prod || decodeURIComponent(value).includes(prod));
  if (named) stop(`${key} points at production (${named}).`);
}
const endpoints = new Set(Object.values(urls).map(endpoint));
if (endpoints.size !== 1) stop(`The URLs point at different endpoints (${[...endpoints].join(", ")}); use one branch.`);

for (const [key, value] of Object.entries(urls)) {
  const url = new URL(value);
  console.log(`staging: ${key.padEnd(28)} ${url.hostname}${url.pathname}`);
}
console.log(`staging: OK, endpoint ${[...endpoints][0]} is not production (${[...production].join(", ")}).`);

const [command, ...args] = process.argv.slice(2);
if (!command) process.exit(0);
const env = {
  ...process.env, ...urls,
  // The checked endpoint: the database clients refuse to run tests against any other (src/database/clients.ts).
  RELIVE_STAGING_ENDPOINT: [...endpoints][0],
  NODE_ENV: "test", OTP_PROVIDER: "mock", PAN_PROVIDER: "mock", BUREAU_PROVIDER: "mock", TURNSTILE_SECRET_KEY: "", SMTP_URL: "",
};
// Windows needs the shell for npx.cmd, and the shell splits arguments on spaces: quote those.
const windows = process.platform === "win32";
const quote = (arg) => (windows && /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);
const run = spawnSync(quote(command), args.map(quote), { cwd: root, env, stdio: "inherit", shell: windows });
process.exit(run.status ?? 1);
