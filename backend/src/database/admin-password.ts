// Sets the shared admin password of the version BEFORE Super Admins signed in with their CGreen alias and password
// (services/company-admin.ts), which no longer uses it. Kept only while the live site still runs that older version:
// once the newer one is live, delete this file, its npm script and the admin_password row in app_settings.
//   npm run admin-password -w backend -- "<new password>"   use this password (8+ characters)
//   npm run admin-password -w backend                        make up a strong one and print it once
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { production } from "./clients.js";
import { writeAudit } from "../services/audit.js";

const adminPasswordSchema = z.string().min(8, "Use at least 8 characters").max(200, "Use at most 200 characters");
const given = process.argv[2];
try {
  const password = adminPasswordSchema.safeParse(given ?? randomBytes(12).toString("base64url"));
  if (!password.success) throw new Error(password.error.issues[0]!.message);
  await production.appSetting.upsert({ where: { key: "admin_password" }, create: { key: "admin_password", value: password.data }, update: { value: password.data } });
  await writeAudit({ eventType: "ADMIN_PASSWORD_CHANGED", status: "SUCCESS", metadata: { via: "CLI" } });
  console.log(given ? "Admin password set." : `Admin password set to: ${password.data}\nIt's also in the database: app_settings table, admin_password.`);
  console.log("Anyone signed in to /admin/agents has been signed out.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await production.$disconnect();
}
