// New authors created in WordPress by the app (D47): the `upsert_author`
// command, its ack, failures, bio updates and the e-mail never being kept.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { outboxCommands, siteAuthors, wpUsers } from "@/db/schema/index.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import {
  createAuthor,
  newAuthorEmails,
  listSiteAuthors,
  removeFailedAuthor,
  renderAuthors,
  setDefaultAuthor,
  updateAuthor,
} from "@/lib/brief/runs.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite, customerWithAccess } from "../helpers/plugin.js";
import { createSite } from "@/lib/sites.js";

beforeEach(resetDb);
afterAll(closeDb);

async function authorCommand(siteId) {
  const leased = await leaseCommands(siteId, { hasAccess: true });
  return leased.find((c) => c.kind === "upsert_author");
}

const result = (over = {}) => ({
  wp_user_id: 7,
  display_name: "Anna Nowak",
  roles: ["author"],
  bio: "Instalatorka od 2012 r.",
  profile_url: "https://firma.pl/author/anna-nowak/",
  ...over,
});

describe("creating an author", () => {
  it("queues the command, links the WordPress user on ack and forgets the e-mail", async () => {
    const { siteId, user } = await connectedSite();
    const author = await createAuthor({
      siteId,
      userId: user.id,
      name: "  Anna Nowak ",
      email: "anna@firma.pl",
      roleText: "instalatorka",
      expertise: ["pompy ciepła"],
      bio: "Instalatorka od 2012 r.",
    });
    expect(author).toMatchObject({ wpUserId: null, wpState: "creating", name: "Anna Nowak" });
    // Not offered to skills or as default until WordPress has the account.
    expect(renderAuthors(await listSiteAuthors(siteId))).toEqual([]);
    await expect(setDefaultAuthor({ siteId, authorId: author.id })).rejects.toMatchObject({
      code: "not_linked",
    });

    const cmd = await authorCommand(siteId);
    expect(cmd.payload).toEqual({
      ref: author.id,
      display_name: "Anna Nowak",
      email: "anna@firma.pl",
      bio: "Instalatorka od 2012 r.",
    });

    expect(await ackCommand(siteId, { command_id: cmd.id, ok: true, result: result() })).toEqual({
      status: "acked",
    });
    const [linked] = await listSiteAuthors(siteId);
    expect(linked).toMatchObject({
      wpUserId: 7,
      wpState: "ok",
      expertise: ["pompy ciepła"],
      expertiseSource: "customer",
      wpBio: "Instalatorka od 2012 r.",
    });
    const [stored] = await getDb()
      .select()
      .from(outboxCommands)
      .where(eq(outboxCommands.id, cmd.id));
    expect(stored.payload.email).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain("anna@firma.pl");
    await setDefaultAuthor({ siteId, authorId: author.id });
  });

  it("marks the author failed when WordPress refuses, and the e-mail is still forgotten", async () => {
    const { siteId } = await connectedSite();
    const author = await createAuthor({ siteId, name: "Jan Kowalski", email: "jan@firma.pl" });
    const cmd = await authorCommand(siteId);
    await ackCommand(siteId, {
      command_id: cmd.id,
      ok: false,
      error: { code: "email_exists", message: "a user with this e-mail exists", retryable: false },
    });
    const [row] = await getDb().select().from(siteAuthors).where(eq(siteAuthors.id, author.id));
    expect(row).toMatchObject({ wpState: "failed", wpError: "email_exists", wpUserId: null });
    const [stored] = await getDb()
      .select()
      .from(outboxCommands)
      .where(eq(outboxCommands.id, cmd.id));
    expect(stored.payload.email).toBeUndefined();
    await removeFailedAuthor({ siteId, authorId: author.id });
    expect(await listSiteAuthors(siteId)).toEqual([]);
  });

  it("drops the pending row when that WordPress user is already an author", async () => {
    const { siteId } = await connectedSite();
    await getDb()
      .insert(wpUsers)
      .values({ siteId, wpUserId: 7, displayName: "Anna", roles: ["author"] });
    const existing = await getDb()
      .insert(siteAuthors)
      .values({ siteId, wpUserId: 7, name: "Anna" })
      .returning();
    const pending = await createAuthor({ siteId, name: "Anna Nowak" });
    const cmd = await authorCommand(siteId);
    await ackCommand(siteId, { command_id: cmd.id, ok: true, result: result() });
    const rows = await listSiteAuthors(siteId);
    expect(rows.map((r) => r.id)).toEqual([existing[0].id]);
    expect(rows.some((r) => r.id === pending.id)).toBe(false);
  });

  it("validates input and needs a connected site", async () => {
    const { siteId } = await connectedSite();
    await expect(createAuthor({ siteId, name: "A" })).rejects.toMatchObject({ code: "bad_name" });
    await expect(createAuthor({ siteId, name: "Anna", email: "nie-email" })).rejects.toMatchObject({
      code: "bad_email",
    });
    const { customerId, user } = await customerWithAccess();
    const pendingSite = await createSite({ customerId, url: "https://inna.pl", userId: user.id });
    await expect(createAuthor({ siteId: pendingSite.id, name: "Anna" })).rejects.toMatchObject({
      code: "connectFirst",
    });
  });
});

describe("bio updates", () => {
  it("sends a changed bio to WordPress and shows it right away; an unchanged one sends nothing", async () => {
    const { siteId } = await connectedSite();
    await getDb()
      .insert(wpUsers)
      .values({ siteId, wpUserId: 3, displayName: "Piotr", roles: ["editor"], bio: "Stare bio" });
    const [a] = await getDb()
      .insert(siteAuthors)
      .values({ siteId, wpUserId: 3, name: "Piotr" })
      .returning();

    await updateAuthor({ siteId, authorId: a.id, bio: "Stare bio" });
    expect(await authorCommand(siteId)).toBeUndefined();

    await updateAuthor({ siteId, authorId: a.id, bio: " Nowe bio " });
    const [shown] = await listSiteAuthors(siteId);
    expect(shown.wpBio).toBe("Nowe bio");
    const cmd = await authorCommand(siteId);
    expect(cmd.payload).toEqual({ ref: a.id, wp_user_id: 3, bio: "Nowe bio" });

    await ackCommand(siteId, {
      command_id: cmd.id,
      ok: true,
      result: result({ wp_user_id: 3, display_name: "Piotr", roles: ["editor"], bio: "Nowe bio" }),
    });
    const [u] = await getDb()
      .select()
      .from(wpUsers)
      .where(and(eq(wpUsers.siteId, siteId), eq(wpUsers.wpUserId, 3)));
    expect(u).toMatchObject({ bio: "Nowe bio", roles: ["editor"] });
  });
});

describe("new author and review links (D126)", () => {
  it("Pro: the e-mail is for review links; WordPress gets it only with the login box", () => {
    expect(newAuthorEmails({ email: " anna@firma.pl ", canApprove: true }, true)).toEqual({
      email: "",
      reviewEmail: "anna@firma.pl",
      reviewCanApprove: true,
      consentRequired: false,
    });
    expect(newAuthorEmails({ email: "anna@firma.pl", wpLogin: true }, true)).toEqual({
      email: "anna@firma.pl",
      reviewEmail: "anna@firma.pl",
      reviewCanApprove: false,
      consentRequired: false,
    });
    expect(() => newAuthorEmails({ email: "", wpLogin: true }, true)).toThrow(
      expect.objectContaining({ code: "login_needs_email" }),
    );
  });

  it("Starter: the e-mail is the WordPress login's, no review settings", () => {
    expect(
      newAuthorEmails({ email: "anna@firma.pl", wpLogin: false, canApprove: true }, false),
    ).toEqual({ email: "anna@firma.pl" });
  });

  it("keeps the review e-mail and approval on the author, not in WordPress", async () => {
    const { siteId } = await connectedSite();
    const author = await createAuthor({
      siteId,
      name: "Anna Nowak",
      ...newAuthorEmails({ email: "Anna@Firma.pl", canApprove: true }, true),
    });
    expect(author).toMatchObject({ reviewEmail: "anna@firma.pl", reviewCanApprove: true });
    const cmd = await authorCommand(siteId);
    expect(cmd.payload.email).toBeNull();
    await ackCommand(siteId, { command_id: cmd.id, ok: true, result: result() });
    const [linked] = await listSiteAuthors(siteId);
    expect(linked).toMatchObject({
      wpUserId: 7,
      reviewEmail: "anna@firma.pl",
      reviewCanApprove: true,
    });
  });

  it("refuses a bad review e-mail", async () => {
    const { siteId } = await connectedSite();
    await expect(
      createAuthor({ siteId, name: "Anna", reviewEmail: "nie-email" }),
    ).rejects.toMatchObject({ code: "bad_email" });
  });
});
