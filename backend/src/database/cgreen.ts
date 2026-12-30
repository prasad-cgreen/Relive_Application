import { createPool, type RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";

// CGreen's own MySQL (CGREEN_DB_URL), only ever read: the landing page's figures (services/collections.ts) and who may
// sign in as Super Admin (services/company-admin.ts). null = not set up.
// Three connections: the landing page's two slow queries never keep a sign-in waiting.
// dateStrings: DATETIMEs come back as written ("2026-11-30 15:54:31"), not shifted by this machine's timezone.
const pool = env.CGREEN_DB_URL ? createPool({ uri: env.CGREEN_DB_URL, connectionLimit: 3, connectTimeout: 5_000, dateStrings: true }) : null;

/** False = CGREEN_DB_URL isn't set. */
export const hasCgreen = () => pool !== null;

/** A query's rows. `timeout` (ms) gives up on a database that has stopped answering. */
export const cgreenRows = (sql: string, timeout?: number) => pool!.query<RowDataPacket[]>({ sql, timeout }).then(([rows]) => rows);
