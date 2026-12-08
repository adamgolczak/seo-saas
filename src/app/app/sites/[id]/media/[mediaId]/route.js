// A site's stored image (WebP) for the panel preview. Only the site's owner.
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { readSiteImage } from "@/lib/media.js";

const UUID = /^[0-9a-f-]{36}$/;

export async function GET(_req, { params }) {
  const { id, mediaId } = await params;
  if (!UUID.test(id) || !UUID.test(mediaId)) return new Response(null, { status: 404 });
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) return new Response(null, { status: 404 });
  const file = await readSiteImage(site.id, mediaId);
  if (!file) return new Response(null, { status: 404 });
  return new Response(file.data, {
    headers: {
      "content-type": "image/webp",
      // A stored file never changes (a new image is a new row).
      "cache-control": "private, max-age=86400, immutable",
    },
  });
}
