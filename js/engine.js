/** 飾り言葉＋名詞の対局。点数は事前の表。魔法の効果は id ごとの関数。 */

import { normalizeCards, pairId } from "./cards.js";
import { bucketKey } from "./genre.js";

export const RULES = Object.freeze({
  hp: 30,
  rounds: 6,
  kazari: 3,
  meishi: 2,
  magicMax: 2,
  boost: 2,
  flushAt: 8,
});

export const DUD_COMMENT = "意味がつながりません。この呼び名に点数はつきません。";

export function tierOf(score) {
  if (score === 0) return "意味不明";
  if (score < 0) return "完全アウト";
  if (score <= 4) return "健全すぎ";
  if (score <= 7) return "ほのかに際どい";
  return "ギリギリ紳士";
}

export function synergyValue(synergy, i, j) {
  if (i === j) return 0;
  const a = Math.min(i, j);
  const b = Math.max(i, j);
  const key = `${String(a + 1).padStart(2, "0")}-${String(b + 1).padStart(2, "0")}`;
  return synergy.pairs[key] ?? 0;
}

export function buildLine(cards, kazariIndexes, nounIndex) {
  const mods = kazariIndexes.map((index) => cards.kazari[index].text);
  const noun = cards.meishi[nounIndex].text;
  return mods.length > 1 ? `${mods.join("、")}${noun}` : `${mods[0]}${noun}`;
}

export function phraseHasGekiatsu(cards, kazariIndexes, nounIndex) {
  return (
    kazariIndexes.some((index) => cards.kazari[index].gekiatsu) ||
    cards.meishi[nounIndex].gekiatsu
  );
}

export function fillTemplate(template, cards, kazariIndexes, nounIndex) {
  const mods = kazariIndexes.map((index) => cards.kazari[index].text);
  const map = {
    飾り言葉: mods.join("、"),
    飾り言葉1: mods[0] || "",
    飾り言葉2: mods[1] || "",
    名詞: cards.meishi[nounIndex].text,
  };
  return String(template).replace(
    /\{(飾り言葉2|飾り言葉1|飾り言葉|名詞)\}/g,
    (_, key) => map[key] ?? "",
  );
}

export function pickComment(row, tsukkomi, cards, kazariIndexes, nounIndex, rng = Math.random) {
  const lines = row.genre ? tsukkomi?.buckets?.[bucketKey(row.tier, row.genre)] : null;
  if (!Array.isArray(lines) || lines.length === 0) return row.comment;
  const index = Math.min(lines.length - 1, Math.floor(rng() * lines.length));
  return fillTemplate(lines[index], cards, kazariIndexes, nounIndex);
}

/**
 * 三つ名は、各飾り言葉とその名詞の点数から決める。
 * どちらかが完全アウトなら、より重いほう。両方アウトで相性がプラスなら、さらに 1 だけ重い（−12 まで）。
 * 両方プラスなら、高いほうに相性を足す。激アツの加算はペア点数に既に入っているので、ここでは足さない。
 */
export function judgePhrase(cards, scores, synergy, kazariIndexes, nounIndex, tsukkomi = null, rng = Math.random) {
  const pairs = kazariIndexes.map((index) => {
    const row = scores.entries[pairId(index, nounIndex)];
    if (!row) throw new Error(`採点表に ${pairId(index, nounIndex)} がありません`);
    return row;
  });
  const syn = kazariIndexes.length > 1 ? synergyValue(synergy, kazariIndexes[0], kazariIndexes[1]) : 0;
  let score;
  let lead = pairs[0];
  if (pairs.length === 1) {
    score = pairs[0].score;
  } else if (pairs.some((row) => row.score < 0)) {
    score = Math.min(pairs[0].score, pairs[1].score);
    if (pairs[0].score < 0 && pairs[1].score < 0 && syn > 0) score = Math.max(-12, score - 1);
    lead = pairs[0].score <= pairs[1].score ? pairs[0] : pairs[1];
  } else if (pairs.some((row) => row.score === 0)) {
    score = 0;
  } else {
    lead = pairs[0].score >= pairs[1].score ? pairs[0] : pairs[1];
    score = Math.max(2, Math.min(12, Math.max(pairs[0].score, pairs[1].score) + syn));
  }
  const tier = tierOf(score);
  const judged = {
    line: buildLine(cards, kazariIndexes, nounIndex),
    score,
    tier,
    genre: pairs[0].genre,
    gekiatsu: phraseHasGekiatsu(cards, kazariIndexes, nounIndex),
    comment: tier === "意味不明" ? DUD_COMMENT : lead.comment,
  };
  judged.comment = pickComment(judged, tsukkomi, cards, kazariIndexes, nounIndex, rng);
  return judged;
}

export function computeDamage(playA, playB) {
  const damage = [0, 0];
  if (playA.score < 0) damage[0] += -playA.score;
  if (playB.score < 0) damage[1] += -playB.score;
  if (playA.score > playB.score && playA.score > 0) {
    damage[1] += playA.score * (playA.boost ? RULES.boost : 1);
    if (playB.boost && playB.score > 0) damage[1] += playB.score * RULES.boost;
  } else if (playB.score > playA.score && playB.score > 0) {
    damage[0] += playB.score * (playB.boost ? RULES.boost : 1);
    if (playA.boost && playA.score > 0) damage[0] += playA.score * RULES.boost;
  }
  return damage;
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
  return { kazari: [], meishi: [], magic: [] };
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
  drawTo(state, player, "kazari", RULES.kazari);
  drawTo(state, player, "meishi", RULES.meishi);
  if (state.hands[player].magic.length < RULES.magicMax) {
    drawTo(state, player, "magic", state.hands[player].magic.length + 1);
  }
}

export function createGame({ mode = "cpu", names, rng = Math.random, cards, magic }) {
  const decks = {
    kazari: shuffle(cards.kazari.map((_, index) => index), rng),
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
    discards: { kazari: [], meishi: [], magic: [] },
    locked: [null, null],
    pending: null,
    over: false,
    winner: null,
    log: [],
    notice: null,
  };
  for (const player of [0, 1]) {
    drawTo(state, player, "kazari", RULES.kazari);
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
  for (const index of state.hands[foe].kazari) {
    pool.push({ frame: "飾り言葉", text: cards.kazari[index].text, gekiatsu: cards.kazari[index].gekiatsu });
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
      kazari: state.hands[who].kazari.length,
      meishi: state.hands[who].meishi.length,
      magic: state.hands[who].magic.length,
    };
    for (const frame of ["kazari", "meishi", "magic"]) {
      state.decks[frame].push(...state.hands[who][frame]);
      state.hands[who][frame] = [];
      state.decks[frame] = shuffle(state.decks[frame], state.rng);
    }
    drawTo(state, who, "kazari", counts.kazari);
    drawTo(state, who, "meishi", counts.meishi);
    drawTo(state, who, "magic", counts.magic);
  }
  state.notice = null;
}

export function lockIn(state, player, choice) {
  const hand = state.hands[player];
  const kazari = choice.kazari.slice();
  if (new Set(kazari).size !== kazari.length) throw new Error("同じ飾り言葉は一度だけです");
  if (!hand.meishi.includes(choice.noun)) throw new Error("名詞が手札にありません");
  for (const index of kazari) {
    if (!hand.kazari.includes(index)) throw new Error("飾り言葉が手札にありません");
  }
  if (choice.extra) {
    if (kazari.length !== 2) throw new Error("エクストラは飾り言葉が二枚です");
    if (!hand.magic.includes("extra")) throw new Error("エクストラがありません");
  } else if (kazari.length !== 1) {
    throw new Error("飾り言葉を一枚選んでください");
  }
  if (choice.boost && !hand.magic.includes("boost")) throw new Error("ブーストがありません");
  for (const index of kazari) hand.kazari.splice(hand.kazari.indexOf(index), 1);
  hand.meishi.splice(hand.meishi.indexOf(choice.noun), 1);
  if (choice.extra) hand.magic.splice(hand.magic.indexOf("extra"), 1);
  if (choice.boost) hand.magic.splice(hand.magic.indexOf("boost"), 1);
  state.locked[player] = {
    kazari,
    noun: choice.noun,
    extra: !!choice.extra,
    boost: !!choice.boost,
  };
}

export function bothLocked(state) {
  return state.locked[0] && state.locked[1];
}

export function beginResolution(state, cards, scores, synergy, tsukkomi = null) {
  const plays = [0, 1].map((player) => {
    const lock = state.locked[player];
    const judged = judgePhrase(cards, scores, synergy, lock.kazari, lock.noun, tsukkomi, state.rng);
    return { player, ...judged, boost: lock.boost, extra: lock.extra };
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
  if (queue[0] !== player) throw new Error("八切りの順番ではありません");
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
    state.discards.kazari.push(...lock.kazari);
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
  settle(state);
  if (!state.over) {
    for (const player of [0, 1]) refill(state, player);
    state.builder = state.roundsPlayed % 2;
  }
  return state.log.at(-1);
}

export { normalizeCards };
