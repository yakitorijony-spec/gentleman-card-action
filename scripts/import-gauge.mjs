#!/usr/bin/env node
/**
 * センテンス審査の「書き出し」コード（GCG1 …）を data/gauge.json に恒久反映する。
 *   node scripts/import-gauge.mjs code.txt          … 差分を表示（書かない）
 *   node scripts/import-gauge.mjs code.txt --write  … data/gauge.json に書く
 *   pbpaste | node scripts/import-gauge.mjs - --write
 * 語の weight（words）と面白さ（fun）だけを入れ替える。魔法「俺の」の上乗せ（words.ore）も含む。組み合わせ補正（pairs）と base はそのまま。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KINDS, ORE, WORD_KINDS, parseGaugeCode } from "../js/gauge.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const source = args.find((arg) => !arg.startsWith("--"));
if (!source) {
  console.error("使い方: node scripts/import-gauge.mjs <コードのファイル | -> [--write]");
  process.exit(1);
}
const code = readFileSync(source === "-" ? 0 : source, "utf8");
const body = parseGaugeCode(code);
const path = join(root, "data/gauge.json");
const gauge = JSON.parse(readFileSync(path, "utf8"));
const cards = JSON.parse(readFileSync(join(root, "data/cards.json"), "utf8"));
const known = Object.fromEntries(KINDS.map((kind) => [kind, new Set(cards[kind].map((item) => (typeof item === "string" ? item : item.text)))]));
known.ore = new Set([ORE]);

const changes = [];
const unknown = [];
for (const kind of WORD_KINDS) {
  gauge.fun ??= {};
  gauge.fun[kind] ??= {};
  gauge.words[kind] ??= {};
  for (const [text, value] of Object.entries(body.words[kind] || {})) {
    if (!known[kind].has(text)) {
      unknown.push(`${kind}:${text}`);
      continue;
    }
    const before = gauge.words[kind][text];
    const after = Math.max(0, Math.round(value * 10) / 10);
    if (before !== after) changes.push({ kind, text, before, after });
    gauge.words[kind][text] = after;
  }
  for (const [text, value] of Object.entries(body.fun?.[kind] || {})) {
    if (!known[kind].has(text) || typeof value !== "number" || !Number.isFinite(value)) continue;
    gauge.fun[kind][text] = Math.round(value * 10) / 10;
  }
}

changes.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
console.log(`回答 ${body.n} 件から。weight が変わる語 ${changes.length}`);
for (const c of changes.slice(0, 30)) console.log(`  ${c.kind}:${c.text}  ${c.before} → ${c.after}`);
if (unknown.length) console.log(`cards.json に無い語は飛ばしました: ${unknown.join(" ")}`);

if (args.includes("--write")) {
  gauge.imported = { at: body.at, n: body.n };
  writeFileSync(path, `${JSON.stringify(gauge, null, 1)}\n`);
  console.log("data/gauge.json を書きました");
} else {
  console.log("（確認だけ。書くときは --write）");
}
