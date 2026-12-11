import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient as ProductionClient } from "../generated/production/client.js";
import { PrismaClient as AuditClient } from "../generated/audit/client.js";
import { databaseUrl, env } from "../config/env.js";

// Tests create and delete users and reset the admin password: only ever on the staging branch checked by scripts/staging.mjs.
const stagingEndpoint = process.env.RELIVE_STAGING_ENDPOINT;
if (process.env.VITEST && !(stagingEndpoint && env.DATABASE_URL.includes(stagingEndpoint))) {
  throw new Error("Tests write to the database: run them with `npm test` (scripts/staging.mjs), never against production");
}

const globalClients = globalThis as unknown as { production?: ProductionClient; audit?: AuditClient };

export const production = globalClients.production ?? new ProductionClient({
  adapter: new PrismaNeon({ connectionString: env.DATABASE_URL }),
});

export const audit = globalClients.audit ?? new AuditClient({
  adapter: new PrismaNeon({ connectionString: databaseUrl("relive_audit") }),
});

if (env.NODE_ENV !== "production") {
  globalClients.production = production;
  globalClients.audit = audit;
}
