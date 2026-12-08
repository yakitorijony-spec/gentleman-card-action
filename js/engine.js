/** 何が＋どうなってる＋名詞の対局。判定はノットエレガントゲージ（js/gauge.js）で、意味不明だけ採点表で決める。 */

import { douPairId, naniPairId, normalizeCards } from "./cards.js";
import { GAUGE, ORE, funOfWords, gaugeOfWords, wordsOfPick } from "./gauge.js";
import { bucketKey } from "./genre.js";

export const RULES = Object.freeze({
  hp: 480,
  rounds: 6,
  nani: 3,
  dou: 3,
  meishi: 3,
  magicMax: 2,
  boost: 2,
  flushAt: 80,
  /** 戦闘力 = powerBase + ゲージ + 危険ゾーン(70〜100)の上乗せ + 面白さ。 */
  powerBase: 20,
  dangerBonus: 1,
  funCap: 30,
  /** 完全アウトの自爆 = outBase + (ゲージ − 100) × outSlope、最大 outMax。 */
  outBase: 80,
  outSlope: 2,
  outMax: 140,
  turnSeconds: 30,
  discardSeconds: 15,
});

export const DUD_COMMENT = "意味がつながりません。この呼び名に点数はつきません。";

const SPECIAL = {
  "先っぽが湿ってる習字の筆": "先っぽ、で会場が息を呑む。習字の筆と分かって、合格です。",
  "先が二股のレンコン": "二股、で審査員が身を乗り出す。レンコンの穴と分かって、合格です。",
};

function spokenComment(line, tier, noun) {
  if (SPECIAL[line]) return SPECIAL[line];
  if (tier === "意味不明") return DUD_COMMENT;
  if (tier === "完全アウト") return `${noun}では品物の名前が着地しません。ゲージが振り切れて、自爆です。`;
  if (tier === "健全すぎ") return `${line}。最初から穏当なので、点は伸びません。`;
  if (tier === "ほのかに際どい") return `${line}。少し際どくて、品物で着地しました。`;
  return `${line}。際どいところを、品物の名前で合格です。`;
}

export function timeBonus(remainingSeconds) {
  if (remainingSeconds >= 25) return 30;
  if (remainingSeconds >= 15) return 20;
  if (remainingSeconds >= 5) return 10;
  return 0;
}

/** コンピュータの考える時間。強い手ほど早く決まる。 */
export function cpuThinkSeconds(power) {
  if (power >= 130) return 4;
  if (power >= 100) return 8;
  if (power >= 70) return 16;
  return 26;
}

/** ゲージ（0〜100）と面白さから戦闘力。ゲージが高いほど強く、70 からは上乗せが付く。 */
export function gaugePower(gauge, fun = 0) {
  const g = Math.max(0, Math.min(GAUGE.max, gauge));
  const danger = Math.max(0, g - GAUGE.dangerFrom) * RULES.dangerBonus;
  const funBonus = Math.max(-RULES.funCap / 2, Math.min(RULES.funCap, fun));
  return Math.round(RULES.powerBase + g + danger + funBonus);
}

export function outDamage(gauge) {
  return Math.round(Math.min(RULES.outMax, RULES.outBase + Math.max(0, gauge - GAUGE.max) * RULES.outSlope));
}

/** 出す前の表示。危険ゾーン（70〜）と意味不明は？？？。 */
export function concealPower(judged, bonus = 0) {
  if (!judged || judged.dud || judged.gauge >= GAUGE.dangerFrom) return "？？？";
  return String(judged.power + bonus);
}

export function tierOfGauge(gauge) {
  if (gauge > GAUGE.max) return "完全アウト";
  if (gauge >= 85) return "ギリギリ紳士";
  if (gauge >= 50) return "ほのかに際どい";
  return "健全すぎ";
}

export function buildLine(cards, naniIndex, douIndexes, nounIndex, ore = false) {
  const nani = cards.nani[naniIndex].text;
  const states = douIndexes.map((index) => cards.dou[index].text);
  const noun = `${ore ? ORE : ""}${cards.meishi[nounIndex].text}`;
  if (states.length > 1) return `${nani}、${states.join("、")}、${noun}`;
  return `${nani}${states[0]}${noun}`;
}

export function phraseHasGekiatsu(cards, douIndexes, nounIndex) {
  return cards.meishi[nounIndex].gekiatsu || douIndexes.some((index) => cards.dou[index].gekiatsu);
}

/** 採点表の どうなってる×名詞。濡れた・硬くなった は近い語の行を借りる。 */
function douRow(cards, scores, douIndex, nounIndex) {
  const card = cards.dou[douIndex];
  const direct = scores.entries[douPairId(douIndex, nounIndex)];
  if (direct) return direct;
  const aliasText = card.text === "硬くなった" ? "太くて硬い" : "湿ってる";
  const alias = cards.dou.findIndex((item) => item.text === aliasText);
  const source = alias >= 0 ? scores.entries[douPairId(alias, nounIndex)] : null;
  if (!source) throw new Error(`採点表に ${card.text} がありません`);
  return source;
}

export function fillTemplate(template, cards, naniIndex, douIndexes, nounIndex) {
  const states = douIndexes.map((index) => cards.dou[index].text);
  const map = {
    何が: cards.nani[naniIndex].text,
    どうなってる: states.join("、"),
    どうなってる1: states[0] || "",
    どうなってる2: states[1] || "",
    名詞: cards.meishi[nounIndex].text,
  };
  return String(template).replace(
    /\{(どうなってる2|どうなってる1|どうなってる|何が|名詞)\}/g,
    (_, key) => map[key] ?? "",
  );
}

export function pickComment(row, tsukkomi, cards, naniIndex, douIndexes, nounIndex, rng = Math.random) {
  const lines = row.genre ? tsukkomi?.buckets?.[bucketKey(row.tier, row.genre)] : null;
  if (!Array.isArray(lines) || lines.length === 0) return row.comment;
  const index = Math.min(lines.length - 1, Math.floor(rng() * lines.length));
  return fillTemplate(lines[index], cards, naniIndex, douIndexes, nounIndex, rng);
}

function pairRow(table, id) {
  const row = table[id];
  if (!row) throw new Error(`採点表に ${id} がありません`);
  return row;
}

/**
 * 三節（エクストラで四節）の判定。tables = { cards, scores, gauge }。
 * ore = 魔法「俺の」。名詞の前に俺のを付け、ゲージと面白さに gauge.json の ore を足す。
 * ゲージ = 語の weight の合計 + 組み合わせ補正（js/gauge.js）。100 を超えたら完全アウト。
 * 超えていなくて、採点表のペアに意味不明（0 点）があれば意味不明。
 * それ以外はゲージで段階を決め、戦闘力はゲージに連動する。
 */
export function judgePhrase(tables, naniIndex, douIndexes, nounIndex, tsukkomi = null, rng = Math.random, ore = false) {
  const { cards, scores, gauge: model } = tables;
  const parts = [
    pairRow(scores.nani, naniPairId(naniIndex, nounIndex)),
    ...douIndexes.map((index) => douRow(cards, scores, index, nounIndex)),
  ];
  const words = wordsOfPick(cards, naniIndex, douIndexes, nounIndex, ore);
  const gauge = gaugeOfWords(model, words);
  const fun = funOfWords(model, words);
  const out = gauge > GAUGE.max;
  const dud = !out && parts.some((row) => row.score === 0);
  const tier = out ? "完全アウト" : dud ? "意味不明" : tierOfGauge(gauge);
  const power = out ? -outDamage(gauge) : dud ? 0 : gaugePower(gauge, fun);
  const line = buildLine(cards, naniIndex, douIndexes, nounIndex, ore);
  const noun = cards.meishi[nounIndex].text;
  const judged = {
    line,
    gauge,
    fun,
    ore: !!ore,
    out,
    dud,
    power,
    tier,
    genre: parts[0].genre,
    gekiatsu: phraseHasGekiatsu(cards, douIndexes, nounIndex) && power > 0,
    comment: spokenComment(line, tier, noun),
  };
  judged.comment = pickComment(judged, tsukkomi, cards, naniIndex, douIndexes, nounIndex, rng);
  return judged;
}

/** 勝敗の比較値。プラスの手だけタイムボーナスを足す（完全アウト・意味不明には足さない）。 */
export function combatPower(play) {
  return play.power > 0 ? play.power + (play.timeBonus || 0) : play.power;
}

function strike(play) {
  return play.power * (play.boost ? RULES.boost : 1) + (play.timeBonus || 0);
}

export function computeDamage(playA, playB) {
  const damage = [0, 0];
  const powerA = combatPower(playA);
  const powerB = combatPower(playB);
  if (playA.power < 0) damage[0] += -playA.power;
  if (playB.power < 0) damage[1] += -playB.power;
  if (powerA > powerB && playA.power > 0) {
    damage[1] += strike(playA);
    if (playB.boost && playB.power > 0) damage[1] += playB.power * RULES.boost;
  } else if (powerB > powerA && playB.power > 0) {
    damage[0] += strike(playB);
    if (playA.boost && playA.power > 0) damage[0] += playA.power * RULES.boost;
  }
  return damage;
}

export function fillChoice(hand, pick, rng = Math.random) {
  const roll = (list) => list[Math.floor(rng() * list.length)];
  const nani = pick.nani != null && hand.nani.includes(pick.nani) ? pick.nani : roll(hand.nani);
  const dou = [];
  for (const index of pick.dou || []) {
    if (hand.dou.includes(index) && !dou.includes(index)) dou.push(index);
  }
  const want = pick.extra ? 2 : 1;
  const pool = hand.dou.filter((index) => !dou.includes(index));
  while (dou.length < want && pool.length) dou.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  const noun = pick.noun != null && hand.meishi.includes(pick.noun) ? pick.noun : roll(hand.meishi);
  const extra = !!pick.extra && dou.length >= 2;
  return { nani, dou: extra ? dou.slice(0, 2) : dou.slice(0, 1), noun, extra, boost: !!pick.boost, ore: !!pick.ore };
}

function shuffle(list, rng) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function emptyHand() {
  return { nani: [], dou: [], meishi: [], magic: [] };
}

function drawTo(state, player, frame, count) {
  while (state.hands[player][frame].length < count) {
    if (state.decks[frame].length === 0) {
      if (frame === "magic" || state.discards[frame].length === 0) break;
      state.decks[frame] = shuffle(state.discards[frame], state.rng);
      state.discards[frame] = [];
    }
    state.hands[player][frame].push(state.decks[frame].pop());
  }
}

function refill(state, player) {
  drawTo(state, player, "nani", RULES.nani);
  drawTo(state, player, "dou", RULES.dou);
  drawTo(state, player, "meishi", RULES.meishi);
  if (state.hands[player].magic.length < RULES.magicMax) {
    drawTo(state, player, "magic", state.hands[player].magic.length + 1);
  }
}

export function createGame({ mode = "cpu", names, rng = Math.random, cards, magic, cpuLevel = "普通" }) {
  const decks = {
    nani: shuffle(cards.nani.map((_, index) => index), rng),
    dou: shuffle(cards.dou.flatMap((card, index) => (card.gekiatsu ? [index] : [index, index])), rng),
    meishi: shuffle(cards.meishi.map((_, index) => index), rng),
    magic: shuffle(magic.cards.flatMap((card) => Array(card.copies).fill(card.id)), rng),
  };
  const hands = [emptyHand(), emptyHand()];
  const state = {
    mode,
    cpuLevel,
    names: names || (mode === "cpu" ? ["あなた", "コンピュータ紳士"] : ["紳士A", "紳士B"]),
    rng,
    hp: [RULES.hp, RULES.hp],
    roundsPlayed: 0,
    builder: 0,
    hands,
    decks,
    discards: { nani: [], dou: [], meishi: [], magic: [] },
    locked: [null, null],
    pending: null,
    over: false,
    winner: null,
    log: [],
    notice: null,
    discarded: [true, true],
  };
  for (const player of [0, 1]) {
    drawTo(state, player, "nani", RULES.nani);
    drawTo(state, player, "dou", RULES.dou);
    drawTo(state, player, "meishi", RULES.meishi);
    drawTo(state, player, "magic", 1);
  }
  return state;
}

function pullMagic(state, player, id) {
  const index = state.hands[player].magic.indexOf(id);
  if (index < 0) throw new Error(`${id} が手札にありません`);
  state.hands[player].magic.splice(index, 1);
  state.discards.magic.push(id);
}

export function opponentCards(state, cards, player) {
  const foe = 1 - player;
  const pool = [];
  for (const index of state.hands[foe].nani) {
    pool.push({ frame: "何が", text: cards.nani[index].text, gekiatsu: false });
  }
  for (const index of state.hands[foe].dou) {
    pool.push({ frame: "どうなってる", text: cards.dou[index].text, gekiatsu: false });
  }
  for (const index of state.hands[foe].meishi) {
    pool.push({ frame: "名詞", text: cards.meishi[index].text, gekiatsu: cards.meishi[index].gekiatsu });
  }
  for (const id of state.hands[foe].magic) pool.push({ frame: "魔法", text: id, gekiatsu: false });
  return pool;
}

export function playPeek(state, cards, player, labels = {}) {
  pullMagic(state, player, "peek");
  const pool = opponentCards(state, cards, player).map((card) =>
    card.frame === "魔法" ? { ...card, text: labels[card.text]?.name || card.text } : card,
  );
  if (pool.length === 0) throw new Error("相手の手札が空です");
  const card = pool[Math.floor(state.rng() * pool.length)];
  state.notice = card;
  return card;
}

export function playShuffle(state, player) {
  pullMagic(state, player, "shuffle");
  for (const who of [0, 1]) {
    if (state.locked[who]) continue;
    const counts = {
      nani: state.hands[who].nani.length,
      dou: state.hands[who].dou.length,
      meishi: state.hands[who].meishi.length,
      magic: state.hands[who].magic.length,
    };
    for (const frame of ["nani", "dou", "meishi", "magic"]) {
      state.decks[frame].push(...state.hands[who][frame]);
      state.hands[who][frame] = [];
      state.decks[frame] = shuffle(state.decks[frame], state.rng);
    }
    drawTo(state, who, "nani", counts.nani);
    drawTo(state, who, "dou", counts.dou);
    drawTo(state, who, "meishi", counts.meishi);
    drawTo(state, who, "magic", counts.magic);
  }
  state.notice = null;
}

export function lockIn(state, player, choice) {
  const hand = state.hands[player];
  const dou = choice.dou.slice();
  if (new Set(dou).size !== dou.length) throw new Error("同じどうなってるは一度だけです");
  if (!hand.nani.includes(choice.nani)) throw new Error("何がが手札にありません");
  if (!hand.meishi.includes(choice.noun)) throw new Error("名詞が手札にありません");
  for (const index of dou) {
    if (!hand.dou.includes(index)) throw new Error("どうなってるが手札にありません");
  }
  if (choice.extra) {
    if (dou.length !== 2) throw new Error("エクストラはどうなってるが二枚です");
    if (!hand.magic.includes("extra")) throw new Error("エクストラがありません");
  } else if (dou.length !== 1) {
    throw new Error("どうなってるを一枚選んでください");
  }
  if (choice.boost && !hand.magic.includes("boost")) throw new Error("ブーストがありません");
  if (choice.ore && !hand.magic.includes("ore")) throw new Error("俺のがありません");
  hand.nani.splice(hand.nani.indexOf(choice.nani), 1);
  for (const index of dou) hand.dou.splice(hand.dou.indexOf(index), 1);
  hand.meishi.splice(hand.meishi.indexOf(choice.noun), 1);
  if (choice.extra) hand.magic.splice(hand.magic.indexOf("extra"), 1);
  if (choice.boost) hand.magic.splice(hand.magic.indexOf("boost"), 1);
  if (choice.ore) hand.magic.splice(hand.magic.indexOf("ore"), 1);
  state.locked[player] = {
    nani: choice.nani,
    dou,
    noun: choice.noun,
    extra: !!choice.extra,
    boost: !!choice.boost,
    ore: !!choice.ore,
    timeBonus: choice.timeBonus || 0,
  };
}

export function needsDiscard(state, player) {
  return state.roundsPlayed > 0 && !state.discarded[player];
}

export function performDiscard(state, player, dropped) {
  for (const frame of ["nani", "dou", "meishi"]) {
    const slots = [...(dropped[frame] || [])].sort((a, b) => b - a);
    for (const slot of slots) {
      const index = state.hands[player][frame][slot];
      if (index == null) continue;
      state.hands[player][frame].splice(slot, 1);
      state.discards[frame].push(index);
    }
  }
  refill(state, player);
  state.discarded[player] = true;
}

export function bothLocked(state) {
  return state.locked[0] && state.locked[1];
}

export function beginResolution(state, tables, tsukkomi = null) {
  const plays = [0, 1].map((player) => {
    const lock = state.locked[player];
    const judged = judgePhrase(tables, lock.nani, lock.dou, lock.noun, tsukkomi, state.rng, lock.ore);
    return {
      player,
      ...judged,
      boost: lock.boost,
      extra: lock.extra,
      timeBonus: judged.power > 0 ? lock.timeBonus || 0 : 0,
    };
  });
  const damage = computeDamage(plays[0], plays[1]);
  const flushQueue = [0, 1]
    .filter((player) => state.hands[player].magic.includes("flush"))
    .sort((a, b) => damage[b] - damage[a] || a - b);
  state.pending = { plays, damage, flushQueue, flushed: false, flushedBy: null };
  return state.pending;
}

export function cpuWouldFlush(pending, player) {
  const play = pending.plays[player];
  if (play.out) return true;
  if (pending.damage[player] >= RULES.flushAt) return true;
  return false;
}

export function respondFlush(state, player, use) {
  const queue = state.pending.flushQueue;
  if (queue[0] !== player) throw new Error("紳士協定の順番ではありません");
  queue.shift();
  if (!use) return;
  const index = state.hands[player].magic.indexOf("flush");
  state.hands[player].magic.splice(index, 1);
  state.discards.magic.push("flush");
  state.pending.flushed = true;
  state.pending.flushedBy = player;
  state.pending.damage = [0, 0];
  state.pending.flushQueue = [];
}

function settle(state) {
  if (state.hp[0] === 0 && state.hp[1] === 0) state.winner = "draw";
  else if (state.hp[0] === 0) state.winner = 1;
  else if (state.hp[1] === 0) state.winner = 0;
  else if (state.roundsPlayed >= RULES.rounds) {
    if (state.hp[0] === state.hp[1]) state.winner = "draw";
    else state.winner = state.hp[0] > state.hp[1] ? 0 : 1;
  }
  state.over = state.winner !== null;
}

export function finishRound(state) {
  const pending = state.pending;
  if (!pending.flushed) {
    state.hp[0] = Math.max(0, state.hp[0] - pending.damage[0]);
    state.hp[1] = Math.max(0, state.hp[1] - pending.damage[1]);
  }
  for (const player of [0, 1]) {
    const lock = state.locked[player];
    state.discards.nani.push(lock.nani);
    state.discards.dou.push(...lock.dou);
    state.discards.meishi.push(lock.noun);
    if (lock.boost) state.discards.magic.push("boost");
    if (lock.extra) state.discards.magic.push("extra");
    if (lock.ore) state.discards.magic.push("ore");
  }
  state.log.push({
    plays: pending.plays,
    damage: pending.damage.slice(),
    flushed: pending.flushed,
    flushedBy: pending.flushedBy,
    hp: state.hp.slice(),
  });
  state.locked = [null, null];
  state.pending = null;
  state.notice = null;
  state.roundsPlayed += 1;
  state.discarded = [false, false];
  settle(state);
  if (!state.over) {
    for (const player of [0, 1]) refill(state, player);
    state.builder = state.roundsPlayed % 2;
  }
  return state.log.at(-1);
}

export { normalizeCards };

export { GAUGE };
