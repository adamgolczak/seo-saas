// Plugin zip download: /api/plugin/download/seo-articles-<version>.zip or .../latest.
import {
  currentRelease,
  getRelease,
  PLUGIN_SLUG,
  readReleaseZip,
  zipFileName,
} from "@/lib/plugin/releases.js";

export async function GET(_request, { params }) {
  const { file } = await params;
  let release = null;
  if (file === "latest") {
    release = await currentRelease();
  } else {
    const m = new RegExp(`^${PLUGIN_SLUG}-(\\d+\\.\\d+\\.\\d+)\\.zip$`).exec(file);
    if (m) release = await getRelease(m[1]);
  }
  const data = release ? await readReleaseZip(release) : null;
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(data, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${zipFileName(release.version)}"`,
      "x-content-sha256": release.sha256,
      "cache-control": "no-store",
    },
  });
}
