// Runs in every test worker before the test files: point the app at the test
// database and give required config sane test values.
import { inject } from "vitest";

process.env.DATABASE_URL = inject("testDatabaseUrl");
process.env.APP_URL ??= "http://localhost:3100";
process.env.NODE_ENV = "test";
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-1234";
process.env.POLAR_WEBHOOK_SECRET ??= "whsec_test_secret_for_vitest";
