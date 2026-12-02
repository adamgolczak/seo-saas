// Update check for the plugin's `Update URI` filter (D3). Public: the zip is
// not secret; WordPress asks about twice a day.
import { currentRelease, downloadUrl, PLUGIN_SLUG } from "@/lib/plugin/releases.js";
import { getConfig } from "@/lib/config.js";
import { connection } from "next/server";

export async function GET() {
  await connection(); // answer from the database at request time, never prerendered
  const r = await currentRelease();
  if (!r) return Response.json({ error: "no_release" }, { status: 404 });
  return Response.json(
    {
      slug: PLUGIN_SLUG,
      version: r.version,
      package: downloadUrl(r.version),
      url: getConfig().appUrl,
      requires: r.minWp,
      requires_php: r.minPhp,
      changelog: r.changelog,
      released_at: r.releasedAt,
    },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
