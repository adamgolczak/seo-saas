// Runs in every test worker before the test files: point the app at the test
// database and give required config sane test values.
import { inject } from "vitest";

process.env.DATABASE_URL = inject("testDatabaseUrl");
process.env.APP_URL ??= "http://localhost:3100";
process.env.NODE_ENV = "test";
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-1234";
process.env.POLAR_WEBHOOK_SECRET ??= "whsec_test_secret_for_vitest";
process.env.SITE_SECRET_KEYS ??=
  "t1:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=,t0:ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=";
process.env.STORAGE_DIR ??= "/tmp/seoa-test-storage";
process.env.DATAFORSEO_LOGIN ??= "test-login";
process.env.DATAFORSEO_PASSWORD ??= "test-password";
process.env.DATAFORSEO_BASE_URL ??= "https://dfs.test";
process.env.PIXABAY_API_KEY ??= "test-pixabay-key";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-secret";
