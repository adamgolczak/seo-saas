// Team invitation link (D108). Public: the token is the key. What the page
// shows depends on the invitation and on who is signed in:
// - link used, cancelled or unknown → "nie działa"; past 7 days → "wygasło"
// - signed in as the invited address → "Dołącz do zespołu" (or "już jesteś")
// - signed in as someone else → sign out first
// - the address already has an account elsewhere → D34: ask for another address
// - the address has a login without an account → sign in, then join
// - no login yet → sign-up form for that address (no separate verification)
import { Suspense } from "react";
import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { ButtonLink, Card, Notice, PageSkeleton, TextLink } from "@/components/ui.js";
import { AcceptInvitationForm } from "@/components/app/team-forms.js";
import { InviteSignupForm } from "@/components/auth/invite-signup-form.js";
import { LogoutButton } from "@/components/auth/logout-button.js";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants.js";
import { getSession } from "@/lib/session.js";
import { findInvitation, getMembership } from "@/lib/team.js";

export const metadata = { robots: { index: false, follow: false } };

export default async function InvitationPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <Invitation params={params} />
    </Suspense>
  );
}

async function Invitation({ params }) {
  await connection(); // the invitation's state is read per request, never prerendered
  const { token } = await params;
  const t = await getTranslations("Team.join");
  const format = await getFormatter();
  const session = await getSession();
  const inv = await findInvitation(token);
  const here = `/zaproszenie/${token}`;
  const user = session?.user ?? null;

  if (!inv || inv.state === "cancelled" || inv.state === "accepted") {
    // A login that used this link already is simply in the team.
    if (inv?.state === "accepted" && user && inv.acceptedBy === user.id) {
      return <Already t={t} />;
    }
    return (
      <Card title={t("invalidTitle")}>
        <p>{t("invalid")}</p>
        <TextLink href="/login">{t("toLogin")}</TextLink>
      </Card>
    );
  }
  if (inv.state === "expired") {
    return (
      <Card title={t("expiredTitle")}>
        <p>{t("expired", { inviter: inv.inviter ?? "" })}</p>
      </Card>
    );
  }

  const lead = t("lead", {
    inviter: inv.inviter ?? "",
    date: format.dateTime(inv.expiresAt, { day: "numeric", month: "long" }),
  });

  if (user) {
    if (user.email.toLowerCase() !== inv.email.toLowerCase()) {
      return (
        <Card title={t("title")}>
          <p>{lead}</p>
          <Notice tone="warn">{t("otherLogin", { email: inv.email, current: user.email })}</Notice>
          <LogoutButton to={here}>{t("logout")}</LogoutButton>
        </Card>
      );
    }
    const membership = await getMembership(user.id);
    if (membership?.customerId === inv.customerId) return <Already t={t} />;
    if (membership) return <OtherAccount t={t} lead={lead} email={inv.email} />;
    return (
      <Card title={t("title")}>
        <p>{lead}</p>
        <AcceptInvitationForm token={token} />
      </Card>
    );
  }

  if (inv.account?.inThisTeam) return <Already t={t} />;
  if (inv.account?.inOtherTeam) return <OtherAccount t={t} lead={lead} email={inv.email} />;
  if (inv.account) {
    return (
      <Card title={t("title")}>
        <p>{lead}</p>
        <p>{t("hasLogin", { email: inv.email })}</p>
        <ButtonLink variant="primary" href={`/login?next=${encodeURIComponent(here)}`}>
          {t("toLogin")}
        </ButtonLink>
      </Card>
    );
  }
  return (
    <Card title={t("title")}>
      <p>{lead}</p>
      <InviteSignupForm token={token} email={inv.email} minPasswordLength={MIN_PASSWORD_LENGTH} />
    </Card>
  );
}

function Already({ t }) {
  return (
    <Card title={t("alreadyTitle")}>
      <p>{t("already")}</p>
      <ButtonLink variant="primary" href="/app">
        {t("toApp")}
      </ButtonLink>
    </Card>
  );
}

/** D34: one account per login; the owner has to invite another address. */
function OtherAccount({ t, lead, email }) {
  return (
    <Card title={t("title")}>
      <p>{lead}</p>
      <Notice tone="warn">{t("otherAccount", { email })}</Notice>
    </Card>
  );
}
