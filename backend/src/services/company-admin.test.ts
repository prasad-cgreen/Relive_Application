import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { company, STAFF_LOGIN, storedPassword } from "../testing/cgreen-staff.js";
import { activeAdmin, checkAdmin, forgetAdmins } from "./company-admin.js";

vi.mock("../database/cgreen.js", () => import("../testing/cgreen-staff.js"));

const { alias, password } = STAFF_LOGIN;
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  company.reset();
  forgetAdmins();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Super Admins from CGreen's staff table", () => {
  it("lets in an active super admin, however the alias is typed", async () => {
    expect(await checkAdmin(alias, password)).toMatchObject({ id: "1", alias });
    expect(await checkAdmin(`  ${alias.toUpperCase()} `, password)).toMatchObject({ id: "1" });
  });

  it("refuses a wrong password, an unknown alias, and everyone who isn't an active super admin", async () => {
    expect(await checkAdmin(alias, `${password} `)).toBeNull();
    expect(await checkAdmin(alias, company.users[0]!.password)).toBeNull(); // the stored hash is not a password
    for (const other of ["nobody", "", "switched.off", "deleted.admin", "plain.admin", "caller", "null"]) expect(await checkAdmin(other, password)).toBeNull();
  });

  it("uses a password changed in the company's app at once", async () => {
    await checkAdmin(alias, password);
    company.users[0]!.password = storedPassword("another-password");
    expect(await checkAdmin(alias, password)).toBeNull();
    expect(await checkAdmin(alias, "another-password")).toMatchObject({ id: "1" });
  });

  it("asks the company's database at most every 30 seconds while someone is signed in, and notices a switched-off account", async () => {
    expect(await activeAdmin("1")).toMatchObject({ alias });
    company.users[0]!.is_active = 0;
    later(29_000);
    await activeAdmin("1");
    expect(company.queries).toBe(1);
    later(2_000);
    expect(await activeAdmin("1")).toBeUndefined();
    expect(company.queries).toBe(2);
  });

  it("company's database down: signed-in people stay 10 minutes, nobody can sign in, and it recovers by itself", async () => {
    await activeAdmin("1");
    company.down = true;
    later(9 * 60_000);
    expect(await activeAdmin("1")).toMatchObject({ alias });
    const { queries } = company;
    await activeAdmin("1");
    expect(company.queries).toBe(queries); // doesn't wait on a dead database for every request
    await expect(checkAdmin(alias, password)).rejects.toMatchObject({ status: 503, code: "ADMIN_SIGN_IN_UNAVAILABLE" });
    later(2 * 60_000);
    await expect(activeAdmin("1")).rejects.toMatchObject({ status: 503 });
    company.down = false;
    expect(await activeAdmin("1")).toMatchObject({ alias });
  });

  it("says so when the server has no connection to the company's database", async () => {
    company.connected = false;
    await expect(checkAdmin(alias, password)).rejects.toMatchObject({ status: 404, code: "ADMIN_DISABLED" });
    await expect(activeAdmin("1")).rejects.toMatchObject({ status: 404, code: "ADMIN_DISABLED" });
  });
});
