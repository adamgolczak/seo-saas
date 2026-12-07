// Small pure pieces of the plugin connection.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { homeUrlKey, isIpHost, sameHost } from "@/lib/plugin/url-key.js";
import { decryptSecret, encryptSecret, newSiteSecret, parseKeyring } from "@/lib/plugin/secrets.js";
import { endpointAllowed, hostAllowed, isPrivateAddress } from "@/lib/plugin/wakeup.js";
import { buildL10nPhp, buildMo, parsePo } from "@/lib/plugin/po.js";
import { createZip } from "@/lib/zip.js";
import { buildPostSchema } from "@/lib/jsonld.js";
import { webpFileName } from "@/lib/media.js";
import { safeNext } from "@/lib/safe-next.js";

describe("homeUrlKey", () => {
  it.each([
    ["https://www.Firma.pl/", "firma.pl"],
    ["http://firma.pl", "firma.pl"],
    ["firma.pl/blog/", "firma.pl/blog"],
    ["http://localhost:8080/", "localhost:8080"],
    ["https://firma.pl:443/", "firma.pl"],
  ])("%s → %s", (input, key) => expect(homeUrlKey(input)).toBe(key));
  it("rejects non-http URLs", () => {
    expect(homeUrlKey("ftp://firma.pl")).toBeNull();
    expect(homeUrlKey("https://user:pw@firma.pl")).toBeNull();
  });
  it("sameHost ignores www and scheme, not ports", () => {
    expect(sameHost("https://firma.pl", "http://www.firma.pl/wp-admin/")).toBe(true);
    expect(sameHost("http://localhost:8080", "http://localhost:3100")).toBe(false);
  });
});

describe("site secrets at rest", () => {
  const ring = parseKeyring(
    "new:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=,old:ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=",
  );
  it("encrypts with the first key and decrypts with any listed key (rotation)", () => {
    const secret = newSiteSecret();
    const enc = encryptSecret(secret, ring);
    expect(enc.keyId).toBe("new");
    expect(decryptSecret(enc.ciphertext, enc.keyId, ring)).toBe(secret);
    const oldRing = parseKeyring("old:ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=");
    const fromOld = encryptSecret(secret, oldRing);
    expect(decryptSecret(fromOld.ciphertext, "old", ring)).toBe(secret);
  });
  it("detects tampering and bad keyrings", () => {
    const enc = encryptSecret("x", ring);
    enc.ciphertext[enc.ciphertext.length - 1] ^= 1;
    expect(() => decryptSecret(enc.ciphertext, "new", ring)).toThrow();
    expect(() => parseKeyring("k1:c2hvcnQ=")).toThrow(/32 bytes/);
  });
});

describe("wake-up guards (SSRF)", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "192.0.0.8",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fd00::1",
    "fe80::1",
    "ff02::1",
    // IPv4-mapped IPv6, dotted and hex (what `new URL` turns
    // http://[::ffff:169.254.169.254]/ into) (M2 review #3)
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:a9fe:a9fe",
    "::ffff:c0a8:101",
    // IPv4-compatible, NAT64 and 6to4 forms of private IPv4
    "::7f00:1",
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "not-an-ip",
  ])("%s is private", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it("public addresses are allowed", () => {
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("2a00:1450:4001::1")).toBe(false);
    expect(isPrivateAddress("::ffff:5db8:d822")).toBe(false); // mapped 93.184.216.34
  });
  it("the hex form really is what a bracketed mapped URL becomes", () => {
    const host = new URL("http://[::ffff:169.254.169.254]/").hostname;
    expect(host).toBe("[::ffff:a9fe:a9fe]");
    expect(isPrivateAddress(host.slice(1, -1))).toBe(true);
  });
  it("only calls the site's own host", () => {
    expect(hostAllowed("firma.pl", "https://www.firma.pl/wp-admin/admin-ajax.php")).toBe(true);
    expect(hostAllowed("firma.pl/blog", "https://firma.pl/blog/wp-cron.php")).toBe(true);
    expect(hostAllowed("firma.pl", "http://169.254.169.254/latest")).toBe(false);
    expect(hostAllowed("localhost:8080", "http://localhost:8080/wp-cron.php")).toBe(true);
  });
  it("only calls admin-ajax.php and wp-cron.php there", () => {
    const ajax = (u) => endpointAllowed("firma.pl", u, "admin-ajax.php");
    const cron = (u) => endpointAllowed("firma.pl", u, "wp-cron.php");
    expect(ajax("https://firma.pl/wp-admin/admin-ajax.php")).toBe(true);
    expect(cron("https://www.firma.pl/wp-cron.php")).toBe(true);
    expect(cron("https://firma.pl/blog/wp-cron.php?x=1")).toBe(true);
    expect(ajax("https://firma.pl/wp-json/wp/v2/users")).toBe(false);
    expect(ajax("https://firma.pl/admin-ajax.php.html")).toBe(false);
    expect(ajax("https://firma.pl/xadmin-ajax.php")).toBe(false);
    expect(cron("https://firma.pl/wp-admin/admin-ajax.php")).toBe(false);
    expect(cron("https://evil.pl/wp-cron.php")).toBe(false);
  });
  it("tells IP-address hosts from domains", () => {
    expect(isIpHost("http://93.184.216.34/")).toBe(true);
    expect(isIpHost("http://[::ffff:7f00:1]:8080/")).toBe(true);
    expect(isIpHost("firma.pl")).toBe(false);
    expect(isIpHost("http://localhost:8080")).toBe(false);
    expect(isIpHost("not a url")).toBe(false);
  });
});

describe("plugin translations", () => {
  const po = `msgid ""
msgstr ""
"Language: pl_PL\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Plural-Forms: nplurals=3; plural=(n==1 ? 0 : 2);\\n"

msgid "Connect"
msgstr "Połącz"

msgid "Say \\"hi\\""
msgstr "Powiedz „cześć”"

msgid "%d post"
msgid_plural "%d posts"
msgstr[0] "%d wpis"
msgstr[1] "%d wpisy"
msgstr[2] "%d wpisów"
`;
  const entries = parsePo(po);
  it("parses singular, plural and escaped strings", () => {
    expect(entries).toHaveLength(4);
    expect(entries[2]).toMatchObject({ msgid: 'Say "hi"', msgstr: ["Powiedz „cześć”"] });
    expect(entries[3].msgstr).toEqual(["%d wpis", "%d wpisy", "%d wpisów"]);
  });
  const php = spawnSync("php", ["-v"]).status === 0;
  it.runIf(php)("writes a .l10n.php that PHP loads", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "seoa-po-"));
    const file = path.join(dir, "t.l10n.php");
    writeFileSync(file, buildL10nPhp(entries));
    const out = execFileSync(
      "php",
      ["-r", `$a = include '${file}'; echo json_encode($a, JSON_UNESCAPED_UNICODE);`],
      { encoding: "utf8" },
    );
    const data = JSON.parse(out);
    expect(data.messages.Connect).toBe("Połącz");
    expect(data.messages["%d post\u0000%d posts"]).toBe("%d wpis\u0000%d wpisy\u0000%d wpisów");
    expect(data["plural-forms"]).toMatch(/nplurals=3/);
  });
  const msgunfmt = spawnSync("msgunfmt", ["--version"]).status === 0;
  it.runIf(msgunfmt)("writes a .mo that gettext reads", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "seoa-mo-"));
    const file = path.join(dir, "t.mo");
    writeFileSync(file, buildMo(entries));
    const out = execFileSync("msgunfmt", [file], { encoding: "utf8" });
    expect(out).toContain('msgstr "Połącz"');
    expect(out).toContain('msgstr[2] "%d wpisów"');
  });
});

describe("zip", () => {
  const unzip = spawnSync("unzip", ["-v"]).status === 0;
  it.runIf(unzip)("creates an archive unzip accepts", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "seoa-zip-"));
    const file = path.join(dir, "t.zip");
    writeFileSync(file, createZip([{ name: "a/b.txt", data: Buffer.from("zażółć ".repeat(100)) }]));
    expect(execFileSync("unzip", ["-p", file, "a/b.txt"], { encoding: "utf8" })).toBe(
      "zażółć ".repeat(100),
    );
  });
});

describe("JSON-LD and names", () => {
  it("builds FAQ, author details and a standalone graph with tokens", () => {
    const s = buildPostSchema({
      post: { title: "T", description: "D" },
      author: { name: "Anna", jobTitle: "Instalator", knowsAbout: ["pompy ciepła"] },
      faq: [{ question: "Q?", answer: "A." }],
    });
    expect(s.faq).toEqual([{ question: "Q?", answer: "A." }]);
    expect(s.author).toEqual({ jobTitle: "Instalator", knowsAbout: ["pompy ciepła"] });
    const types = s.standalone["@graph"].map((n) => n["@type"]);
    expect(types).toEqual(["WebPage", "Article", "WebSite", "Organization", "Person", "FAQPage"]);
    expect(s.standalone["@graph"][1]["@id"]).toBe("{{permalink}}#article");
  });
  it("webpFileName strips Polish diacritics", () => {
    expect(webpFileName("Pompa ciepła: łódź Żółw!")).toBe("pompa-ciepla-lodz-zolw.webp");
    expect(webpFileName("")).toBe("obraz.webp");
  });
  it("login only returns to app paths", () => {
    expect(safeNext("/app/connect?site_url=x")).toBe("/app/connect?site_url=x");
    expect(safeNext("//evil.pl")).toBe("/app");
    expect(safeNext("/zaproszenie/abc_-1")).toBe("/zaproszenie/abc_-1");
    expect(safeNext("/zaproszenia")).toBe("/app");
    expect(safeNext("https://evil.pl")).toBe("/app");
    expect(safeNext(null)).toBe("/app");
  });
});

describe("guardedRequest", () => {
  it("connects through the validating lookup and refuses private hosts when told to", async () => {
    const http = await import("node:http");
    const { guardedRequest } = await import("@/lib/plugin/wakeup.js");
    const server = http.createServer((_req, res) => res.end("ok"));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    try {
      const ok = await guardedRequest(`http://localhost:${port}/`, { allowPrivate: true });
      expect(ok).toMatchObject({ status: 200, body: "ok", truncated: false });
      await expect(
        guardedRequest(`http://localhost:${port}/`, { allowPrivate: false }),
      ).rejects.toThrow(/private/);
      await expect(
        guardedRequest(`http://127.0.0.1:${port}/`, { allowPrivate: false }),
      ).rejects.toThrow(/private/);
      await expect(
        guardedRequest(`http://[::ffff:127.0.0.1]:${port}/`, { allowPrivate: false }),
      ).rejects.toThrow(/private/);
    } finally {
      server.close();
    }
  });
});
