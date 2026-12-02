#!/usr/bin/env node
// Local test WordPress for the plugin (D37).
//   npm run wp:up                         start WordPress at http://localhost:8080
//   npm run wp:setup -- yoast|rankmath|none   install (once), Polish, test users,
//                                         sample content, our plugin and the chosen SEO plugin
//   npm run wp:sync                       copy wordpress-plugin/seo-articles into the container
//   npm run wp -- <wp-cli args>           any WP-CLI command (e.g. `npm run wp -- plugin list`)
// Login: admin / admin (local only).
import { execFileSync, spawnSync } from "node:child_process";

try {
  process.loadEnvFile(); // WP_URL, APP_URL (same values docker compose reads from .env)
} catch {
  // no .env
}
// Address of the test WordPress; set WP_URL in .env to open it from other devices.
const WP_URL = (process.env.WP_URL || "http://localhost:8080").replace(/\/$/, "");

const [cmd, ...rest] = process.argv.slice(2);
const compose = (args, opts = {}) =>
  execFileSync("docker", ["compose", "--profile", "wp", ...args], { stdio: "inherit", ...opts });
const wp = (args, { allowFail = false } = {}) => {
  const r = spawnSync(
    "docker",
    ["compose", "--profile", "wp", "run", "--rm", "--no-deps", "wp-cli", "wp", ...args],
    { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
  );
  // docker compose prints container lifecycle lines on stderr; show them only on failure.
  if (r.status !== 0 && !allowFail) {
    throw new Error(`wp ${args.join(" ")} failed:\n${r.stderr}\n${r.stdout}`);
  }
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
};

async function waitForWordPress() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch("http://localhost:8080/wp-includes/images/blank.gif");
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("WordPress did not start on http://localhost:8080");
}

async function up() {
  execFileSync("node", ["scripts/ensure-db.mjs"], { stdio: "inherit" }); // starts Colima if needed
  compose(["up", "-d", "--wait", "wp-db", "wordpress"]);
  await waitForWordPress();
  console.log(
    `WordPress: ${WP_URL} (admin: ${WP_URL}/wp-admin, admin / admin)`,
  );
}

/** Copy the plugin source into the container (after every plugin change). */
function sync() {
  const dest = "/var/www/html/wp-content/plugins/seo-articles";
  compose(["exec", "-T", "wordpress", "rm", "-rf", dest]);
  compose(["cp", "wordpress-plugin/seo-articles", `wordpress:${dest}`]);
  compose(["exec", "-T", "wordpress", "chown", "-R", "www-data:www-data", dest]);
  console.log("Plugin copied into the test WordPress.");
}

async function setup(seo = "yoast") {
  if (!["yoast", "rankmath", "none"].includes(seo))
    throw new Error("usage: wp:setup -- yoast|rankmath|none");
  await up();
  if (!wp(["core", "is-installed"], { allowFail: true }).ok) {
    wp([
      "core",
      "install",
      `--url=${WP_URL}`,
      "--title=Firma Testowa",
      "--admin_user=admin",
      "--admin_password=admin",
      "--admin_email=admin@example.test",
      "--skip-email",
      "--locale=pl_PL",
    ]);
    wp(["language", "core", "install", "pl_PL", "--activate"], { allowFail: true });
    wp(["option", "update", "timezone_string", "Europe/Warsaw"]);
    wp(["rewrite", "structure", "/%postname%/"]);
    wp([
      "user",
      "create",
      "anna",
      "anna@example.test",
      "--role=author",
      "--display_name=Anna Nowak",
      "--description=Specjalistka od ogrzewania i pomp ciepła.",
      "--user_pass=anna",
    ]);
    wp([
      "user",
      "create",
      "piotr",
      "piotr@example.test",
      "--role=editor",
      "--display_name=Piotr Kowalski",
      "--user_pass=piotr",
    ]);
    wp(["term", "create", "category", "Porady", "--slug=porady"]);
    wp(["term", "create", "category", "Aktualności", "--slug=aktualnosci"]);
    wp([
      "post",
      "create",
      "--post_type=page",
      "--post_status=publish",
      "--post_title=Usługi",
      "--post_content=Montaż i serwis pomp ciepła w Krakowie.",
    ]);
    wp([
      "post",
      "create",
      "--post_type=page",
      "--post_status=publish",
      "--post_title=Kontakt",
      "--post_content=Zadzwoń: 600 000 000.",
    ]);
    wp([
      "post",
      "create",
      "--post_status=publish",
      "--post_title=Jak wybrać pompę ciepła",
      "--post_content=Krótki poradnik.",
      "--post_author=2",
      "--tags_input=pompy ciepła,ogrzewanie",
    ]);
  }
  sync();
  wp(["plugin", "activate", "seo-articles"]);
  const others = { yoast: "wordpress-seo", rankmath: "seo-by-rank-math" };
  for (const [name, slug] of Object.entries(others)) {
    if (name === seo) {
      wp(["plugin", "install", slug, "--activate"]);
      // Rank Math prints nothing on the front end until its account step is
      // skipped (what "Skip" in its setup wizard stores).
      if (seo === "rankmath") wp(["option", "update", "rank_math_registration_skip", "1"]);
    } else if (wp(["plugin", "is-installed", slug], { allowFail: true }).ok) {
      wp(["plugin", "deactivate", slug], { allowFail: true });
    }
  }
  console.log(`\nReady with SEO plugin: ${seo}.`);
  console.log("Next: start the app (npm run dev, npm run worker), log in to");
  console.log(
    `${WP_URL}/wp-admin (admin / admin) → Ustawienia → Artykuły SEO → Połącz.`,
  );
}

try {
  if (cmd === "up") await up();
  else if (cmd === "setup") await setup(rest[0]);
  else if (cmd === "sync") sync();
  else if (cmd === "wp") console.log(wp(rest).out);
  else if (cmd === "down") compose(["stop", "wordpress", "wp-db"]);
  else throw new Error("usage: wp-dev.mjs up|setup|wp|down");
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
