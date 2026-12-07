"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session.js";
import { clientIp, missingLegalDetails, recordLegalAcceptance } from "@/lib/legal.js";
import { getConfig } from "@/lib/config.js";
import { safeNext } from "@/lib/safe-next.js";

/** "Akceptuję" on the one-time terms screen (D116). */
export async function acceptLegalAction(_prev, formData) {
  const user = await requireUser();
  if (formData.get("accept") !== "on") return { error: "required" };
  // Terms with "[do uzupełnienia]" in them are not a valid acceptance (F25).
  // Start-up already fails in production; this guards a config read late.
  if (getConfig().isProd && missingLegalDetails().length) return { error: "notReady" };
  const h = await headers();
  try {
    await recordLegalAcceptance({
      userId: user.id,
      source: "prompt",
      ipAddress: clientIp(h),
      userAgent: h.get("user-agent"),
    });
  } catch {
    return { error: "failed" };
  }
  redirect(safeNext(String(formData.get("next") ?? "/app")));
}
