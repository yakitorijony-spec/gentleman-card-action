#!/usr/bin/env node
/** engine.js / cpu.js / main.js を node で import して、ゲージ判定と戦闘の検算を出力する。 node scripts/verify-engine.mjs */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeCards } from "../js/cards.js";
import * as engine from "../js/engine.js";
import { CPU_LEVELS, cpuAct } from "../js/cpu.js";
import { analyzeAnswers, exportGaugeCode, gaugeOfWords, gaugeView, nextSentence, parseGaugeCode, sentenceId, wordsOfPick } from "../js/gauge.js";
import { entryFromLegacyId } from "../js/review.js";
await import("../js/main.js");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const cards = normalizeCards(read("data/cards.json"));
const scores = read("data/scores.json");
const gauge = read("data/gauge.json");
const magic = read("data/magic.json");
const tables = { cards, scores, gauge };
const { GAUGE, RULES, judgePhrase, computeDamage, combatPower } = engine;
const idx = (kind, text) => {
  const at = cards[kind].findIndex((card) => card.text === text);
  assert.ok(at >= 0, `${text} がありません`);
  return at;
};
const show = (label, j, extra = "") => console.log(`  ${label}: ${j.line}  ゲージ ${j.gauge}  ${j.tier}  戦闘力 ${j.power}${extra}`);

/* 全組を一度なめて代表例を拾う。 */
const all = [];
for (let n = 0; n < cards.nani.length; n += 1) {
  for (let d = 0; d < cards.dou.length; d += 1) {
    for (let m = 0; m < cards.meishi.length; m += 1) all.push({ n, d: [d], m, j: judgePhrase(tables, n, [d], m) });
  }
}
const by = (f) => all.filter((row) => f(row.j));
console.log("■ 一枚どうなってるの全組", all.length);
for (const tier of ["健全すぎ", "ほのかに際どい", "ギリギリ紳士", "完全アウト", "意味不明"]) {
  console.log(`  ${tier} ${by((j) => j.tier === tier).length}`);
}

console.log("\n■ ゲージ超え → 完全アウト");
const over = by((j) => j.out).sort((a, b) => a.j.gauge - b.j.gauge)[0];
const strong = by((j) => !j.out && !j.dud && j.gauge >= 60 && j.gauge < 70)[0];
show("アウト", over.j);
show("相手", strong.j);
assert.ok(over.j.gauge > GAUGE.max && over.j.power < 0);
const dmgOut = computeDamage({ ...over.j, timeBonus: 0 }, { ...strong.j, timeBonus: 20 });
console.log(`  ダメージ [自分, 相手] = [${dmgOut}]  （自爆 ${-over.j.power} + 相手の攻撃 ${strong.j.power + 20}、タイムボーナスはアウト側に付かない）`);
assert.deepEqual(dmgOut, [-over.j.power + strong.j.power + 20, 0]);
const sakippo = judgePhrase(tables, idx("nani", "先っぽが"), [idx("dou", "濡れた")], idx("meishi", "ちくわ"));
const sakippoPlain = judgePhrase(tables, idx("nani", "厚みが"), [idx("dou", "濡れた")], idx("meishi", "ちくわ"));
console.log(`  組み合わせ補正: 先っぽが+濡れた → ${sakippo.gauge}／厚みが+濡れた → ${sakippoPlain.gauge}（pairs の上乗せ ${gauge.pairs["dou:濡れた|nani:先っぽが"]}）`);
assert.ok(sakippo.gauge > sakippoPlain.gauge);

console.log("\n■ 危険ゾーン手前 → 高い戦闘力");
const edge = by((j) => !j.out && !j.dud && j.gauge >= 95).sort((a, b) => b.j.gauge - a.j.gauge)[0];
const mid = by((j) => !j.dud && j.gauge >= 60 && j.gauge < 65)[0];
const low = by((j) => !j.dud && j.gauge < 40)[0];
show("ギリギリ", edge.j);
show("中くらい", mid.j);
show("穏当", low.j);
assert.ok(edge.j.power > mid.j.power && mid.j.power > low.j.power);
console.log(`  式: 戦闘力 = ${RULES.powerBase} + ゲージ + max(0, ゲージ − ${GAUGE.dangerFrom}) + 面白さ → g=50:${engine.gaugePower(50)} g=70:${engine.gaugePower(70)} g=90:${engine.gaugePower(90)} g=100:${engine.gaugePower(100)}`);
console.log(`  自爆: ${RULES.outBase} + (ゲージ − 100) × ${RULES.outSlope}（最大 ${RULES.outMax}） → g=101:${engine.outDamage(101)} g=115:${engine.outDamage(115)} g=150:${engine.outDamage(150)}`);
console.log(`  出す前の表示: g=${mid.j.gauge} → ${engine.concealPower(mid.j, 20)}／g=${edge.j.gauge} → ${engine.concealPower(edge.j, 20)}／アウト → ${engine.concealPower(over.j, 20)}`);
assert.equal(engine.concealPower(edge.j), "？？？");
assert.equal(engine.concealPower(over.j), "？？？");
console.log(`  ゲージ表示: 42 → ${JSON.stringify(gaugeView(42))}  88 → ${JSON.stringify(gaugeView(88, 3))}  130 → ${JSON.stringify(gaugeView(130, 3))}`);
const grow = [
  wordsOfPick(cards, edge.n, [], null),
  wordsOfPick(cards, edge.n, edge.d, null),
  wordsOfPick(cards, edge.n, edge.d, edge.m),
].map((words) => gaugeOfWords(gauge, words));
console.log(`  選ぶたびに伸びる: ${grow.join(" → ")}`);

console.log("\n■ 意味不明");
const dud = by((j) => j.dud)[0];
show("意味不明", dud.j);
assert.equal(dud.j.power, 0);
const dmgDud = computeDamage({ ...dud.j, timeBonus: 30 }, { ...low.j, timeBonus: 0 });
console.log(`  対 ${low.j.line}（${low.j.power}）: ダメージ [${dmgDud}]  意味不明にタイムボーナスは付かない: 比較値 ${combatPower({ ...dud.j, timeBonus: 0 })}`);
assert.deepEqual(dmgDud, [low.j.power, 0]);

console.log("\n■ タイムボーナス込みの勝敗");
const a = { ...mid.j, timeBonus: 30 };
const bRow = by((j) => !j.dud && !j.out && j.power > mid.j.power && j.power < mid.j.power + 30)[0];
const b = { ...bRow.j, timeBonus: 0 };
console.log(`  A ${a.line} ${a.power}+30=${combatPower(a)}／B ${b.line} ${b.power}+0=${combatPower(b)}`);
const dmgBonus = computeDamage(a, b);
console.log(`  ダメージ [${dmgBonus}]  （素の戦闘力は B が上でも、ボーナスで A が勝つ）`);
assert.deepEqual(dmgBonus, [0, a.power + 30]);

console.log("\n■ ブースト");
const win = computeDamage({ ...edge.j, boost: true, timeBonus: 10 }, { ...mid.j, timeBonus: 10 });
const lose = computeDamage({ ...edge.j, timeBonus: 10 }, { ...mid.j, boost: true, timeBonus: 10 });
console.log(`  勝ってブースト: [${win}]  = (${edge.j.power}×2 + 10)`);
console.log(`  負けてブースト: [${lose}]  = 相手 ${edge.j.power}+10 + 自分 ${mid.j.power}×2`);
assert.deepEqual(win, [0, edge.j.power * 2 + 10]);
assert.deepEqual(lose, [0, edge.j.power + 10 + mid.j.power * 2]);

console.log("\n■ 紳士協定");
const game = engine.createGame({ mode: "cpu", cards, magic, rng: () => 0.42 });
game.hands[0] = { nani: [over.n], dou: [over.d[0]], meishi: [over.m], magic: ["flush"] };
game.hands[1] = { nani: [strong.n], dou: [strong.d[0]], meishi: [strong.m], magic: [] };
engine.lockIn(game, 0, { nani: over.n, dou: over.d, noun: over.m, timeBonus: 30 });
engine.lockIn(game, 1, { nani: strong.n, dou: strong.d, noun: strong.m, timeBonus: 20 });
const pending = engine.beginResolution(game, tables);
console.log(`  予定ダメージ [${pending.damage}]  紳士協定の順番 ${pending.flushQueue}  CPU なら結ぶ: ${engine.cpuWouldFlush(pending, 0)}`);
engine.respondFlush(game, 0, true);
engine.finishRound(game);
console.log(`  結んだあとの体力 [${game.hp}]`);
assert.deepEqual(game.hp, [RULES.hp, RULES.hp]);

console.log("\n■ 魔法「俺の」");
const oreArgs = [idx("nani", "先っぽが"), [idx("dou", "湿ってる")], idx("meishi", "バナナ")];
const plainOre = judgePhrase(tables, ...oreArgs);
const withOre = judgePhrase(tables, ...oreArgs, null, Math.random, true);
show("なし", plainOre);
show("俺の", withOre, `  面白さ ${withOre.fun}`);
assert.equal(withOre.line, "先っぽが湿ってる俺のバナナ");
assert.ok(withOre.gauge >= plainOre.gauge + gauge.words.ore["俺の"]);
assert.ok(withOre.out || withOre.power > plainOre.power);
const oreGame = engine.createGame({ mode: "cpu", cards, magic, rng: () => 0.3 });
oreGame.hands[0] = { nani: [oreArgs[0]], dou: oreArgs[1].slice(), meishi: [oreArgs[2]], magic: ["ore"] };
oreGame.hands[1] = { nani: [low.n], dou: low.d.slice(), meishi: [low.m], magic: [] };
assert.throws(() => engine.lockIn(oreGame, 1, { nani: low.n, dou: low.d, noun: low.m, ore: true }));
engine.lockIn(oreGame, 0, { nani: oreArgs[0], dou: oreArgs[1], noun: oreArgs[2], ore: true });
engine.lockIn(oreGame, 1, { nani: low.n, dou: low.d, noun: low.m });
const orePending = engine.beginResolution(oreGame, tables);
assert.equal(orePending.plays[0].line, withOre.line);
engine.finishRound(oreGame);
assert.ok(oreGame.discards.magic.includes("ore"));
console.log(`  対局で使用 → ${orePending.plays[0].line}  ダメージ [${orePending.damage}]  捨て札に 俺の`);
let cpuOre = 0;
let oreSeed = 5;
const oreRng = () => ((oreSeed = (oreSeed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (let i = 0; i < 200; i += 1) {
  const g = engine.createGame({ mode: "cpu", cards, magic, rng: oreRng });
  g.hands[1].magic = ["ore"];
  const choice = cpuAct(g, 1, tables);
  if (choice.ore) cpuOre += 1;
}
console.log(`  CPU（普通）が「俺の」を持っているとき使った割合 ${((cpuOre / 200) * 100).toFixed(0)}%`);
assert.ok(cpuOre > 0);

console.log("\n■ コンピュータ紳士の強さ（初手 400 局）");
let seed = 11;
const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (const level of Object.keys(CPU_LEVELS)) {
  let outs = 0;
  let sum = 0;
  let gsum = 0;
  let ok = 0;
  for (let i = 0; i < 400; i += 1) {
    const g = engine.createGame({ mode: "cpu", cards, magic, rng, cpuLevel: level });
    const choice = cpuAct(g, 1, tables);
    const j = judgePhrase(tables, choice.nani, choice.dou, choice.noun);
    gsum += j.gauge;
    if (j.out) outs += 1;
    else if (!j.dud) {
      sum += j.power;
      ok += 1;
    }
  }
  console.log(`  ${level}: 平均ゲージ ${(gsum / 400).toFixed(1)}  アウト ${((outs / 400) * 100).toFixed(1)}%  平均戦闘力（アウト以外）${(sum / ok).toFixed(1)}`);
}

console.log("\n■ センテンス審査（模擬回答 60 件で分析）");
const answers = [];
const seen = new Set();
for (let i = 0; i < 60; i += 1) {
  const q = nextSentence(gauge, cards, answers, seen, rng);
  seen.add(q.id);
  const g = q.gauge + (q.nani === "先っぽが" ? 25 : 0);
  const vulgar = g > 100 ? "アウト" : g >= 85 ? "ギリギリ" : g >= 50 ? "ほのか" : "上品";
  answers.push({ ...q, vulgar, fun: q.noun.length > 4 ? "高" : "中" });
}
console.log(`  俺の付きの出題 ${answers.filter((x) => x.ore).length}/60  例: ${answers.find((x) => x.ore)?.id}`);
assert.ok(answers.some((x) => x.ore));
const { model, report } = analyzeAnswers(gauge, answers);
console.log(`  帯に入った割合 ${report.fitBefore}/${report.judged} → ${report.fitAfter}/${report.judged}`);
console.log(`  先っぽが の weight ${gauge.words.nani["先っぽが"]} → ${model.words.nani["先っぽが"]}（回答 ${answers.filter((x) => x.nani === "先っぽが").length} 件）`);
console.log(`  押し上げトップ3: ${report.pushers.slice(0, 3).map((w) => `${w.text}${w.after}`).join(" ")}`);
console.log(`  俺の の上乗せ ${gauge.words.ore["俺の"]} → ${model.words.ore["俺の"]}`);
const code = exportGaugeCode(model, { n: answers.length });
assert.equal(parseGaugeCode(code).words.nani["先っぽが"], model.words.nani["先っぽが"]);
assert.equal(parseGaugeCode(code).words.ore["俺の"], model.words.ore["俺の"]);
console.log(`  書き出しコード ${code.length} 文字、読み戻し OK`);
const legacy = entryFromLegacyId(cards, "w05-d03-d17-n15", { line: "汁が、ぬるっとしてる、立ってる、習字の筆", cards: { nani: "w05", dou: ["d03", "d17"], noun: "n15" } });
console.log(`  旧トレーニングの取り込み: ${sentenceId(legacy)}`);
assert.ok(legacy);

console.log("\nすべての検算が通りました。");
