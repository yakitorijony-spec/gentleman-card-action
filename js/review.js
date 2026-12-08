/**
 * 管理者テスト「センテンス審査」。完成した呼び名を一つずつ出し、下品さと面白さだけ選んでもらう。
 * 回答は localStorage に残り、傾向分析で語の weight を推定して、このブラウザのゲームに反映できる。
 */
import {
  FUN_LABELS,
  KIND_LABEL,
  ORE,
  VULGAR_LABELS,
  analyzeAnswers,
  exportGaugeCode,
  nextSentence,
  sentenceId,
} from "./gauge.js";

const STORE = "gca-sentence-review-v1";
const LEGACY_STORES = ["gca-judge-training-v2", "gca-judge-training-v1", "gca-judge-training"];
const LEGACY_LABEL = {
  健全すぎ: "上品",
  ほのかに際どい: "ほのか",
  ギリギリ紳士: "ギリギリ",
  完全アウト: "アウト",
  意味が通らない: "意味不明",
  意味不明: "意味不明",
};
const VULGAR_TEXT = { 上品: "上品", ほのか: "ほのか", ギリギリ: "ギリギリ", アウト: "アウト", 意味不明: "意味が通らない" };

export const REVIEW_ACTIONS = new Set([
  "review-vulgar",
  "review-fun",
  "review-skip",
  "review-undo",
  "review-analyze",
  "review-apply",
  "review-export",
  "review-reset",
  "review-back",
]);

let data = blankData();
let pending = { vulgar: null, fun: null };
let view = "ask";
let result = null;
let note = "";
let fit = { n: -1, model: null };

function blankData() {
  return { answers: [], skipped: [], current: null, importedLegacy: false };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return blankData();
    const parsed = JSON.parse(raw);
    return {
      answers: Array.isArray(parsed.answers) ? parsed.answers : [],
      skipped: Array.isArray(parsed.skipped) ? parsed.skipped : [],
      current: parsed.current || null,
      importedLegacy: !!parsed.importedLegacy,
    };
  } catch {
    return blankData();
  }
}

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...data, skipped: data.skipped.slice(-600) }));
  } catch {
    /* プライベート閲覧では保存できないことがある */
  }
}

export function lineOf(entry) {
  const noun = `${entry.ore ? ORE : ""}${entry.noun}`;
  if (entry.dou.length > 1) return `${entry.nani}、${entry.dou.join("、")}、${noun}`;
  return `${entry.nani}${entry.dou[0]}${noun}`;
}

/** 旧「審査員トレーニング」の id（w14-d20-n06 / w05-d03-d17-n15）を語に戻す。 */
export function entryFromLegacyId(cards, id, item) {
  let nani;
  let dou;
  let noun;
  if (item?.cards) {
    nani = Number(item.cards.nani.slice(1)) - 1;
    dou = item.cards.dou.map((code) => Number(code.slice(1)) - 1);
    noun = Number(item.cards.noun.slice(1)) - 1;
  } else {
    const match = /^w(\d+)((?:-d\d+)+)-n(\d+)$/.exec(id);
    if (!match) return null;
    nani = Number(match[1]) - 1;
    dou = match[2].split("-d").filter(Boolean).map((code) => Number(code) - 1);
    noun = Number(match[3]) - 1;
  }
  if (!cards.nani[nani] || !cards.meishi[noun] || dou.some((index) => !cards.dou[index])) return null;
  const entry = { nani: cards.nani[nani].text, dou: dou.map((index) => cards.dou[index].text), noun: cards.meishi[noun].text };
  if (item?.line && lineOf(entry) !== item.line) return null;
  return entry;
}

async function importLegacy(cards) {
  const found = {};
  for (const key of LEGACY_STORES) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const answers = JSON.parse(raw).answers || {};
      for (const [id, label] of Object.entries(answers)) if (LEGACY_LABEL[label] && !found[id]) found[id] = label;
    } catch {
      /* 壊れた保存は飛ばす */
    }
  }
  let items = [];
  try {
    const response = await fetch("docs/owner-calibration.json");
    if (response.ok) items = (await response.json()).items || [];
  } catch {
    items = [];
  }
  for (const item of items) if (item.ownerTier && LEGACY_LABEL[item.ownerTier] && !found[item.id]) found[item.id] = item.ownerTier;
  const byId = new Map(items.map((item) => [item.id, item]));
  const have = new Set(data.answers.map((answer) => sentenceId(answer)));
  let added = 0;
  for (const [id, label] of Object.entries(found)) {
    const entry = entryFromLegacyId(cards, id, byId.get(id));
    if (!entry || have.has(sentenceId(entry))) continue;
    data.answers.push({ ...entry, vulgar: LEGACY_LABEL[label], fun: null, src: "legacy", at: 0 });
    have.add(sentenceId(entry));
    added += 1;
  }
  data.importedLegacy = true;
  return added;
}

function questionModel(host) {
  if (data.answers.length < 10) return host.gaugeModel;
  if (fit.model && data.answers.length - fit.n < 5) return fit.model;
  fit = { n: data.answers.length, model: analyzeAnswers(host.baseGauge, data.answers).model };
  return fit.model;
}

function seenIds() {
  return new Set([...data.answers.map((answer) => sentenceId(answer)), ...data.skipped]);
}

function advance(host) {
  pending = { vulgar: null, fun: null };
  data.current = nextSentence(questionModel(host), host.cards, data.answers, seenIds());
  save();
}

export async function openReview(host) {
  data = load();
  pending = { vulgar: null, fun: null };
  view = "ask";
  note = "";
  result = null;
  fit = { n: -1, model: null };
  if (!data.importedLegacy) {
    const added = await importLegacy(host.cards);
    if (added) note = `前の審査員トレーニングから ${added} 件を下品さとして取り込みました。`;
    save();
  }
  if (!data.current) advance(host);
  if (host.isActive()) renderReview(host);
}

function commit(host) {
  const current = data.current;
  if (!current || !pending.vulgar) return;
  if (pending.vulgar !== "意味不明" && !pending.fun) return;
  data.answers.push({
    nani: current.nani,
    dou: current.dou,
    noun: current.noun,
    ...(current.ore ? { ore: true } : {}),
    vulgar: pending.vulgar,
    fun: pending.vulgar === "意味不明" ? null : pending.fun,
    src: "review",
    at: Date.now(),
  });
  note = "";
  advance(host);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function dispatchReview(host, action, dataset) {
  if (action === "review-vulgar" && VULGAR_LABELS.includes(dataset.value)) {
    pending.vulgar = dataset.value;
    commit(host);
  } else if (action === "review-fun" && FUN_LABELS.includes(dataset.value)) {
    pending.fun = dataset.value;
    commit(host);
  } else if (action === "review-skip") {
    if (data.current) data.skipped.push(data.current.id || sentenceId(data.current));
    advance(host);
  } else if (action === "review-undo") {
    const last = [...data.answers].reverse().find((answer) => answer.src === "review");
    if (!last) return;
    data.answers.splice(data.answers.lastIndexOf(last), 1);
    data.current = { nani: last.nani, dou: last.dou, noun: last.noun, ...(last.ore ? { ore: true } : {}), id: sentenceId(last) };
    pending = { vulgar: null, fun: null };
    save();
  } else if (action === "review-analyze") {
    result = analyzeAnswers(host.baseGauge, data.answers);
    view = "result";
    note = "";
  } else if (action === "review-apply") {
    if (!result) return;
    host.applyOverride({ source: "analysis", at: new Date().toISOString(), n: data.answers.length, words: result.model.words, fun: result.model.fun });
    note = "このブラウザのゲームに反映しました。data/gauge.json より優先されます。";
  } else if (action === "review-reset") {
    host.applyOverride(null);
    note = "反映を取り消しました。ゲームは data/gauge.json の weight に戻りました。";
  } else if (action === "review-export") {
    if (!result) return;
    const code = exportGaugeCode(result.model, { n: data.answers.length });
    renderReview(host);
    const box = host.app.querySelector("#review-code");
    if (box) {
      box.hidden = false;
      box.value = code;
    }
    copyText(code).then((ok) => {
      const hint = host.app.querySelector("#review-export-note");
      if (hint) hint.textContent = ok ? "コピーしました。node scripts/import-gauge.mjs で data/gauge.json に入れられます。" : "下の文字を選んでコピーしてください。";
    });
    return;
  } else if (action === "review-back") {
    view = "ask";
    note = "";
  }
  renderReview(host);
}

export function renderReview(host) {
  if (view === "result" && result) return renderResult(host);
  const esc = host.esc;
  const current = data.current;
  const total = data.answers.length;
  const withFun = data.answers.filter((answer) => answer.fun).length;
  const legacy = data.answers.filter((answer) => answer.src === "legacy").length;
  const canUndo = data.answers.some((answer) => answer.src === "review");
  const choices = (action, labels, picked, text = (label) => label) =>
    labels.map((label) => `<button type="button" class="train-choice ${picked === label ? "on" : ""}" data-action="${action}" data-value="${label}">${esc(text(label))}</button>`).join("");
  host.app.innerHTML = `
    <section class="train review" data-testid="review">
      <p class="kicker">センテンス審査</p>
      <p class="turn" data-testid="review-progress">回答 ${total}（面白さ ${withFun}${legacy ? `・取り込み ${legacy}` : ""}）${total < 30 ? "　いまは幅広く出題中" : "　迷いどころを優先して出題中"}</p>
      ${note ? `<p class="hint review-note">${esc(note)}</p>` : ""}
      <p class="hint">${current && current.dou.length > 1 ? "エクストラ（四節）" : "三節"}${current?.ore ? "・魔法 俺の" : ""}</p>
      <p class="train-phrase" data-testid="review-phrase">${current ? esc(lineOf(current)) : "出題できる文がありません"}</p>
      <p class="kicker">下品さ</p>
      <div class="review-grid vulgar">${choices("review-vulgar", VULGAR_LABELS, pending.vulgar, (label) => VULGAR_TEXT[label])}</div>
      <p class="kicker">面白さ</p>
      <div class="review-grid fun">${choices("review-fun", FUN_LABELS, pending.fun)}</div>
      <p class="hint">両方選ぶと次へ進みます。意味が通らないときは面白さは不要です。</p>
      <div class="review-tools">
        <button type="button" class="texty" data-action="review-skip">スキップ</button>
        <button type="button" class="texty" data-action="review-undo" ${canUndo ? "" : "disabled"}>一つ戻る</button>
      </div>
      <button type="button" class="primary" data-action="review-analyze" ${total ? "" : "disabled"}>傾向を分析</button>
      <button type="button" class="texty" data-action="title">中断する（続きはこの端末に残ります）</button>
    </section>`;
}

function wordLabel(word) {
  return `${word.text}<small>${KIND_LABEL[word.kind]}</small>`;
}

function signed(value) {
  if (!value) return "±0";
  return value > 0 ? `+${value}` : `−${Math.abs(value)}`;
}

function renderResult(host) {
  const esc = host.esc;
  const report = result.report;
  const pct = (part) => (report.judged ? Math.round((part / report.judged) * 100) : 0);
  const list = (items, row, empty) => (items.length ? `<ol class="review-list">${items.map(row).join("")}</ol>` : `<p class="hint">${empty}</p>`);
  const applied = host.gaugeModel?.source === "analysis";
  host.app.innerHTML = `
    <section class="train review-result" data-testid="review-result">
      <p class="kicker">センテンス審査　傾向</p>
      <h1>${report.total} 件の回答</h1>
      <p class="hint">${VULGAR_LABELS.map((label) => `${VULGAR_TEXT[label]} ${report.counts[label]}`).join("　")}</p>
      <p class="hint">面白さ　${FUN_LABELS.map((label) => `${label} ${report.funCounts[label]}`).join("　")}</p>
      <p class="review-fit">ラベルの帯に入った割合　<b>${pct(report.fitBefore)}%</b> → <b>${pct(report.fitAfter)}%</b></p>
      <p class="hint">帯：上品 50未満／ほのか 50〜85／ギリギリ 85〜100／アウト 100超。回答の少ない語は初期値に寄せています。</p>
      ${note ? `<p class="hint review-note">${esc(note)}</p>` : ""}

      <h2>ゲージを押し上げている語 トップ10</h2>
      ${list(report.pushers, (word) => `<li><span>${wordLabel({ ...word, text: esc(word.text) })}</span><span class="num">${word.after}${word.delta ? `<em>${signed(word.delta)}</em>` : ""}</span><span class="n">${word.n}件</span></li>`, "まだありません")}

      <h2>意外と上品な語</h2>
      ${list(report.surprisinglyClean, (word) => `<li><span>${wordLabel({ ...word, text: esc(word.text) })}</span><span class="num">${word.after}<em>${signed(word.delta)}</em></span><span class="n">${word.n}件</span></li>`, "二件以上の回答で下がった語はまだありません")}

      <h2>面白さが高い語</h2>
      ${list(report.funny, (word) => `<li><span>${wordLabel({ ...word, text: esc(word.text) })}</span><span class="num">戦闘力 ${signed(word.fun)}</span><span class="n">${word.nFun}件</span></li>`, "面白さの回答が二件以上ある語はまだありません")}

      <h2>判定がブレている組</h2>
      ${list(report.shaky, (item) => `<li><span>${item.pair.map(esc).join(" × ")}</span><span class="n">${item.labels.map(esc).join("・")}</span></li>`, "同じ組で二段階以上離れた判定はまだありません")}

      <h2>モデルと食い違う文</h2>
      ${list(report.misfits, (item) => `<li><span>${esc(lineOf(item))}</span><span class="n">${esc(VULGAR_TEXT[item.vulgar])}／推定 ${item.gauge}</span></li>`, "すべて帯に収まりました")}

      ${report.duds.length ? `<h2>意味が通らない文（最近）</h2>${list(report.duds, (item) => `<li><span>${esc(lineOf(item))}</span></li>`, "")}` : ""}

      <button type="button" class="primary" data-action="review-apply">ゲームに反映</button>
      <button type="button" class="texty" data-action="review-export">書き出し</button>
      <p id="review-export-note" class="hint"></p>
      <textarea id="review-code" readonly rows="6" hidden></textarea>
      <button type="button" class="texty" data-action="review-reset" ${applied ? "" : "disabled"}>反映を取り消す</button>
      <button type="button" class="texty" data-action="review-back">審査に戻る</button>
      <button type="button" class="texty" data-action="title">最初に戻る</button>
    </section>`;
}
