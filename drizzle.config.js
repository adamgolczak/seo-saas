// drizzle-kit config. Migrations are SQL files in drizzle/, committed.
// `npm run db:generate` after changing src/db/schema; `npm run db:migrate` to apply.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.js",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://seo:seo@localhost:5432/seo" },
  strict: true,
  verbose: true,
});
