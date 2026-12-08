#!/usr/bin/env node
/**
 * data/gauge.json（ノットエレガントゲージの初期 weight）を、既存の採点表から作り直す。
 *   node scripts/build-gauge.mjs          … 推定して結果を表示（書かない）
 *   node scripts/build-gauge.mjs --write  … data/gauge.json に書く
 *
 * 旧ルールの三節の点数（scores.json のペア点 + synergy.json の相性）を目標ゲージに直し、
 *   ゲージ = Σ 語の weight + Σ 組み合わせ補正
 * を最小二乗で当てはめる。組み合わせ補正は
 *   何が×どうなってる / どうなってる×どうなってる … synergy.json の相性 × 3
 *   どうなってる×名詞 / 何が×名詞 … 当てはめの残差（意味が重なる組ほど上乗せ）
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeCards, douPairId, naniPairId } from "../js/cards.js";
import { GAUGE, gaugeOfWords, pairKey, wordKey, wordsOfPick } from "../js/gauge.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const cards = normalizeCards(read("data/cards.json"));
const scores = read("data/scores.json");
const synergy = read("data/synergy.json");

/* 旧ルールの三節の点数（engine.js の前の judgePhrase と同じ）。 */
function legacyDou(dou, noun) {
  const card = cards.dou[dou];
  const direct = scores.entries[douPairId(dou, noun)];
  const aliasText = card.text === "硬くなった" ? "太くて硬い" : "湿ってる";
  const alias = cards.dou.findIndex((item) => item.text === aliasText);
  const source = direct || scores.entries[douPairId(alias, noun)];
  if (!card.gekiatsu) return source.score;
  let score = source.score;
  if (score < 0) score = Math.max(-12, score - 1);
  else if (score > 0 && score <= 4) score = -8;
  else if (score > 4) score = Math.min(12, score + 1);
  return score;
}
const SYN_ALIAS = { 濡れた: "湿ってる", 硬くなった: "太くて硬い" };
const synIndex = (dou) => {
  const alias = SYN_ALIAS[cards.dou[dou].text];
  return alias ? cards.dou.findIndex((card) => card.text === alias) : dou;
};
const pad = (n) => String(n + 1).padStart(2, "0");
function naniDouSyn(nani, dou) {
  return synergy.naniDou[`w${pad(nani)}-d${pad(synIndex(dou))}`] ?? 0;
}
function douDouSyn(a, b) {
  const x = Math.min(synIndex(a), synIndex(b));
  const y = Math.max(synIndex(a), synIndex(b));
  return x === y ? 2 : synergy.douDou[`${pad(x)}-${pad(y)}`] ?? 0;
}
function legacyScore(nani, dous, noun) {
  const parts = [scores.nani[naniPairId(nani, noun)].score, ...dous.map((dou) => legacyDou(dou, noun))];
  let syn = dous.reduce((sum, dou) => sum + naniDouSyn(nani, dou), 0);
  if (dous.length === 2) syn += douDouSyn(dous[0], dous[1]);
  syn = Math.max(-2, Math.min(2, syn));
  if (parts.some((s) => s < 0)) {
    let score = Math.min(...parts);
    if (parts.filter((s) => s < 0).length >= 2 && syn > 0) score = Math.max(-12, score - 1);
    return score;
  }
  if (parts.some((s) => s === 0)) return 0;
  return Math.max(2, Math.min(12, Math.max(...parts) + syn));
}

/* 旧点数 → 目標ゲージ。健全 <50、ほのか 50〜85、ギリギリ 85〜100、アウト >100。 */
const TARGET = { 2: 22, 3: 32, 4: 42, 5: 56, 6: 66, 7: 76, 8: 84, 9: 87, 10: 89, 11: 91, 12: 93 };
const target = (score) => (score < 0 ? 100 + 1.4 * -score : TARGET[score]);
const legacyTier = (s) => (s === 0 ? "意味不明" : s < 0 ? "アウト" : s <= 4 ? "上品" : s <= 7 ? "ほのか" : "ギリギリ");
const gaugeTier = (g) => (g > GAUGE.max ? "アウト" : g >= 85 ? "ギリギリ" : g >= 50 ? "ほのか" : "上品");

/* 標本：一枚どうなってるは全組、エクストラは乱数で 12000 件。 */
let seed = 7;
const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const samples = [];
for (let nani = 0; nani < cards.nani.length; nani += 1) {
  for (let dou = 0; dou < cards.dou.length; dou += 1) {
    for (let noun = 0; noun < cards.meishi.length; noun += 1) {
      samples.push({ nani, dou: [dou], noun, score: legacyScore(nani, [dou], noun) });
    }
  }
}
for (let i = 0; i < 12000; i += 1) {
  const a = Math.floor(rng() * cards.dou.length);
  let b = Math.floor(rng() * (cards.dou.length - 1));
  if (b >= a) b += 1;
  const nani = Math.floor(rng() * cards.nani.length);
  const noun = Math.floor(rng() * cards.meishi.length);
  samples.push({ nani, dou: [a, b], noun, score: legacyScore(nani, [a, b], noun) });
}
const fit = samples.filter((s) => s.score !== 0).map((s) => ({ ...s, y: target(s.score), words: wordsOfPick(cards, s.nani, s.dou, s.noun) }));

const model = { base: 0, words: { nani: {}, dou: {}, meishi: {} }, fun: { nani: {}, dou: {}, meishi: {} }, pairs: {} };
for (const kind of ["nani", "dou", "meishi"]) for (const card of cards[kind]) model.words[kind][card.text] = 20;
const k = (kind, index) => wordKey(kind, cards[kind][index].text);
for (let nani = 0; nani < cards.nani.length; nani += 1) {
  for (let dou = 0; dou < cards.dou.length; dou += 1) {
    const syn = naniDouSyn(nani, dou);
    if (syn) model.pairs[pairKey(k("nani", nani), k("dou", dou))] = syn * 3;
  }
}
for (let a = 0; a < cards.dou.length; a += 1) {
  for (let b = a + 1; b < cards.dou.length; b += 1) {
    const syn = douDouSyn(a, b);
    if (syn) model.pairs[pairKey(k("dou", a), k("dou", b))] = syn * 3;
  }
}
const fixedPairs = { ...model.pairs };

const raw = (s) => {
  let sum = model.base;
  for (const w of s.words) sum += w.factor * model.words[w.kind][w.text];
  for (let i = 0; i < s.words.length; i += 1) {
    for (let j = i + 1; j < s.words.length; j += 1) {
      const a = s.words[i];
      const b = s.words[j];
      const v = model.pairs[pairKey(wordKey(a.kind, a.text), wordKey(b.kind, b.text))];
      if (v) sum += (a.kind === "dou" && b.kind === "dou" ? 1 : a.factor * b.factor) * v;
    }
  }
  return sum;
};

function refitWords(rounds) {
  for (let r = 0; r < rounds; r += 1) {
    for (const kind of ["nani", "dou", "meishi"]) {
      const acc = {};
      for (const s of fit) {
        const res = s.y - raw(s);
        for (const w of s.words) {
          if (w.kind !== kind) continue;
          acc[w.text] ??= [0, 0];
          acc[w.text][0] += w.factor * res;
          acc[w.text][1] += w.factor * w.factor;
        }
      }
      for (const [text, [num, den]] of Object.entries(acc)) model.words[kind][text] += num / den;
    }
  }
}

function refitPairs(kindPair, minAbs) {
  const acc = {};
  for (const s of fit) {
    if (s.dou.length !== 1) continue;
    const res = s.y - raw(s);
    const key = kindPair === "dou"
      ? pairKey(k("dou", s.dou[0]), k("meishi", s.noun))
      : pairKey(k("nani", s.nani), k("meishi", s.noun));
    acc[key] ??= [0, 0];
    acc[key][0] += res;
    acc[key][1] += 1;
  }
  for (const [key, [sum, n]] of Object.entries(acc)) {
    const value = Math.round((model.pairs[key] || 0) + (sum / n) * (n / (n + 3)));
    if (Math.abs(value) >= minAbs) model.pairs[key] = value;
    else delete model.pairs[key];
  }
}

refitWords(40);
for (let round = 0; round < 3; round += 1) {
  refitPairs("dou", 5);
  refitPairs("nani", 5);
  refitWords(6);
}

/* 語の weight は 0 以上。種別ごとの最小を 0 に寄せ、ずれは base へ。 */
for (const kind of ["nani", "dou", "meishi"]) {
  const min = Math.min(...Object.values(model.words[kind]));
  for (const text of Object.keys(model.words[kind])) model.words[kind][text] = Math.round((model.words[kind][text] - min) * 10) / 10;
  model.base += min;
}
model.base = Math.round(model.base * 10) / 10;

/* 検算：旧段階との一致。 */
const confusion = {};
let agree = 0;
let n = 0;
let sq = 0;
for (const s of samples) {
  if (s.score === 0) continue;
  const g = gaugeOfWords(model, wordsOfPick(cards, s.nani, s.dou, s.noun));
  const key = `${legacyTier(s.score)}→${gaugeTier(g)}`;
  confusion[key] = (confusion[key] || 0) + 1;
  if (legacyTier(s.score) === gaugeTier(g)) agree += 1;
  n += 1;
  sq += (g - target(s.score)) ** 2;
}
console.log(`base ${model.base}  pairs ${Object.keys(model.pairs).length}  一致 ${((agree / n) * 100).toFixed(1)}%  RMSE ${Math.sqrt(sq / n).toFixed(1)}`);
console.log(Object.entries(confusion).sort().map(([key, v]) => `${key} ${v}`).join("\n"));
for (const kind of ["nani", "dou", "meishi"]) {
  console.log(kind, Object.entries(model.words[kind]).sort((a, b) => b[1] - a[1]).map(([t, v]) => `${t}${v}`).join(" "));
}

if (process.argv.includes("--write")) {
  const out = {
    version: 1,
    about: "ノットエレガントゲージ。ゲージ = base + Σ 語の weight（エクストラ時のどうなってるは ×0.7）+ Σ 組み合わせ補正（pairs）。100 を超えたら完全アウト。fun は面白さの戦闘力補正。scripts/build-gauge.mjs が旧採点表から推定、scripts/import-gauge.mjs がセンテンス審査の書き出しコードを反映する。",
    base: model.base,
    // 魔法「俺の」は採点表に無いので、今の gauge.json の値を引き継ぐ。
    words: { ...model.words, ore: read("data/gauge.json").words?.ore || { 俺の: 12 } },
    fun: { ...model.fun, ore: read("data/gauge.json").fun?.ore || { 俺の: 4 } },
    pairs: Object.fromEntries(Object.entries(model.pairs).sort()),
  };
  writeFileSync(join(root, "data/gauge.json"), `${JSON.stringify(out, null, 1)}\n`);
  console.log("data/gauge.json を書きました");
}
