import { cpuWouldFlush, judgePhrase, lockIn, playPeek, playShuffle } from "./engine.js";

function bestOf(options) {
  return options.reduce((best, option) => (option.score > best.score ? option : best));
}

function enumerate(state, player, cards, scores, synergy) {
  const hand = state.hands[player];
  const singles = [];
  const triples = [];
  for (const noun of hand.meishi) {
    for (const kazari of hand.kazari) {
      const judged = judgePhrase(cards, scores, synergy, [kazari], noun);
      singles.push({ kazari: [kazari], noun, extra: false, ...judged });
    }
    if (hand.magic.includes("extra") && hand.kazari.length >= 2) {
      for (let a = 0; a < hand.kazari.length; a++) {
        for (let b = a + 1; b < hand.kazari.length; b++) {
          const kazari = [hand.kazari[a], hand.kazari[b]];
          const judged = judgePhrase(cards, scores, synergy, kazari, noun);
          triples.push({ kazari, noun, extra: true, ...judged });
        }
      }
    }
  }
  return { singles, triples };
}

export function cpuAct(state, player, cards, scores, synergy) {
  if (state.hands[player].magic.includes("peek")) {
    const pool = state.hands[1 - player];
    const any = pool.kazari.length + pool.meishi.length + pool.magic.length > 0;
    if (any) playPeek(state, cards, player);
  }
  let { singles, triples } = enumerate(state, player, cards, scores, synergy);
  if (singles.length && bestOf(singles).score <= 3 && state.hands[player].magic.includes("shuffle")) {
    playShuffle(state, player);
    ({ singles, triples } = enumerate(state, player, cards, scores, synergy));
  }
  if (singles.length === 0) throw new Error("コンピュータが呼び名を作れません");
  let choice = bestOf(singles);
  if (triples.length) {
    const triple = bestOf(triples);
    if (triple.score >= choice.score + 2) choice = triple;
  }
  const boost = choice.score >= 10 && state.hands[player].magic.includes("boost");
  lockIn(state, player, {
    kazari: choice.kazari,
    noun: choice.noun,
    extra: choice.extra,
    boost,
  });
  state.notice = null;
  return choice;
}

export function cpuFlushDecision(pending, player) {
  return cpuWouldFlush(pending, player);
}
