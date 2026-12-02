// The plugin downloads an image to copy into the media library. Signed both
// ways: the answer's signature covers the bytes, the plugin checks sha256 too.
import { readSiteImage } from "@/lib/media.js";
import { signedRoute } from "@/lib/plugin/route.js";

export const POST = signedRoute("media", async (ctx, body) => {
  const id = String(body.media_id ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return { status: 400, json: { error: "bad_media_id" } };
  const file = await readSiteImage(ctx.siteId, id);
  if (!file) return { status: 404, json: { error: "unknown_media" } };
  return { bytes: file.data, contentType: "image/webp" };
});
