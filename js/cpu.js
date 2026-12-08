import { cpuWouldFlush, judgePhrase, lockIn, playPeek, playShuffle } from "./engine.js";

function bestOf(options) {
  return options.reduce((best, option) => (option.score > best.score ? option : best));
}

function enumerate(state, player, cards, scores, synergy) {
  const hand = state.hands[player];
  const singles = [];
  const triples = [];
  for (const noun of hand.meishi) {
    for (const nani of hand.nani) {
      for (const dou of hand.dou) {
        const judged = judgePhrase(cards, scores, synergy, nani, [dou], noun);
        singles.push({ nani, dou: [dou], noun, extra: false, ...judged });
      }
      if (hand.magic.includes("extra") && hand.dou.length >= 2) {
        for (let a = 0; a < hand.dou.length; a++) {
          for (let b = a + 1; b < hand.dou.length; b++) {
            const dou = [hand.dou[a], hand.dou[b]];
            const judged = judgePhrase(cards, scores, synergy, nani, dou, noun);
            triples.push({ nani, dou, noun, extra: true, ...judged });
          }
        }
      }
    }
  }
  return { singles, triples };
}

export function cpuAct(state, player, cards, scores, synergy) {
  if (state.hands[player].magic.includes("peek")) {
    const pool = state.hands[1 - player];
    const any = pool.nani.length + pool.dou.length + pool.meishi.length + pool.magic.length > 0;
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
    nani: choice.nani,
    dou: choice.dou,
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
