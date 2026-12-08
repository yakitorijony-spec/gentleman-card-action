/**
 * ノットエレガントゲージ。語ごとの下品度 weight と、語どうしの組み合わせ補正の合計。
 * ゲームの判定・センテンス審査の出題・傾向分析の推定は、すべてこのファイルの式を使う。
 */

export const GAUGE = Object.freeze({
  max: 100,
  dangerFrom: 70,
  /** エクストラで どうなってる が二枚のとき、各どうなってるの寄与に掛ける。 */
  extraFactor: 0.7,
});

export const KINDS = ["nani", "dou", "meishi"];
/** カード以外でゲージに乗る語。ore は魔法カード「俺の」（名詞の前に付く）。 */
export const ORE = "俺の";
export const WORD_KINDS = [...KINDS, "ore"];
export const KIND_LABEL = { nani: "何が", dou: "どうなってる", meishi: "名詞", ore: "魔法" };

export const VULGAR_LABELS = ["上品", "ほのか", "ギリギリ", "アウト", "意味不明"];
export const FUN_LABELS = ["低", "中", "高"];

/** ラベルが目標にするゲージの帯。分析はこの帯に入るように weight を動かす。 */
export const LABEL_BAND = {
  上品: [0, 48],
  ほのか: [52, 83],
  ギリギリ: [87, 99],
  アウト: [104, 160],
};

/** 面白さ 1 段階あたりの戦闘力。 */
export const FUN_POINTS = 12;

export function wordKey(kind, text) {
  return `${kind}:${text}`;
}

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 選んだカードを、ゲージ計算用の語の並びにする。factor はエクストラ時の縮小。ore は「俺の」。 */
export function wordsOfPick(cards, naniIndex, douIndexes, nounIndex, ore = false) {
  const words = [];
  if (naniIndex != null) words.push({ kind: "nani", text: cards.nani[naniIndex].text, factor: 1 });
  const factor = douIndexes.length > 1 ? GAUGE.extraFactor : 1;
  for (const index of douIndexes) words.push({ kind: "dou", text: cards.dou[index].text, factor });
  if (nounIndex != null) words.push({ kind: "meishi", text: cards.meishi[nounIndex].text, factor: 1 });
  if (ore) words.push({ kind: "ore", text: ORE, factor: 1 });
  return words;
}

export function wordsOfTexts(entry) {
  const factor = entry.dou.length > 1 ? GAUGE.extraFactor : 1;
  return [
    { kind: "nani", text: entry.nani, factor: 1 },
    ...entry.dou.map((text) => ({ kind: "dou", text, factor })),
    { kind: "meishi", text: entry.noun, factor: 1 },
    ...(entry.ore ? [{ kind: "ore", text: ORE, factor: 1 }] : []),
  ];
}

export function wordWeight(model, kind, text) {
  return model.words?.[kind]?.[text] ?? 0;
}

function pairFactor(a, b) {
  return a.kind === "dou" && b.kind === "dou" ? 1 : a.factor * b.factor;
}

/** ゲージの生の値（100 を超えうる）。部分的な選択にも使える。 */
export function gaugeOfWords(model, words) {
  if (words.length === 0) return 0;
  // base は三枚そろって満額。選ぶたびに三分の一ずつ伸びる（「俺の」は枚数に数えない）。
  const picked = words.filter((word) => word.kind !== "ore").length;
  let sum = (model.base || 0) * Math.min(1, picked / 3);
  for (const word of words) sum += word.factor * wordWeight(model, word.kind, word.text);
  for (let i = 0; i < words.length; i += 1) {
    for (let j = i + 1; j < words.length; j += 1) {
      const key = pairKey(wordKey(words[i].kind, words[i].text), wordKey(words[j].kind, words[j].text));
      const bonus = model.pairs?.[key];
      if (bonus) sum += pairFactor(words[i], words[j]) * bonus;
    }
  }
  return Math.max(0, Math.round(sum * 10) / 10);
}

export function funOfWords(model, words) {
  let sum = 0;
  for (const word of words) sum += word.factor * (model.fun?.[word.kind]?.[word.text] ?? 0);
  return sum;
}

export function phraseGauge(model, cards, naniIndex, douIndexes, nounIndex, ore = false) {
  return gaugeOfWords(model, wordsOfPick(cards, naniIndex, douIndexes, nounIndex, ore));
}

/** 表示用。0〜70 は数値どおり、70 以上は危険ゾーンで位置がぼやける。 */
export function gaugeView(value, seed = 0) {
  if (value < GAUGE.dangerFrom) return { zone: "clear", width: value, label: String(Math.round(value)) };
  const jitter = ((Math.abs(Math.sin(seed * 12.9898 + 4.1414)) * 43758.5453) % 1) * 12 - 6;
  const center = Math.max(76, Math.min(94, Math.min(value, 100) - 2 + jitter));
  return { zone: "danger", width: center, label: "危険ゾーン" };
}

/** タップ詳細の目安。種別ごとに三等分。 */
export function weightLevel(model, kind, text) {
  const values = Object.values(model.words?.[kind] || {}).sort((a, b) => a - b);
  if (values.length === 0) return "中";
  const value = wordWeight(model, kind, text);
  const low = values[Math.floor(values.length / 3)];
  const high = values[Math.floor((values.length * 2) / 3)];
  if (value < low) return "軽";
  if (value >= high) return "重";
  return "中";
}

export function mergeModel(base, override) {
  if (!override?.words) return base;
  const merged = {
    ...base,
    words: {},
    fun: {},
    source: override.source || "override",
  };
  for (const kind of WORD_KINDS) {
    merged.words[kind] = { ...(base.words?.[kind] || {}), ...(override.words?.[kind] || {}) };
    merged.fun[kind] = { ...(base.fun?.[kind] || {}), ...(override.fun?.[kind] || {}) };
  }
  return merged;
}

/* ───────── センテンス審査：出題 ───────── */

export function sentenceId(entry) {
  return `${entry.nani}|${entry.dou.join("+")}|${entry.ore ? ORE : ""}${entry.noun}`;
}

function wordCounts(answers) {
  const counts = new Map();
  for (const answer of answers) {
    for (const word of wordsOfTexts(answer)) {
      const key = wordKey(word.kind, word.text);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

const WARMUP_CENTERS = [35, 67, 92, 112, 55, 80];

/**
 * 次の一問。語が偏らないように、まだ少ない語を優先する。
 * 最初の 30 問はゲージの帯を順に回して幅広く、その後はモデルが迷う 60〜110 付近を優先する。
 */
export function nextSentence(model, cards, answers, seen, rng = Math.random, tries = 320) {
  const counts = wordCounts(answers);
  const warm = answers.length < 30;
  const center = WARMUP_CENTERS[answers.length % WARMUP_CENTERS.length];
  const roll = (n) => Math.floor(rng() * n);
  let best = null;
  for (let t = 0; t < tries; t += 1) {
    const extra = rng() < 0.18;
    const ore = rng() < 0.15;
    const nani = roll(cards.nani.length);
    const first = roll(cards.dou.length);
    const dou = [first];
    if (extra) {
      let second = roll(cards.dou.length - 1);
      if (second >= first) second += 1;
      dou.push(second);
    }
    const noun = roll(cards.meishi.length);
    const entry = {
      nani: cards.nani[nani].text,
      dou: dou.map((index) => cards.dou[index].text),
      noun: cards.meishi[noun].text,
    };
    if (ore) entry.ore = true;
    const id = sentenceId(entry);
    if (seen.has(id)) continue;
    const words = wordsOfTexts(entry);
    const gauge = gaugeOfWords(model, words);
    const coverage = words.reduce((sum, word) => sum + 1 / Math.sqrt(1 + (counts.get(wordKey(word.kind, word.text)) || 0)), 0) / words.length;
    const focus = warm
      ? Math.exp(-(((gauge - center) / 16) ** 2))
      : Math.exp(-(((gauge - 86) / 16) ** 2)) + (gauge >= 60 && gauge <= 110 ? 0.3 : 0);
    const score = coverage * (warm ? 1.4 : 1) + focus + rng() * 0.25;
    if (!best || score > best.score) best = { score, entry: { ...entry, id, gauge } };
  }
  return best?.entry || null;
}

/* ───────── センテンス審査：傾向分析 ───────── */

function solve(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const div = a[col][col] || 1e-9;
    for (let k = col; k <= n; k += 1) a[col][k] /= div;
    for (let row = 0; row < n; row += 1) {
      if (row === col || a[row][col] === 0) continue;
      const f = a[row][col];
      for (let k = col; k <= n; k += 1) a[row][k] -= f * a[col][k];
    }
  }
  return a.map((row) => row[n]);
}

/** 行ごとの語の重み（factor）から、リッジ最小二乗 (XᵀX + λI)β = Xᵀy を解く。 */
function ridge(rows, targets, size, lambda) {
  const xtx = Array.from({ length: size }, () => new Array(size).fill(0));
  const xty = new Array(size).fill(0);
  rows.forEach((row, i) => {
    for (const [a, va] of row) {
      xty[a] += va * targets[i];
      for (const [b, vb] of row) xtx[a][b] += va * vb;
    }
  });
  for (let i = 0; i < size; i += 1) xtx[i][i] += lambda;
  return solve(xtx, xty);
}

function rowOf(words, index) {
  const row = new Map();
  for (const word of words) {
    const at = index.get(wordKey(word.kind, word.text));
    if (at == null) continue;
    row.set(at, (row.get(at) || 0) + word.factor);
  }
  return [...row.entries()];
}

/** 報告用の帯（すき間なし）。当てはめは LABEL_BAND の少し内側を狙う。 */
const NOMINAL_BAND = { 上品: [-Infinity, 50], ほのか: [50, 85], ギリギリ: [85, 100], アウト: [100.0001, Infinity] };

function inBand(value, label) {
  const band = NOMINAL_BAND[label];
  return band && value >= band[0] && value < band[1] + (label === "ギリギリ" ? 0.0001 : 0);
}

const ORDER = { 上品: 0, ほのか: 1, ギリギリ: 2, アウト: 3 };

/**
 * 回答から weight を推定する。
 * 下品さ：ラベルの帯（上品 <50 / ほのか 50〜85 / ギリギリ 85〜100 / アウト >100）に入るよう、
 *   初期 weight からのずれ δ を区間つきリッジ回帰で求める（帯の中なら誤差 0）。λ で回答の少ない語は初期値に縮む。
 * 面白さ：低/中/高 = 0/1/2 をリッジ最小二乗で語に割り振り、1 段階 = FUN_POINTS 点の戦闘力にする。
 */
export function analyzeAnswers(model, answers, { lambda = 2.5, funLambda = 3 } = {}) {
  const judged = answers.filter((answer) => ORDER[answer.vulgar] != null);
  const keys = new Map();
  const meta = [];
  for (const answer of answers) {
    for (const word of wordsOfTexts(answer)) {
      const key = wordKey(word.kind, word.text);
      if (!keys.has(key)) {
        keys.set(key, meta.length);
        meta.push({ key, kind: word.kind, text: word.text, n: 0, nFun: 0 });
      }
    }
  }
  for (const answer of judged) for (const word of wordsOfTexts(answer)) meta[keys.get(wordKey(word.kind, word.text))].n += 1;
  for (const answer of answers) {
    if (!FUN_LABELS.includes(answer.fun)) continue;
    for (const word of wordsOfTexts(answer)) meta[keys.get(wordKey(word.kind, word.text))].nFun += 1;
  }

  const rows = judged.map((answer) => rowOf(wordsOfTexts(answer), keys));
  const prior = judged.map((answer) => gaugeOfWords(model, wordsOfTexts(answer)));
  let delta = new Array(meta.length).fill(0);
  const predict = (i) => prior[i] + rows[i].reduce((sum, [at, v]) => sum + v * delta[at], 0);
  for (let iter = 0; iter < 16 && judged.length; iter += 1) {
    const targets = judged.map((answer, i) => {
      const band = LABEL_BAND[answer.vulgar];
      const value = predict(i);
      return Math.max(band[0], Math.min(band[1], value)) - prior[i];
    });
    delta = ridge(rows, targets, meta.length, lambda);
  }

  const funAnswers = answers.filter((answer) => FUN_LABELS.includes(answer.fun));
  const funMean = funAnswers.length
    ? funAnswers.reduce((sum, answer) => sum + FUN_LABELS.indexOf(answer.fun), 0) / funAnswers.length
    : 1;
  const funBeta = funAnswers.length
    ? ridge(
        funAnswers.map((answer) => rowOf(wordsOfTexts(answer), keys)),
        funAnswers.map((answer) => FUN_LABELS.indexOf(answer.fun) - funMean),
        meta.length,
        funLambda,
      )
    : new Array(meta.length).fill(0);

  const next = { ...model, words: {}, fun: {}, source: "analysis" };
  for (const kind of WORD_KINDS) {
    next.words[kind] = { ...(model.words?.[kind] || {}) };
    next.fun[kind] = { ...(model.fun?.[kind] || {}) };
  }
  meta.forEach((word, at) => {
    const before = wordWeight(model, word.kind, word.text);
    const after = Math.max(0, Math.round((before + delta[at]) * 10) / 10);
    word.before = before;
    word.after = after;
    word.delta = Math.round((after - before) * 10) / 10;
    next.words[word.kind][word.text] = after;
    word.fun = Math.round(funBeta[at] * FUN_POINTS * 10) / 10;
    if (word.nFun) next.fun[word.kind][word.text] = word.fun;
  });

  const scored = judged.map((answer, i) => {
    const after = gaugeOfWords(next, wordsOfTexts(answer));
    const band = LABEL_BAND[answer.vulgar];
    const miss = after < band[0] ? band[0] - after : after > band[1] ? after - band[1] : 0;
    return { answer, before: prior[i], after, miss };
  });
  const fitBefore = scored.filter((row) => inBand(row.before, row.answer.vulgar)).length;
  const fitAfter = scored.filter((row) => inBand(row.after, row.answer.vulgar)).length;

  const allWords = WORD_KINDS.flatMap((kind) =>
    Object.keys(next.words[kind]).map((text) => {
      const found = meta[keys.get(wordKey(kind, text))];
      return found || { kind, text, n: 0, nFun: 0, before: wordWeight(model, kind, text), after: next.words[kind][text], delta: 0, fun: 0 };
    }),
  );
  const pushers = [...allWords].sort((a, b) => b.after - a.after).slice(0, 10);
  const surprisinglyClean = meta
    .filter((word) => word.n >= 2 && word.delta < -1)
    .sort((a, b) => a.delta - b.delta)
    .slice(0, 8);
  const funny = meta
    .filter((word) => word.nFun >= 2 && word.fun > 0)
    .sort((a, b) => b.fun - a.fun)
    .slice(0, 8);

  const pairStats = new Map();
  for (const answer of judged) {
    const words = wordsOfTexts(answer).map((word) => wordKey(word.kind, word.text));
    for (let i = 0; i < words.length; i += 1) {
      for (let j = i + 1; j < words.length; j += 1) {
        const key = pairKey(words[i], words[j]);
        if (!pairStats.has(key)) pairStats.set(key, []);
        pairStats.get(key).push(ORDER[answer.vulgar]);
      }
    }
  }
  const shaky = [...pairStats.entries()]
    .filter(([, list]) => list.length >= 2 && Math.max(...list) - Math.min(...list) >= 2)
    .map(([key, list]) => {
      const mean = list.reduce((s, v) => s + v, 0) / list.length;
      const spread = Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / list.length);
      return { pair: key.split("|").map((part) => part.split(":")[1]), n: list.length, spread, labels: list.map((v) => Object.keys(ORDER)[v]) };
    })
    .sort((a, b) => b.spread - a.spread || b.n - a.n)
    .slice(0, 8);
  const misfits = scored
    .filter((row) => row.miss > 0)
    .sort((a, b) => b.miss - a.miss)
    .slice(0, 6)
    .map((row) => ({ ...row.answer, gauge: Math.round(row.after) }));

  const counts = Object.fromEntries(VULGAR_LABELS.map((label) => [label, answers.filter((answer) => answer.vulgar === label).length]));
  const funCounts = Object.fromEntries(FUN_LABELS.map((label) => [label, funAnswers.filter((answer) => answer.fun === label).length]));
  return {
    model: next,
    report: {
      total: answers.length,
      judged: judged.length,
      counts,
      funCounts,
      fitBefore,
      fitAfter,
      pushers,
      surprisinglyClean,
      funny,
      shaky,
      misfits,
      duds: answers.filter((answer) => answer.vulgar === "意味不明").slice(-6),
    },
  };
}

/* ───────── 書き出しコード ───────── */

export function exportGaugeCode(model, meta = {}) {
  const body = { v: 1, at: meta.at || new Date().toISOString(), n: meta.n || 0, words: model.words, fun: model.fun };
  return `GCG1 ${JSON.stringify(body)}`;
}

export function parseGaugeCode(code) {
  const text = String(code).trim();
  if (!text.startsWith("GCG1 ")) throw new Error("GCG1 で始まるコードではありません");
  const body = JSON.parse(text.slice(5));
  if (!body.words || !KINDS.every((kind) => typeof body.words[kind] === "object")) throw new Error("words がありません");
  for (const kind of WORD_KINDS) {
    for (const [word, value] of Object.entries(body.words[kind] || {})) {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${word} の weight が数ではありません`);
    }
  }
  return body;
}
