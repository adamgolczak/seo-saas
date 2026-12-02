// Minimal gettext tooling for the WordPress plugin's Polish translation, so
// the build needs neither gettext nor WP-CLI: .po → .mo and .l10n.php
// (WordPress 6.5+ PHP translation files; .mo serves 6.2 to 6.4).

function unquote(s) {
  return JSON.parse(s.replace(/\\(?!["\\nt])/g, "\\\\"));
}

/** Parse a .po file into [{ msgid, msgidPlural?, msgstr: [] }] (header included). */
export function parsePo(text) {
  const entries = [];
  let cur = null;
  let field = null;
  const flush = () => {
    if (cur && cur.msgid !== undefined) entries.push(cur);
    cur = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      if (!line) flush();
      continue;
    }
    let m;
    if ((m = /^msgid\s+(".*")$/.exec(line))) {
      flush();
      cur = { msgid: unquote(m[1]), msgstr: [] };
      field = ["msgid"];
    } else if ((m = /^msgid_plural\s+(".*")$/.exec(line))) {
      cur.msgidPlural = unquote(m[1]);
      field = ["msgidPlural"];
    } else if ((m = /^msgstr\s+(".*")$/.exec(line))) {
      cur.msgstr[0] = unquote(m[1]);
      field = ["msgstr", 0];
    } else if ((m = /^msgstr\[(\d+)\]\s+(".*")$/.exec(line))) {
      cur.msgstr[Number(m[1])] = unquote(m[2]);
      field = ["msgstr", Number(m[1])];
    } else if (/^".*"$/.test(line) && cur && field) {
      const v = unquote(line);
      if (field[0] === "msgstr") cur.msgstr[field[1]] += v;
      else cur[field[0]] += v;
    } else {
      throw new Error(`cannot parse .po line: ${raw}`);
    }
  }
  flush();
  return entries;
}

const key = (e) => (e.msgidPlural ? `${e.msgid}\0${e.msgidPlural}` : e.msgid);
const value = (e) => e.msgstr.join("\0");

/** Compile to a little-endian .mo buffer. */
export function buildMo(entries) {
  const list = entries
    .filter((e) => e.msgid === "" || e.msgstr.some((s) => s))
    .map((e) => ({ k: Buffer.from(key(e), "utf8"), v: Buffer.from(value(e), "utf8") }))
    .sort((a, b) => Buffer.compare(a.k, b.k));
  const n = list.length;
  const headerSize = 28;
  const origTable = headerSize;
  const transTable = origTable + n * 8;
  let offset = transTable + n * 8;
  const keyData = [];
  const valData = [];
  const origEntries = [];
  const transEntries = [];
  for (const { k } of list) {
    origEntries.push([k.length, offset]);
    keyData.push(k, Buffer.from([0]));
    offset += k.length + 1;
  }
  for (const { v } of list) {
    transEntries.push([v.length, offset]);
    valData.push(v, Buffer.from([0]));
    offset += v.length + 1;
  }
  const head = Buffer.alloc(transTable + n * 8);
  head.writeUInt32LE(0x950412de, 0);
  head.writeUInt32LE(0, 4);
  head.writeUInt32LE(n, 8);
  head.writeUInt32LE(origTable, 12);
  head.writeUInt32LE(transTable, 16);
  head.writeUInt32LE(0, 20);
  head.writeUInt32LE(offset, 24);
  origEntries.forEach(([len, off], i) => {
    head.writeUInt32LE(len, origTable + i * 8);
    head.writeUInt32LE(off, origTable + i * 8 + 4);
  });
  transEntries.forEach(([len, off], i) => {
    head.writeUInt32LE(len, transTable + i * 8);
    head.writeUInt32LE(off, transTable + i * 8 + 4);
  });
  return Buffer.concat([head, ...keyData, ...valData]);
}

/** A PHP string literal; NUL bytes become "\0" concatenations. */
function phpString(s) {
  return s
    .split("\0")
    .map((part) => `'${part.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`)
    .join(' . "\\0" . ');
}

/** Compile to a WordPress .l10n.php file. */
export function buildL10nPhp(entries) {
  const header = entries.find((e) => e.msgid === "");
  const meta = {};
  for (const line of (header?.msgstr[0] ?? "").split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const lines = ["<?php", "return array("];
  for (const [k, v] of Object.entries(meta)) lines.push(`\t${phpString(k)} => ${phpString(v)},`);
  lines.push("\t'messages' => array(");
  for (const e of entries) {
    if (e.msgid === "" || !e.msgstr.some((s) => s)) continue;
    lines.push(`\t\t${phpString(key(e))} => ${phpString(value(e))},`);
  }
  lines.push("\t),", ");", "");
  return lines.join("\n");
}
