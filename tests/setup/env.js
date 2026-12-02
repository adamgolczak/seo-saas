// Runs in every test worker before the test files: point the app at the test
// database and give required config sane test values.
import { inject } from "vitest";

process.env.DATABASE_URL = inject("testDatabaseUrl");
process.env.APP_URL ??= "http://localhost:3100";
process.env.NODE_ENV = "test";
