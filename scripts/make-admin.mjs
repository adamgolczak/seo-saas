#!/usr/bin/env node
// Gives an existing login the admin role (never possible from the UI).
// Usage: npm run make-admin -- adam@example.com
import pg from "pg";

const email = process.argv[2];
if (!email) {
  console.error("Usage: npm run make-admin -- <email>");
  process.exit(2);
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query(
    "UPDATE auth_users SET role = 'admin', updated_at = now() WHERE lower(email) = lower($1) RETURNING id",
    [email],
  );
  if (!rows.length) throw new Error(`no login with email ${email} (sign up first)`);
  await client.query(
    "INSERT INTO audit_log (actor_kind, actor_user_id, action, data) VALUES ('system', $1, 'user.made_admin', '{}')",
    [rows[0].id],
  );
  await client.query("COMMIT");
  console.log(`[make-admin] ${email} is now an admin`);
} catch (err) {
  await client.query("ROLLBACK");
  console.error(`[make-admin] ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
