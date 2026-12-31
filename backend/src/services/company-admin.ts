import { compare } from "bcryptjs";
import { cgreenRows, hasCgreen } from "../database/cgreen.js";
import { HttpError } from "../lib/errors.js";

// Who is a Super Admin: the active super admins in CGreen's own staff table (appcgreennewdb.users), who sign in here with
// the alias and password they already have there. Relive only reads the table and keeps no copy: a person switched off,
// or given another password or role in the company's app, is out of Relive too.

/** One super admin. `password` is the company's bcrypt hash, never the password itself. */
export type CompanyAdmin = { id: string; name: string; alias: string; password: string };
type UserRow = { id: number | string; name: string; alias: string | null; password: string; is_active: number; is_deleted: number | null };

// Only these columns, so the database login needs no more: GRANT SELECT (id, name, alias, password, user_type, is_active,
// is_deleted) ON appcgreennewdb.users. Nothing a visitor types goes into the query.
const SUPER_ADMINS = "SELECT id, name, alias, password, is_active, is_deleted FROM appcgreennewdb.users WHERE user_type = 'super_admin'";
const FRESH_MS = 30_000; // how long a switched-off account can still be in
const GRACE_MS = 10 * 60_000; // people already signed in stay in this long while CGreen's database can't be reached

let known: { at: number; triedAt: number; admins: CompanyAdmin[] } | undefined;

async function load() {
  if (!hasCgreen()) throw new HttpError(404, "ADMIN_DISABLED", "Super Admin sign-in isn't set up on this server: CGREEN_DB_URL is missing");
  const triedAt = Date.now();
  try {
    const rows = (await cgreenRows(SUPER_ADMINS, 5_000)) as UserRow[];
    const admins = rows.flatMap(({ id, name, alias, password, is_active, is_deleted }) =>
      alias && password && is_active && !is_deleted ? [{ id: String(id), name, alias: alias.trim(), password }] : []);
    known = { at: triedAt, triedAt, admins };
    return admins;
  } catch (error) {
    if (known) known.triedAt = triedAt;
    console.error("CGreen's staff table can't be read:", error instanceof Error ? error.message : error);
    throw new HttpError(503, "ADMIN_SIGN_IN_UNAVAILABLE", "Relive can't reach CGreen's staff list right now, so nobody can sign in as Super Admin. Please try again in a few minutes.");
  }
}

/** The super admin a signed-in browser belongs to; undefined once they no longer are one. */
export async function activeAdmin(id: string) {
  const now = Date.now();
  let admins = known?.admins;
  if (!known || now - known.triedAt > FRESH_MS || now - known.at > GRACE_MS) {
    admins = await load().catch((error) => {
      if (!known || now - known.at > GRACE_MS) throw error;
      return known.admins;
    });
  }
  return admins!.find((admin) => admin.id === id);
}

/** Compared against when nobody has the alias: as slow as the company's own hashes, so a wrong alias takes as long as a
 * wrong password. Matches no password. */
const nobody = (like = "") => `${/^\$2[aby]\$\d\d\$/.exec(like)?.[0] ?? "$2b$12$"}${".".repeat(53)}`;

/** The super admin with this alias and password, read fresh from CGreen's table, or null. */
export async function checkAdmin(alias: string, password: string): Promise<CompanyAdmin | null> {
  const wanted = alias.trim().toLowerCase();
  const admins = await load();
  const admin = admins.find((one) => one.alias.toLowerCase() === wanted);
  const ok = await compare(password, admin?.password ?? nobody(admins[0]?.password));
  return admin && ok ? admin : null;
}

/** Tests only: forget what was read. */
export const forgetAdmins = () => { known = undefined; };
