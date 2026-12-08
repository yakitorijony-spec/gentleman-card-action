import { combatPower, cpuThinkSeconds, cpuWouldFlush, judgePhrase, lockIn, playPeek, playShuffle, timeBonus, RULES } from "./engine.js";

function cpuBonus(score) {
  return score > 0 ? timeBonus(RULES.turnSeconds - cpuThinkSeconds(score)) : 0;
}

function cpuPower(option) {
  return combatPower({ score: option.score, timeBonus: cpuBonus(option.score) });
}

function bestOf(options) {
  return options.reduce((best, option) => (cpuPower(option) > cpuPower(best) ? option : best));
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
  if (singles.length === 0) return null;
  let choice = bestOf(singles);
  if (triples.length) {
    const triple = bestOf(triples);
    if (cpuPower(triple) >= cpuPower(choice) + 2 * RULES.scale) choice = triple;
  }
  const boost = choice.score >= 10 && state.hands[player].magic.includes("boost");
  const bonus = cpuBonus(choice.score);
  lockIn(state, player, {
    nani: choice.nani,
    dou: choice.dou,
    noun: choice.noun,
    extra: choice.extra,
    boost,
    timeBonus: bonus,
  });
  state.notice = null;
  return choice;
}

export function cpuFlushDecision(pending, player) {
  return cpuWouldFlush(pending, player);
}

export function cpuDiscardSlots(hand, cards) {
  const dropped = { nani: [], dou: [], meishi: [] };
  const hot = hand.dou.findIndex((index) => cards.dou[index].gekiatsu);
  const safe = hand.dou.some((index) => !cards.dou[index].gekiatsu);
  if (hot >= 0 && safe) dropped.dou.push(hot);
  return dropped;
}
