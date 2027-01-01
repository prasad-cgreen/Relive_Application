// Brings relivedb (the MySQL copy on CGreen's server) up to date with the live Neon databases, relive_app and
// relive_audit:
//   npm run sync-relivedb -w backend          dry run: list what would change, write nothing
//   npm run sync-relivedb -w backend apply    write it
// Neon is only read. relivedb is written in one transaction: every written row is read back and compared before the
// commit, and any problem undoes all of it. Rows that are no longer in Neon are listed, never deleted.
// Needs the CGreen VPN, RELIVE_DB_* in backend/.env (see .env.example) and the SSH key for CGreen's gateway.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@neondatabase/serverless";
import { parse } from "dotenv";
import { createPool } from "mysql2/promise";

const GATEWAY = { host: "115.84.171.60", port: "10210", user: "cgreenclientworkuser" };
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const started = Date.now();
const log = (message) => console.log(`${message}  (${((Date.now() - started) / 1000).toFixed(0)}s)`);

const args = process.argv.slice(2);
const apply = args.includes("apply") || args.includes("--apply");
const unknownArgs = args.filter((arg) => !["apply", "--apply"].includes(arg));
if (unknownArgs.length) {
  console.error(`sync-relivedb: unknown option ${unknownArgs.join(" ")}. Use "apply" to write, or nothing for a dry run.`);
  process.exit(1);
}

// Same order as src/config/env.ts: the first file that sets a value wins, and a real environment variable beats both.
const read = (file) => (existsSync(file) ? parse(readFileSync(file)) : {});
const env = { ...read(resolve(root, "../frontend/.env.local")), ...read(resolve(root, ".env")), ...process.env };
const missing = ["DATABASE_URL_UNPOOLED", "RELIVE_DB_HOST", "RELIVE_DB_PORT", "RELIVE_DB_NAME", "RELIVE_DB_USER", "RELIVE_DB_PASSWORD"].filter((key) => !env[key]);
if (missing.length) {
  console.error(`sync-relivedb: ${missing.join(", ")} missing from backend/.env (see .env.example).`);
  process.exit(1);
}

// ---- Layout ----
const ONBOARDING = ["partner_onboardings", "partner_onboarding_photos", "partner_onboarding_otps", "partner_onboarding_sessions", "partner_onboarding_events"];
// Copied as they are, same columns on both sides.
const SAME_IN_APP = ["agents", "qr_codes", "referral_visits", "referrals", "user_consents", "kyc_verifications", "api_transactions", "support_requests", "partner_commissions", "partner_tickets", "partner_ticket_messages", ...ONBOARDING];
const SAME_IN_AUDIT = ["audit_logs", "error_logs", "onboarding_journeys"];
// relivedb keeps these inside another table (see toRelivedb).
const MERGED = ["users", "user_profiles", "user_concerns", "otp_transactions", "partner_otp_transactions", "user_sessions", "partner_sessions", "credit_reports", "credit_report_pdfs", "dashboard_insights", "admin_password"];
// relivedb's tables, parents before the tables that refer to them.
const TARGETS = ["users", "agents", "qr_codes", "referral_visits", "referrals", "otp_transactions", "sessions", "user_consents", "kyc_verifications", "credit_reports", "api_transactions", "support_requests", "partner_commissions", "partner_tickets", "partner_ticket_messages", ...ONBOARDING, "audit_logs", "error_logs", "onboarding_journeys", "app_settings"];
// Files, by relivedb's column: where the file itself is in Neon. Everywhere else here they are their SHA-256, and a file is
// fetched only when it has to be written.
const FILES = {
  credit_reports: { pdf: { table: "credit_report_pdfs", key: "report_id", column: "content" } },
  partner_onboardings: { details: { table: "partner_onboardings", key: "id", column: "details" } },
  partner_onboarding_photos: { content: { table: "partner_onboarding_photos", key: "id", column: "content" } },
};
// Partners above others come first, as a partner can only be added after the one they work under.
const LEVELS = ["SUPER_DISTRIBUTOR", "DISTRIBUTOR", "MERCHANT", "AGENT"];
const keyOf = (table) => ({ onboarding_journeys: "user_ref", app_settings: "key" })[table] ?? "id";
const byKey = (rows, key) => new Map(rows.map((row) => [row[key], row]));

/** Neon's rows in relivedb's layout. */
function toRelivedb(neon) {
  const profiles = byKey(neon.user_profiles, "user_id");
  const concerns = byKey(neon.user_concerns, "user_id");
  const pdfs = byKey(neon.credit_report_pdfs, "report_id");
  // relivedb keeps one summary per language: the newest. Neon doesn't store the language, so go by the script.
  const insights = new Map();
  for (const row of [...neon.dashboard_insights].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) {
    const language = /[\u0900-\u097F]/.test(row.content) ? "hi" : "en";
    insights.set(row.report_id, { ...insights.get(row.report_id), [language]: row });
  }
  const same = Object.fromEntries([...SAME_IN_APP, ...SAME_IN_AUDIT].map((table) => [table, neon[table]]));
  return {
    ...same,
    agents: [...neon.agents].sort((a, b) => LEVELS.indexOf(a.kind) - LEVELS.indexOf(b.kind)),
    users: neon.users.map((user) => {
      const profile = profiles.get(user.id);
      const concern = concerns.get(user.id);
      return {
        ...user,
        first_name: profile?.first_name ?? null,
        last_name: profile?.last_name ?? null,
        email: profile?.email ?? null,
        date_of_birth: profile?.date_of_birth ?? null,
        profile_source: profile?.source ?? null,
        profile_verified: profile?.verified ?? false,
        profile_saved_at: profile?.created_at ?? null,
        first_name_hi: profile?.first_name_hi ?? null,
        last_name_hi: profile?.last_name_hi ?? null,
        name_hi_source: profile?.name_hi_source ?? null,
        concerns: concern?.selected_concern ?? null,
        concern_text_encrypted: concern?.customer_text_encrypted ?? null,
      };
    }),
    otp_transactions: [
      ...neon.otp_transactions.map((row) => ({ ...row, partner_id: null })),
      ...neon.partner_otp_transactions.map((row) => ({ ...row, user_id: null, purpose: "LOGIN", target_mobile_encrypted: null })),
    ],
    sessions: [
      ...neon.user_sessions.map((row) => ({ ...row, partner_id: null })),
      ...neon.partner_sessions.map((row) => ({ ...row, user_id: null })),
    ],
    credit_reports: neon.credit_reports.map((report) => {
      const pdf = pdfs.get(report.id);
      const { en, hi } = insights.get(report.id) ?? {};
      return {
        ...report,
        pdf: pdf?.content ?? null,
        pdf_saved_at: pdf?.created_at ?? null,
        insight_en: en?.content ?? null,
        insight_en_hash: en?.input_hash ?? null,
        insight_hi: hi?.content ?? null,
        insight_hi_hash: hi?.input_hash ?? null,
      };
    }),
    app_settings: neon.admin_password.map((row) => ({ key: "admin_password", value: row.password, updated_at: row.updated_at })),
  };
}

// ---- Neon (read-only) ----
const appUrl = env.DATABASE_URL_UNPOOLED;
const auditUrl = env.AUDIT_DATABASE_URL_UNPOOLED || (() => { const url = new URL(appUrl); url.pathname = "/relive_audit"; return url.toString(); })();

async function neonClient(url, snapshot) {
  const client = new Client(url);
  client.on("error", () => {}); // a dropped connection also fails the query that is waiting on it
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  if (snapshot) await client.query(`SET TRANSACTION SNAPSHOT '${snapshot}'`);
  return client;
}

/** Every row of the tables, all from the same instant. The big ones get their own connection, to save time. */
async function readNeon(url, tables, big) {
  const main = await neonClient(url);
  const clients = [main];
  try {
    const snapshot = (await main.query("SELECT pg_export_snapshot() AS id")).rows[0].id;
    const columns = (await main.query(`SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' ORDER BY c.ordinal_position`)).rows;
    const present = new Set(columns.map((column) => column.table_name));
    const added = [...present].filter((table) => !tables.includes(table) && table !== "_prisma_migrations");
    const gone = tables.filter((table) => !present.has(table));
    if (added.length || gone.length) throw new Error(`Neon's tables have changed (new: ${added.join(", ") || "none"}; gone: ${gone.join(", ") || "none"}). Update the layout in sync-relivedb.mjs first.`);
    const select = ({ column_name: name, data_type: type }) => {
      if (type === "bytea") return `encode(sha256("${name}"), 'hex') AS "${name}"`;
      if (type === "ARRAY") return `to_json("${name}")::text AS "${name}"`;
      if (type.startsWith("timestamp")) return `to_char("${name}" AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS') AS "${name}"`;
      return /json|date|uuid|USER-DEFINED|numeric/.test(type) ? `"${name}"::text AS "${name}"` : `"${name}"`;
    };
    const result = {};
    const fetchTable = async (client, table) => {
      result[table] = (await client.query(`SELECT ${columns.filter((column) => column.table_name === table).map(select).join(", ")} FROM "${table}"`)).rows;
    };
    await Promise.all([
      (async () => { for (const table of tables) if (!big.includes(table)) await fetchTable(main, table); })(),
      ...big.map(async (table) => { const client = await neonClient(url, snapshot); clients.push(client); await fetchTable(client, table); }),
    ]);
    return result;
  } finally {
    await Promise.allSettled(clients.map((client) => client.end()));
  }
}

/** The files that have to be written, by "table.column.id". */
async function readFiles(changes) {
  const files = new Map();
  const wanted = Object.entries(FILES).flatMap(([table, columns]) => Object.entries(columns).map(([name, from]) => {
    const rows = [...changes[table].add, ...changes[table].update.filter(({ columns: changed }) => changed.includes(name)).map(({ row }) => row)];
    return { table, name, from, ids: rows.filter((row) => row[name]).map((row) => row.id) };
  })).filter(({ ids }) => ids.length);
  if (!wanted.length) return files;
  const client = await neonClient(appUrl);
  try {
    for (const { table, name, from, ids } of wanted) {
      const { rows } = await client.query(`SELECT "${from.key}"::text AS id, "${from.column}" AS content FROM "${from.table}" WHERE "${from.key}" = ANY($1::uuid[])`, [ids]);
      for (const row of rows) files.set(`${table}.${name}.${row.id}`, Buffer.from(row.content));
    }
    return files;
  } finally {
    await client.end();
  }
}

// ---- relivedb ----
let ssh;
process.on("exit", () => ssh?.kill());

/** Through CGreen's gateway, unless RELIVE_DB_HOST is this computer (a tunnel you opened yourself). */
async function openRelivedb() {
  let host = env.RELIVE_DB_HOST;
  let port = Number(env.RELIVE_DB_PORT);
  let sshOutput = "";
  if (!["127.0.0.1", "localhost"].includes(host)) {
    const key = env.RELIVE_SSH_KEY || resolve(homedir(), ".ssh/cgreen.pem");
    if (!existsSync(key)) throw new Error(`SSH key not found at ${key}. Set RELIVE_SSH_KEY in backend/.env.`);
    const knownHosts = resolve(root, "../cgreen-tunnel/known_hosts").replaceAll("\\", "/");
    const localPort = await new Promise((done, fail) => {
      const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => { const free = server.address().port; server.close(() => done(free)); });
    });
    ssh = spawn("ssh", [
      "-N", "-C", "-i", key, "-p", GATEWAY.port,
      "-o", `UserKnownHostsFile="${knownHosts}"`, "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes",
      "-o", "ConnectTimeout=15", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=30",
      "-L", `127.0.0.1:${localPort}:${host}:${port}`, `${GATEWAY.user}@${GATEWAY.host}`,
    ], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    ssh.stderr.on("data", (data) => { sshOutput += data; });
    ssh.on("error", (error) => { sshOutput += error.message; });
    host = "127.0.0.1";
    port = localPort;
  }
  const pool = createPool({
    host, port, user: env.RELIVE_DB_USER, password: env.RELIVE_DB_PASSWORD, database: env.RELIVE_DB_NAME,
    connectionLimit: 4, connectTimeout: 15_000, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
  });
  for (let waited = 0; ; waited += 300) {
    try {
      await pool.query("SELECT 1");
      return pool;
    } catch (error) {
      const tunnelDown = ssh && (ssh.exitCode !== null || ssh.pid === undefined);
      if (tunnelDown || !ssh || error.code !== "ECONNREFUSED" || waited > 20_000) {
        await pool.end().catch(() => {});
        if (!tunnelDown && error.code !== "ECONNREFUSED") throw error;
        throw new Error(`Can't reach relivedb. Is the CGreen VPN (Pritunl) connected? ${sshOutput.trim()}`.trim());
      }
      await new Promise((done) => setTimeout(done, 300));
    }
  }
}

async function readColumns(pool) {
  const [rows] = await pool.query("SELECT table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = ? ORDER BY ordinal_position", [env.RELIVE_DB_NAME]);
  const types = {};
  for (const { t, c, d } of rows) (types[t] ??= {})[c] = d;
  const gone = TARGETS.filter((table) => !types[table]);
  if (gone.length) throw new Error(`relivedb has no table ${gone.join(", ")}.`);
  return types;
}

// Files are compared by their SHA-256.
const selectFrom = (table, types) => `SELECT ${Object.entries(types[table]).map(([name, type]) => (type === "longblob" ? `SHA2(\`${name}\`, 256) AS \`${name}\`` : `\`${name}\``)).join(", ")} FROM \`${table}\``;

// ---- Compare ----
const sortKeys = (value) => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  return value;
};
const parseJson = (value) => { try { return JSON.parse(value); } catch { return value; } };
/** One form for a value, whichever database it came from. */
function normal(value, type) {
  if (value === null || value === undefined) return null;
  if (type === "json") return JSON.stringify(sortKeys(typeof value === "string" ? parseJson(value) : value));
  if (/int|double|decimal/.test(type)) return Number(value);
  if (type === "datetime") return String(value).length === 19 ? `${value}.000` : String(value).padEnd(23, "0");
  return String(value);
}
const changedColumns = (wanted, found, types) => Object.keys(types).filter((name) => normal(wanted[name], types[name]) !== normal(found[name], types[name]));

function plan(wanted, current, types) {
  return Object.fromEntries(TARGETS.map((table) => {
    const key = keyOf(table);
    const found = byKey(current[table], key);
    const ids = new Set(wanted[table].map((row) => row[key]));
    const add = wanted[table].filter((row) => !found.has(row[key]));
    const update = wanted[table].filter((row) => found.has(row[key]))
      .map((row) => ({ row, columns: changedColumns(row, found.get(row[key]), types[table]) })).filter(({ columns }) => columns.length);
    return [table, { add, update, extra: [...found.keys()].filter((id) => !ids.has(id)) }];
  }));
}

function checkColumns(wanted, types) {
  for (const table of TARGETS) {
    if (!wanted[table].length) continue;
    const from = Object.keys(wanted[table][0]);
    const to = Object.keys(types[table]);
    const onlyNeon = from.filter((name) => !to.includes(name));
    const onlyRelivedb = to.filter((name) => !from.includes(name));
    if (onlyNeon.length || onlyRelivedb.length) throw new Error(`${table} has different columns now (only in Neon: ${onlyNeon.join(", ") || "none"}; only in relivedb: ${onlyRelivedb.join(", ") || "none"}). Update the layout in sync-relivedb.mjs or relivedb first.`);
  }
}

// ---- Write ----
let committing = false; // true only while waiting for the answer to COMMIT
async function write(pool, changes, wanted, types) {
  const files = await readFiles(changes);
  const toValue = (table, name, row) => {
    const value = row[name];
    if (value === null || value === undefined) return null;
    if (types[table][name] === "longblob") {
      const file = files.get(`${table}.${name}.${row.id}`);
      if (!file) throw new Error(`A file of ${table} ${row.id} is no longer in Neon. Run the sync again.`);
      return file;
    }
    return typeof value === "boolean" ? Number(value) : value;
  };

  const connection = await pool.getConnection();
  const run = async (sql, values) => (await connection.query(sql, values))[0];
  try {
    await run("SET time_zone = '+00:00'");
    await run("SET SESSION innodb_lock_wait_timeout = 15");
    await run("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await run("START TRANSACTION");
    for (const table of TARGETS) {
      const names = Object.keys(types[table]);
      const { add, update } = changes[table];
      for (let start = 0; start < add.length; start += 50) {
        const rows = add.slice(start, start + 50);
        await run(
          `INSERT INTO \`${table}\` (${names.map((name) => `\`${name}\``).join(", ")}) VALUES ${rows.map(() => `(${names.map(() => "?").join(", ")})`).join(", ")}`,
          rows.flatMap((row) => names.map((name) => toValue(table, name, row))),
        );
      }
      for (const { row, columns } of update) {
        const { affectedRows } = await run(
          `UPDATE \`${table}\` SET ${columns.map((name) => `\`${name}\` = ?`).join(", ")} WHERE \`${keyOf(table)}\` = ?`,
          [...columns.map((name) => toValue(table, name, row)), row[keyOf(table)]],
        );
        if (affectedRows !== 1) throw new Error(`${table}: a row to update is gone from relivedb. Run the sync again.`);
      }
    }
    log("Written, checking before saving");

    for (const table of TARGETS) {
      const key = keyOf(table);
      const { add, update, extra } = changes[table];
      const [{ total }] = await run(`SELECT COUNT(*) AS total FROM \`${table}\``);
      if (Number(total) !== wanted[table].length + extra.length) throw new Error(`Check failed: ${table} has ${total} rows, expected ${wanted[table].length + extra.length}.`);
      const written = byKey([...add, ...update.map(({ row }) => row)], key);
      const ids = [...written.keys()];
      for (let start = 0; start < ids.length; start += 100) {
        const batch = ids.slice(start, start + 100);
        const found = await run(`${selectFrom(table, types)} WHERE \`${key}\` IN (?)`, [batch]);
        if (found.length !== batch.length) throw new Error(`Check failed: ${table} is missing written rows.`);
        for (const row of found) {
          const wrong = changedColumns(written.get(row[key]), row, types[table]);
          if (wrong.length) throw new Error(`Check failed: ${table} ${row[key]} differs in ${wrong.join(", ")}.`);
        }
      }
    }
    committing = true;
    await run("COMMIT");
    committing = false;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {}); // a lost connection is rolled back by the server
    // MySQL's own message would print the value.
    if (error.code === "ER_DUP_ENTRY") {
      const index = /for key '([^']+)'/.exec(error.sqlMessage ?? "")?.[1] ?? "a unique key";
      throw new Error(`A new row clashes with one already in relivedb on ${index}. Usually that row was deleted in Neon but is still in relivedb (listed above as "only in relivedb"); remove it there, then run again.`);
    }
    throw error;
  } finally {
    connection.release();
  }
}

// ---- Run ----
let pool;
try {
  pool = await openRelivedb();
  const [app, audit, { types, current }] = await Promise.all([
    readNeon(appUrl, [...SAME_IN_APP, ...MERGED], ["api_transactions", "credit_reports"]),
    readNeon(auditUrl, SAME_IN_AUDIT, ["audit_logs"]),
    (async () => {
      const columnTypes = await readColumns(pool);
      const rows = await Promise.all(TARGETS.map(async (table) => [table, (await pool.query(selectFrom(table, columnTypes)))[0]]));
      return { types: columnTypes, current: Object.fromEntries(rows) };
    })(),
  ]);
  log("Read both databases");

  const wanted = toRelivedb({ ...app, ...audit });
  checkColumns(wanted, types);
  const changes = plan(wanted, current, types);
  console.table(Object.fromEntries(TARGETS.map((table) => [table, {
    Neon: wanted[table].length, relivedb: current[table].length,
    "to add": changes[table].add.length, "to update": changes[table].update.length, "only in relivedb": changes[table].extra.length,
  }])));
  for (const table of TARGETS) if (changes[table].extra.length) console.log(`only in relivedb, left alone: ${table} ${changes[table].extra.slice(0, 5).join(", ")}${changes[table].extra.length > 5 ? ", ..." : ""}`);

  const added = TARGETS.reduce((sum, table) => sum + changes[table].add.length, 0);
  const updated = TARGETS.reduce((sum, table) => sum + changes[table].update.length, 0);
  if (!added && !updated) log("relivedb already has everything in Neon. Nothing to write.");
  else if (!apply) log(`Dry run, nothing written: ${added} to add, ${updated} to update. To write them: npm run sync-relivedb -w backend apply`);
  else {
    await write(pool, changes, wanted, types);
    log(`Done: ${added} added, ${updated} updated, all checked against Neon.`);
  }
} catch (error) {
  console.error(`sync-relivedb: STOPPED, ${committing ? "the connection dropped while saving: do a dry run to see whether it was saved" : "relivedb was not changed"}. ${error.message}`);
  process.exitCode = 1;
} finally {
  // Not waiting for the goodbyes for long: after a network error they may never come.
  await Promise.race([pool?.end().catch(() => {}), new Promise((done) => setTimeout(done, 5000))]);
  process.exit();
}
