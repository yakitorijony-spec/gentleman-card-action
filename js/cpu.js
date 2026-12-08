import { GAUGE, RULES, combatPower, cpuThinkSeconds, gaugePower, cpuWouldFlush, judgePhrase, lockIn, playPeek, playShuffle, timeBonus } from "./engine.js";

/**
 * コンピュータ紳士の強さ。危険ゾーン（70〜）ではゲージがぼやけて見える前提で、
 * noise はその見誤りの幅、cap は「ここまでなら攻める」と思う見かけのゲージ。強いほどギリギリを狙う。
 */
export const CPU_LEVELS = {
  弱い: { noise: 12, cap: 80 },
  普通: { noise: 7, cap: 90 },
  強い: { noise: 3, cap: 97 },
};

function cpuBonus(power) {
  return power > 0 ? timeBonus(RULES.turnSeconds - cpuThinkSeconds(power)) : 0;
}

function cpuPower(option) {
  return combatPower({ power: option.power, timeBonus: cpuBonus(option.power) });
}

function gaussian(rng) {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 見かけのゲージ。70 までは正確、危険ゾーンでは強さに応じてぶれる。 */
function perceive(option, level, rng) {
  if (option.gauge < GAUGE.dangerFrom) return option.gauge;
  return option.gauge + gaussian(rng) * level.noise;
}

/**
 * 意味不明は避け、見かけのゲージが cap 以下の中で、見かけの戦闘力が一番高い手。
 * 全部越えて見えたら、見かけのゲージが一番低い手。CPU は本当に越えているかは知らない。
 */
function bestOf(options, level, rng) {
  const sane = options.filter((option) => !option.dud);
  const pool = sane.length ? sane : options;
  const looked = pool.map((option) => {
    const seen = perceive(option, level, rng);
    const est = cpuPower({ power: gaugePower(Math.min(seen, GAUGE.max), option.fun) });
    return { option, seen, est };
  });
  const safe = looked.filter((item) => item.seen <= level.cap);
  if (safe.length === 0) return looked.reduce((low, item) => (item.seen < low.seen ? item : low));
  return safe.reduce((best, item) => (item.est > best.est ? item : best));
}

/** 手の候補。「俺の」を持っていれば、付けた版も候補に入れる（ゲージが上がるので cap で自然に選別される）。 */
function enumerate(state, player, tables) {
  const hand = state.hands[player];
  const singles = [];
  const triples = [];
  const ores = hand.magic.includes("ore") ? [false, true] : [false];
  for (const ore of ores) {
    for (const noun of hand.meishi) {
      for (const nani of hand.nani) {
        for (const dou of hand.dou) {
          const judged = judgePhrase(tables, nani, [dou], noun, null, Math.random, ore);
          singles.push({ nani, dou: [dou], noun, extra: false, ...judged, ore });
        }
        if (hand.magic.includes("extra") && hand.dou.length >= 2) {
          for (let a = 0; a < hand.dou.length; a++) {
            for (let b = a + 1; b < hand.dou.length; b++) {
              const dou = [hand.dou[a], hand.dou[b]];
              const judged = judgePhrase(tables, nani, dou, noun, null, Math.random, ore);
              triples.push({ nani, dou, noun, extra: true, ...judged, ore });
            }
          }
        }
      }
    }
  }
  return { singles, triples };
}

export function cpuAct(state, player, tables) {
  const level = CPU_LEVELS[state.cpuLevel] || CPU_LEVELS.普通;
  const rng = state.rng;
  if (state.hands[player].magic.includes("peek")) {
    const pool = state.hands[1 - player];
    const any = pool.nani.length + pool.dou.length + pool.meishi.length + pool.magic.length > 0;
    if (any) playPeek(state, cards(tables), player);
  }
  let { singles, triples } = enumerate(state, player, tables);
  if (singles.length && state.hands[player].magic.includes("shuffle")) {
    const best = bestOf(singles, level, rng);
    if (best.est <= 60) {
      playShuffle(state, player);
      ({ singles, triples } = enumerate(state, player, tables));
    }
  }
  if (singles.length === 0) return null;
  const single = bestOf(singles, level, rng);
  let picked = single;
  if (triples.length) {
    const triple = bestOf(triples, level, rng);
    if (triple.seen <= level.cap && triple.est >= single.est + 20) picked = triple;
  }
  const choice = picked.option;
  const boost = picked.est >= 130 && picked.seen <= level.cap - 4 && state.hands[player].magic.includes("boost");
  const bonus = cpuBonus(choice.power);
  lockIn(state, player, {
    nani: choice.nani,
    dou: choice.dou,
    noun: choice.noun,
    extra: choice.extra,
    ore: choice.ore,
    boost,
    timeBonus: bonus,
  });
  state.notice = null;
  return choice;
}

function cards(tables) {
  return tables.cards;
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
