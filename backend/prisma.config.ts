import { defineConfig } from "prisma/config";
import { config } from "dotenv";

config({ path: [".env", "../frontend/.env.local"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Only the migrations connect; `prisma generate` (also in the Docker build) needs no database.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
