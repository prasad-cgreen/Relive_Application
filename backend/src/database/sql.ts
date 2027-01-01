import { Prisma } from "../generated/relive/client.js";
import { production } from "./clients.js";

/** A query's rows, with MySQL's counts (bigint) as numbers. Yes or no comes back as 1 or 0. */
export async function rowsOf<Row>(sql: Prisma.Sql) {
  const rows = await production.$queryRaw<Record<string, unknown>[]>(sql);
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, typeof value === "bigint" ? Number(value) : value])) as Row);
}

/** `IN (…)` for a list that may be empty: then nothing matches. */
export const among = (ids: readonly string[]) => (ids.length ? Prisma.sql`IN (${Prisma.join(ids)})` : Prisma.sql`IN (NULL)`);

/**
 * Runs an upsert once more when someone else saved the same new row at the same moment: MySQL first looks, then adds, so two
 * at once can both find nothing (P2002), or wait for each other (P2034).
 */
export const savedOnce = <T>(save: () => PromiseLike<T>) =>
  Promise.resolve(save()).catch((error: unknown) => {
    if (!["P2002", "P2034"].includes((error as { code?: string }).code ?? "")) throw error;
    return save();
  });
