"use server";
// "Moje konto" → "Zespół" (D108): invite, resend, cancel, remove (owner
// only, checked again in src/lib/team.js), and joining from an invitation.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { logger } from "@/lib/logger.js";
import { requireOwner, requireUser } from "@/lib/session.js";
import {
  TeamError,
  acceptInvitation,
  cancelInvitation,
  inviteMember,
  removeMember,
  resendInvitation,
  setMemberSites,
} from "@/lib/team.js";

const log = logger.child({ mod: "team" });

/** Run a team change; TeamError codes become `{ error }` for the form. */
async function run(fn, okMessage) {
  try {
    await fn();
  } catch (err) {
    if (err instanceof TeamError) return { ok: false, error: err.code };
    log.error("team action failed", { err: err.message });
    return { ok: false, error: "generic" };
  }
  refresh();
  return { ok: true, message: okMessage };
}

/** The site picker (D139): null = every site, else the ticked ids. */
function siteChoice(formData) {
  if (formData.get("access") !== "chosen") return null;
  return formData.getAll("sites").map(String);
}

export async function inviteAction(_prev, formData) {
  const { user, customerId } = await requireOwner();
  const email = String(formData.get("email") ?? "");
  const siteIds = siteChoice(formData);
  let resent = false;
  const result = await run(async () => {
    ({ resent } = await inviteMember({ customerId, userId: user.id, email, siteIds }));
  }, "invited");
  return result.ok
    ? { ...result, message: resent ? "resent" : "invited", email, at: Date.now() }
    : result;
}

/** "Zmień strony" (D139): which sites a member sees. */
export async function memberSitesAction(_prev, formData) {
  const { user, customerId } = await requireOwner();
  const memberUserId = String(formData.get("userId") ?? "");
  return run(
    () =>
      setMemberSites({ customerId, userId: user.id, memberUserId, siteIds: siteChoice(formData) }),
    "sitesSaved",
  );
}

export async function resendInvitationAction(_prev, formData) {
  const { user, customerId } = await requireOwner();
  const invitationId = String(formData.get("invitationId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(invitationId)) return { ok: false, error: "not_found" };
  return run(() => resendInvitation({ customerId, userId: user.id, invitationId }), "resent");
}

export async function cancelInvitationAction(_prev, formData) {
  const { user, customerId } = await requireOwner();
  const invitationId = String(formData.get("invitationId") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(invitationId)) return { ok: false, error: "not_found" };
  return run(() => cancelInvitation({ customerId, userId: user.id, invitationId }), "cancelled");
}

export async function removeMemberAction(_prev, formData) {
  const { user, customerId } = await requireOwner();
  const memberUserId = String(formData.get("userId") ?? "");
  return run(() => removeMember({ customerId, userId: user.id, memberUserId }), "removed");
}

/** "Dołącz do zespołu" on the invitation page, for a signed-in login. */
export async function acceptInvitationAction(_prev, formData) {
  const user = await requireUser();
  const token = String(formData.get("token") ?? "");
  try {
    await acceptInvitation({ token, user });
  } catch (err) {
    if (err instanceof TeamError) return { ok: false, error: err.code };
    log.error("joining a team failed", { err: err.message });
    return { ok: false, error: "generic" };
  }
  // The account page runs the usual checks (terms, D116) on the way in.
  redirect("/app");
}
