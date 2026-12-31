// Tests only: stands in for database/cgreen.ts, so signing in as Super Admin never needs CGreen's real staff table.
//   vi.mock("./database/cgreen.js", () => import("./testing/cgreen-staff.js"));
import { hashSync } from "bcryptjs";

/** What the tests sign in with. */
export const STAFF_LOGIN = { alias: "Test.Admin", password: "test-admin-password" };
/** A password as CGreen's app (Laravel) stores it. */
export const storedPassword = (password: string) => hashSync(password, 4).replace("$2b$", "$2y$");

const person = (id: number, alias: string | null, user_type: string, more: object = {}) =>
  ({ id, name: `Staff ${id}`, alias, password: storedPassword(STAFF_LOGIN.password), user_type, is_active: 1, is_deleted: 0 as number | null, ...more });
const staff = () => [
  person(1, STAFF_LOGIN.alias, "super_admin", { is_deleted: null }),
  person(2, "second.admin", "super_admin"),
  person(3, "switched.off", "super_admin", { is_active: 0 }),
  person(4, "deleted.admin", "super_admin", { is_deleted: 1 }),
  person(5, null, "super_admin"),
  person(6, "plain.admin", "admin"),
  person(7, "caller", "telecaller"),
];

/** Change these to change what the "database" says; reset() puts them back. */
export const company = { connected: true, down: false, users: staff(), queries: 0, reset() { Object.assign(company, { connected: true, down: false, users: staff(), queries: 0 }); } };

export const hasCgreen = () => company.connected;
export async function cgreenRows(sql: string) {
  company.queries++;
  if (company.down) throw new Error("connect ETIMEDOUT");
  if (!sql.includes("appcgreennewdb.users") || !sql.includes("user_type = 'super_admin'")) throw new Error("Only the staff table is here");
  return company.users.filter((user) => user.user_type === "super_admin");
}
