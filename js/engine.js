/** 何が＋どうなってる＋名詞の対局。ペア点は事前の表で、三節はここで合成する。 */

import { douPairId, naniPairId, normalizeCards } from "./cards.js";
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
  scale: 10,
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
  if (tier === "完全アウト") return `${noun}では品物の名前が着地しません。期待だけ残して、自爆です。`;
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

export function cpuThinkSeconds(rawScore) {
  if (rawScore >= 10) return 4;
  if (rawScore >= 7) return 8;
  if (rawScore >= 4) return 16;
  return 26;
}

/** 完全アウト・意味不明、およびギリギリ紳士の高得点帯は、出す前には？？？ */
export function concealPower(rawScore, bonus = 0) {
  if (rawScore <= 0 || rawScore >= 11) return "？？？";
  return String(rawScore * RULES.scale + bonus);
}

export function provisionalRange(latents) {
  const low = Math.round(latents.reduce((sum, item) => sum + item.min, 0) / latents.length);
  const high = Math.round(latents.reduce((sum, item) => sum + item.max, 0) / latents.length);
  const floor = Math.max(20, Math.min(low, high - 40));
  return { low: floor, high: Math.max(floor + 40, high) };
}

export function tuneLatent(base, mark) {
  let min = base.min;
  let max = base.max;
  if (mark?.stretch === "大") max = Math.max(max, 140);
  if (mark?.stretch === "小") max = Math.min(max, min + 30);
  if (mark?.risk === "高") min = Math.min(min, 20);
  if (mark?.risk === "低") min = Math.max(min, Math.min(max - 20, 60));
  if (max < min + 20) max = min + 20;
  return { min, max };
}

export function tierOf(score) {
  if (score === 0) return "意味不明";
  if (score < 0) return "完全アウト";
  if (score <= 4) return "健全すぎ";
  if (score <= 7) return "ほのかに際どい";
  return "ギリギリ紳士";
}

export function buildLine(cards, naniIndex, douIndexes, nounIndex) {
  const nani = cards.nani[naniIndex].text;
  const states = douIndexes.map((index) => cards.dou[index].text);
  const noun = cards.meishi[nounIndex].text;
  if (states.length > 1) return `${nani}、${states.join("、")}、${noun}`;
  return `${nani}${states[0]}${noun}`;
}

export function phraseHasGekiatsu(cards, douIndexes, nounIndex) {
  return cards.meishi[nounIndex].gekiatsu || douIndexes.some((index) => cards.dou[index].gekiatsu);
}

function resolveDouRow(cards, scores, douIndex, nounIndex) {
  const card = cards.dou[douIndex];
  const direct = scores.entries[douPairId(douIndex, nounIndex)];
  const aliasText = card.text === "硬くなった" ? "太くて硬い" : "湿ってる";
  const alias = cards.dou.findIndex((item) => item.text === aliasText);
  const source = direct || (alias >= 0 ? scores.entries[douPairId(alias, nounIndex)] : null);
  if (!source) throw new Error(`採点表に ${card.text} がありません`);
  if (!card.gekiatsu) return source;
  const next = { ...source };
  if (next.score < 0) next.score = Math.max(-12, next.score - 1);
  else if (next.score > 0 && next.score <= 4) next.score = -8;
  else if (next.score > 4) next.score = Math.min(12, next.score + 1);
  next.tier = tierOf(next.score);
  return next;
}

function positiveSpan(values) {
  const plus = values.filter((score) => score > 0).map((score) => score * RULES.scale);
  if (plus.length === 0) return { min: 40, max: 100 };
  return { min: Math.min(...plus), max: Math.max(...plus) };
}

export function buildLatent(cards, scores, marks = {}) {
  const nouns = cards.meishi.length;
  const pack = (kind, valuesFor) => cards[kind].map((card, index) => {
    const span = positiveSpan(valuesFor(index));
    if (card.gekiatsu && kind === "dou") {
      span.max = Math.min(160, span.max + 40);
      span.min = Math.min(span.min, 30);
    }
    const tuned = tuneLatent(span, marks[`${kind}:${card.text}`]);
    return { text: card.text, ...tuned };
  });
  return {
    nani: pack("nani", (index) => Array.from({ length: nouns }, (_, noun) => scores.nani[naniPairId(index, noun)]?.score ?? 0)),
    dou: pack("dou", (index) => Array.from({ length: nouns }, (_, noun) => resolveDouRow(cards, scores, index, noun).score)),
    meishi: pack("meishi", (index) => cards.dou.map((_, dou) => resolveDouRow(cards, scores, dou, index).score)),
  };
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

function addedSynergy(synergy, naniIndex, douIndexes) {
  let syn = 0;
  for (const dou of douIndexes) {
    const key = `w${String(naniIndex + 1).padStart(2, "0")}-d${String(dou + 1).padStart(2, "0")}`;
    syn += synergy.naniDou[key] ?? 0;
  }
  if (douIndexes.length === 2) {
    const a = Math.min(douIndexes[0], douIndexes[1]);
    const b = Math.max(douIndexes[0], douIndexes[1]);
    const key = `${String(a + 1).padStart(2, "0")}-${String(b + 1).padStart(2, "0")}`;
    syn += synergy.douDou[key] ?? 0;
  }
  return Math.max(-2, Math.min(2, syn));
}

/**
 * 三節は、何が×名詞と、どうなってる×名詞の点数から決める。
 * どれかが完全アウトなら、より重いほう。アウトが二つ以上で相性がプラスなら、さらに 1 だけ重い（−12 まで）。
 * どれかが意味不明なら 0。ただしアウトがあるときはアウトが勝つ。
 * 全部プラスなら、高いほうに相性を足す。相性は −2 から +2。激アツはペア点数に既に入っている。
 */
export function judgePhrase(cards, scores, synergy, naniIndex, douIndexes, nounIndex, tsukkomi = null, rng = Math.random) {
  const parts = [
    pairRow(scores.nani, naniPairId(naniIndex, nounIndex)),
    ...douIndexes.map((index) => resolveDouRow(cards, scores, index, nounIndex)),
  ];
  const syn = addedSynergy(synergy, naniIndex, douIndexes);
  let score;
  if (parts.some((row) => row.score < 0)) {
    score = Math.min(...parts.map((row) => row.score));
    const negatives = parts.filter((row) => row.score < 0).length;
    if (negatives >= 2 && syn > 0) score = Math.max(-12, score - 1);
  } else if (parts.some((row) => row.score === 0)) {
    score = 0;
  } else {
    const best = Math.max(...parts.map((row) => row.score));
    score = Math.max(2, Math.min(12, best + syn));
  }
  const tier = tierOf(score);
  const line = buildLine(cards, naniIndex, douIndexes, nounIndex);
  const noun = cards.meishi[nounIndex].text;
  const judged = {
    line,
    score,
    tier,
    genre: parts[0].genre,
    gekiatsu: phraseHasGekiatsu(cards, douIndexes, nounIndex) && score > 0,
    comment: spokenComment(line, tier, noun),
  };
  judged.comment = pickComment(judged, tsukkomi, cards, naniIndex, douIndexes, nounIndex, rng);
  return judged;
}

/** 勝敗の比較値。プラスの手だけタイムボーナスを足す（完全アウト・意味不明には足さない）。 */
export function combatPower(play) {
  const base = play.score * RULES.scale;
  return play.score > 0 ? base + (play.timeBonus || 0) : base;
}

function strike(play) {
  const base = play.score * RULES.scale;
  return base * (play.boost ? RULES.boost : 1) + (play.timeBonus || 0);
}

export function computeDamage(playA, playB) {
  const damage = [0, 0];
  const powerA = combatPower(playA);
  const powerB = combatPower(playB);
  if (playA.score < 0) damage[0] += -playA.score * RULES.scale;
  if (playB.score < 0) damage[1] += -playB.score * RULES.scale;
  if (powerA > powerB && playA.score > 0) {
    damage[1] += strike(playA);
    if (playB.boost && playB.score > 0) damage[1] += playB.score * RULES.scale * RULES.boost;
  } else if (powerB > powerA && playB.score > 0) {
    damage[0] += strike(playB);
    if (playA.boost && playA.score > 0) damage[0] += playA.score * RULES.scale * RULES.boost;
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
  return { nani, dou: extra ? dou.slice(0, 2) : dou.slice(0, 1), noun, extra, boost: !!pick.boost };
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

export function createGame({ mode = "cpu", names, rng = Math.random, cards, magic }) {
  const decks = {
    nani: shuffle(cards.nani.map((_, index) => index), rng),
    dou: shuffle(cards.dou.flatMap((card, index) => (card.gekiatsu ? [index] : [index, index])), rng),
    meishi: shuffle(cards.meishi.map((_, index) => index), rng),
    magic: shuffle(magic.cards.flatMap((card) => Array(card.copies).fill(card.id)), rng),
  };
  const hands = [emptyHand(), emptyHand()];
  const state = {
    mode,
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
  hand.nani.splice(hand.nani.indexOf(choice.nani), 1);
  for (const index of dou) hand.dou.splice(hand.dou.indexOf(index), 1);
  hand.meishi.splice(hand.meishi.indexOf(choice.noun), 1);
  if (choice.extra) hand.magic.splice(hand.magic.indexOf("extra"), 1);
  if (choice.boost) hand.magic.splice(hand.magic.indexOf("boost"), 1);
  state.locked[player] = {
    nani: choice.nani,
    dou,
    noun: choice.noun,
    extra: !!choice.extra,
    boost: !!choice.boost,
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

export function beginResolution(state, cards, scores, synergy, tsukkomi = null) {
  const plays = [0, 1].map((player) => {
    const lock = state.locked[player];
    const judged = judgePhrase(cards, scores, synergy, lock.nani, lock.dou, lock.noun, tsukkomi, state.rng);
    return {
      player,
      ...judged,
      boost: lock.boost,
      extra: lock.extra,
      timeBonus: judged.score > 0 ? lock.timeBonus || 0 : 0,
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
  if (play.score < 0) return true;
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
