import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/relive/client.js";
import { env } from "../config/env.js";

const url = new URL(env.DATABASE_URL);
const database = url.pathname.slice(1);

// Tests create and delete users: only ever in the throwaway MySQL that scripts/test-db.mjs starts.
if (process.env.VITEST && !(["127.0.0.1", "localhost"].includes(url.hostname) && database.startsWith("relive_test"))) {
  throw new Error("Tests write to the database: run them with `npm test` (scripts/test-db.mjs), never against relivedb");
}

const adapter = new PrismaMariaDb({
  host: url.hostname, port: Number(url.port || 3306), database,
  user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  allowPublicKeyRetrieval: true, // how MySQL 8 takes a password without TLS: the connection itself runs through CGreen's SSH tunnel
  connectionLimit: 10, minimumIdle: 2,
  idleTimeout: 240, // seconds; the server ends a connection that did nothing for 10 minutes
  connectTimeout: 10_000, acquireTimeout: 15_000, // ms
  // For each connection, in one go:
  // - UTC, like every time that is saved: the server's own clock is on Indian time, and now() follows this.
  // - READ COMMITTED: each query sees what others saved meanwhile, and two people signing in at once don't wait for each other.
  // - 64 MB to sort in, used only as far as needed: a customer's newest report is found by sorting whole reports, and with the
  //   server's 256 KB one real report (bureau's answer and PDF: often more) is already "Out of sort memory" (error 1038).
  initSql: "SET time_zone = '+00:00', SESSION transaction_isolation = 'READ-COMMITTED', SESSION sort_buffer_size = 67108864",
});

const shared = globalThis as unknown as { relive?: PrismaClient };

// A report's PDF can be several MB: only read where it is selected.
export const production = shared.relive ?? new PrismaClient({
  adapter, omit: { creditReport: { pdf: true } },
  transactionOptions: { maxWait: 15_000, timeout: 60_000 }, // ms; a big sheet is saved as one, through the tunnel
}) as unknown as PrismaClient;

/** The logs (audit_logs, error_logs, onboarding_journeys). In the same database since 2027. */
export const audit = production;

if (env.NODE_ENV !== "production") shared.relive = production;
