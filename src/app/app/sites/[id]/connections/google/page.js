// The old Połączenia → Google page (Search Console with Google Analytics
// below it), split in two (L.1): links and bookmarks land on the right one.
// `?ga=` flags came back from Google's consent screen for Analytics.
import { redirect } from "next/navigation";

export default async function OldGooglePage({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const ga = typeof sp?.ga === "string";
  const qs = new URLSearchParams(
    ga ? { ga: sp.ga } : typeof sp?.google === "string" ? { google: sp.google } : {},
  ).toString();
  redirect(
    `/app/sites/${id}/connections/${ga ? "analytics" : "search-console"}${qs ? `?${qs}` : ""}`,
  );
}
