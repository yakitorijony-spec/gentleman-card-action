import { normalizeCards } from "./cards.js";
import { cpuAct, cpuFlushDecision } from "./cpu.js";
import {
  RULES,
  beginResolution,
  bothLocked,
  buildLine,
  createGame,
  finishRound,
  lockIn,
  playPeek,
  playShuffle,
  respondFlush,
} from "./engine.js";

const app = document.querySelector("#app");
const TIER_CLASS = {
  健全すぎ: "safe",
  ほのかに際どい: "mild",
  ギリギリ紳士: "edge",
  完全アウト: "out",
  意味不明: "dud",
};

let cards = null;
let scores = null;
let synergy = null;
let magic = null;
let magicName = {};
let tsukkomi = { buckets: {} };
let state = null;
let screen = "title";
let pick = blankPick();
let lastConfig = null;
let detail = null;
let deal = null;
let dealSeq = 0;
let flareOn = false;
let known = [null, null];
let inspectTimer = null;

function blankPick() {
  return { nani: null, dou: [], noun: null, boost: false, extra: false };
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

function formatScore(score) {
  return score < 0 ? `−${Math.abs(score)}` : String(score);
}

app.addEventListener("change", (event) => {
  if (event.target.id !== "skip-deal") return;
  try { localStorage.setItem("gca-skip-deal", event.target.checked ? "1" : "0"); } catch { /* 保存できない端末がある */ }
});

app.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (action === "start") start(button.dataset.mode);
  else if (action === "open") {
    screen = "build";
    render();
  }   else if (action === "inspect") queueInspect(button.dataset.key);
  else if (action === "commit") playKey(button.dataset.key);
  else if (action === "close-detail") {
    detail = null;
    render();
  } else if (action === "skip-deal") {
    deal = null;
    render();
  } else if (action === "confirm") confirm();
  else if (action === "dismiss-peek") {
    state.notice = null;
    render();
  } else if (action === "to-reveal") {
    screen = "reveal";
    render();
  } else if (action === "after-reveal") afterReveal();
  else if (action === "flush-pass") {
    screen = "flush";
    render();
  } else if (action === "flush-yes") answerFlush(true);
  else if (action === "flush-no") answerFlush(false);
  else if (action === "again") beginMatch();
  else if (action === "title") {
    state = null;
    screen = "title";
    render();
  } else if (action === "train") openTrain();
  else if (action === "label") chooseLabel(button.dataset.tier);
  else if (action === "train-undo") undoLabel();
  else if (action === "train-export") exportLabels();
});

const TRAIN_STORE = "gca-judge-training-v2";
const TRAIN_LABELS = ["健全すぎ", "ほのかに際どい", "ギリギリ紳士", "完全アウト", "意味が通らない"];
let trainItems = null;
let trainCursor = 0;
let trainAnswers = {};
let trainHistory = [];

function loadTrain() {
  try {
    const raw = localStorage.getItem(TRAIN_STORE);
    if (!raw) return { answers: {}, history: [] };
    const parsed = JSON.parse(raw);
    return { answers: parsed.answers || {}, history: Array.isArray(parsed.history) ? parsed.history : [] };
  } catch {
    return { answers: {}, history: [] };
  }
}

function saveTrain() {
  try {
    localStorage.setItem(TRAIN_STORE, JSON.stringify({ answers: trainAnswers, history: trainHistory }));
  } catch {
    /* プライベート閲覧では保存できないことがある */
  }
}

function firstUnanswered() {
  const index = trainItems.findIndex((item) => !trainAnswers[item.id]);
  return index === -1 ? trainItems.length : index;
}

async function openTrain() {
  try {
  if (!trainItems) {
    const response = await fetch("docs/owner-calibration.json");
    if (!response.ok) throw new Error("校正リストを読めません");
    trainItems = (await response.json()).items;
  }
  const stored = loadTrain();
  trainAnswers = stored.answers;
  trainHistory = stored.history.filter((id) => trainAnswers[id]);
  for (const item of trainItems) {
    if (item.ownerTier && !trainAnswers[item.id]) trainAnswers[item.id] = item.ownerTier;
  }
  saveTrain();
  trainCursor = firstUnanswered();
  screen = "train";
  render();
  } catch (error) {
    app.innerHTML = `<section class="error"><h1>トレーニングを開けません</h1><p>${esc(error.message)}</p></section>`;
  }
}

function nextOpen(from) {
  for (let index = from; index < trainItems.length; index += 1) {
    if (!trainAnswers[trainItems[index].id]) return index;
  }
  return trainItems.length;
}

function chooseLabel(tier) {
  const item = trainItems[trainCursor];
  if (!item || !TRAIN_LABELS.includes(tier)) return;
  trainAnswers[item.id] = tier;
  if (trainHistory[trainHistory.length - 1] !== item.id) trainHistory.push(item.id);
  trainCursor = nextOpen(trainCursor + 1);
  saveTrain();
  render();
}

function undoLabel() {
  const id = trainHistory.pop();
  if (!id) return;
  delete trainAnswers[id];
  const index = trainItems.findIndex((item) => item.id === id);
  trainCursor = index === -1 ? firstUnanswered() : index;
  saveTrain();
  render();
}

function exportCode() {
  const lines = ["GCA1"];
  trainItems.forEach((item, index) => {
    const label = trainAnswers[item.id];
    if (label) lines.push(`${index + 1} ${item.id} ${label}`);
  });
  return lines.join("\n");
}

async function exportLabels() {
  const code = exportCode();
  const box = document.querySelector("#train-code");
  if (box) {
    box.hidden = false;
    box.value = code;
  }
  let copied = false;
  try {
    await navigator.clipboard.writeText(code);
    copied = true;
  } catch {
    copied = false;
  }
  const note = document.querySelector("#train-export-note");
  if (note) note.textContent = copied ? "コピーしました。チャットに貼ってください。" : "下の文字を選んでコピーしてください。";
}

function renderTrain() {
  const total = trainItems.length;
  const done = trainItems.filter((item) => trainAnswers[item.id]).length;
  if (trainCursor >= total) {
    app.innerHTML = `
      <section class="title">
        <p class="kicker">審査員トレーニング</p>
        <h1>${done} / ${total}</h1>
        <p>ここまでの判定は、この端末に残っています。</p>
        <button type="button" class="primary" data-action="train-export">判定を書き出す</button>
        <p id="train-export-note" class="hint"></p>
        <textarea id="train-code" readonly rows="8"></textarea>
        <button type="button" class="texty" data-action="train-undo" ${trainHistory.length ? "" : "disabled"}>一つ戻る</button>
        <button type="button" class="texty" data-action="title">最初に戻る</button>
      </section>`;
    return;
  }
  const item = trainItems[trainCursor];
  app.innerHTML = `
    <section class="train">
      <p class="kicker">審査員トレーニング</p>
      <p class="turn" data-testid="train-progress">${done} / ${total}</p>
      <p class="train-phrase" data-testid="train-phrase">${esc(item.line)}</p>
      <div class="train-buttons">
        ${TRAIN_LABELS.map((label) => `<button type="button" class="train-choice" data-action="label" data-tier="${label}">${label}</button>`).join("")}
      </div>
      <button type="button" class="texty" data-action="train-undo" ${trainHistory.length ? "" : "disabled"}>一つ戻る</button>
      <button type="button" class="texty" data-action="train-export">判定を書き出す</button>
      <p id="train-export-note" class="hint"></p>
      <textarea id="train-code" readonly rows="6" hidden></textarea>
      <button type="button" class="texty" data-action="title">中断する</button>
    </section>`;
}

async function boot() {
  try {
    const [cardRes, scoreRes, synergyRes, magicRes, tsukkomiRes] = await Promise.all([
      fetch("data/cards.json"),
      fetch("data/scores.json"),
      fetch("data/synergy.json"),
      fetch("data/magic.json"),
      fetch("data/tsukkomi.json"),
    ]);
    cards = normalizeCards(await cardRes.json());
    scores = await scoreRes.json();
    synergy = await synergyRes.json();
    magic = await magicRes.json();
    magicName = Object.fromEntries(magic.cards.map((card) => [card.id, card]));
    tsukkomi = tsukkomiRes.ok ? await tsukkomiRes.json() : { buckets: {} };
    if (!tsukkomi.buckets) tsukkomi.buckets = {};
    render();
  } catch (error) {
    app.innerHTML = `<section class="error"><h1>卓を開けません</h1><p>${esc(error.message)}</p></section>`;
  }
}

function render() {
  if (screen === "title") return renderTitle();
  if (screen === "pass" || screen === "flush-pass") return renderPass();
  if (screen === "build") return renderBuild();
  if (screen === "reveal") return renderReveal();
  if (screen === "flush") return renderFlush();
  if (screen === "end") return renderEnd();
  if (screen === "train") return renderTrain();
}

function renderTitle() {
  app.innerHTML = `
    <section class="title">
      <p class="kicker">GENTLEMAN CARD ACTION</p>
      <div class="ornament" aria-hidden="true"><span></span></div>
      <h1>ジェントルマン<br>カードアクション</h1>
      <p class="epigraph">何が、どうなってる、名詞。</p>
      <p class="note">二つをつないで呼び名を作り、開いてから審査します。点数はあらかじめ入っています。</p>
      <div class="mode-list">
        <button type="button" class="mode" data-action="start" data-mode="hotseat">
          <span class="btn-title">二人で一卓</span>
          <span class="btn-sub">交互に隠して決める</span>
        </button>
        <button type="button" class="mode" data-action="start" data-mode="cpu">
          <span class="btn-title">一人で稽古</span>
          <span class="btn-sub">コンピュータ紳士と</span>
        </button>
        <button type="button" class="mode" data-action="train">
          <span class="btn-title">審査員トレーニング</span>
          <span class="btn-sub">呼び名を見て、段階だけ選ぶ</span>
        </button>
      </div>
      <div class="names">
        <label>上の名前<input id="name-a" type="text" maxlength="12" value="あなた"></label>
        <label>下の名前<input id="name-b" type="text" maxlength="12" value="紳士B"></label>
        <p class="hint">一人で稽古するとき、相手はコンピュータ紳士です。</p>
        <label class="skip-deal"><input id="skip-deal" type="checkbox" ${skipDealSetting() ? "checked" : ""}> 配る演出を省く</label>
      </div>
      <details>
        <summary>卓のきまり</summary>
        <ul class="rules">
          <li>体力 ${RULES.hp}。ラウンドは ${RULES.rounds}。</li>
          <li>手札は何が ${RULES.nani}、どうなってる ${RULES.dou}、名詞 ${RULES.meishi}。魔法は最大 ${RULES.magicMax}（最初は1枚）。</li>
          <li>高い点の側がラウンドを取り、その点数が相手のダメージ。同点はダメージなし。</li>
          <li>完全アウトは、自分の体力が減る。意味不明は点数0で、誰の体力も減らない。</li>
          <li>ブーストは勝ちで2倍、負けでその2倍を自分から。</li>
          <li>八切りは判定のあと。切ると、そのラウンドのダメージは全部無かったことになる。</li>
          <li>エクストラを持っていることは、相手からも燃えた裏面で分かります。</li>
        </ul>
      </details>
    </section>`;
}

function readName(id, fallback) {
  return document.querySelector(id)?.value.trim() || fallback;
}

function start(mode) {
  lastConfig = {
    mode,
    names: mode === "cpu"
      ? [readName("#name-a", "あなた"), "コンピュータ紳士"]
      : [readName("#name-a", "紳士A"), readName("#name-b", "紳士B")],
  };
  beginMatch();
}

function beginMatch() {
  state = createGame({ ...lastConfig, cards, magic });
  pick = blankPick();
  detail = null;
  deal = null;
  known = [null, null];
  screen = "build";
  render();
}

function openBuilder() {
  if (state.over) {
    screen = "end";
    render();
    return;
  }
  if (state.mode === "cpu" && state.builder === 1 && !state.locked[1]) {
    cpuAct(state, 1, cards, scores, synergy);
    state.builder = 0;
  }
  pick = blankPick();
  screen = state.mode === "hotseat" ? "pass" : "build";
  render();
}

function renderPass() {
  const name = screen === "flush-pass"
    ? state.names[state.pending.flushQueue[0]]
    : state.names[state.builder];
  const lead = screen === "flush-pass" ? "八切りの判断です" : "手札は伏せてあります";
  app.innerHTML = `
    <section class="pass" data-testid="${screen === "flush-pass" ? "flush-pass" : "pass"}">
      <p class="kicker">${esc(lead)}</p>
      <h1>端末を<br>${esc(name)}へ</h1>
      <p>${screen === "flush-pass" ? "判定はもう出ています。切るかどうかだけ、本人が決めます。" : "次の人が決めるまで、呼び名は隠しです。"}</p>
      <button type="button" class="primary" data-action="${screen === "flush-pass" ? "flush-pass" : "open"}">${esc(name)}として開く</button>
    </section>`;
}

function renderBuild() {
  const player = state.builder;
  prepareDeal(player);
  const mine = handEntries(player);
  const foe = opponentBacks(1 - player);
  const flare = flareOn ? `<div class="flare-burst" data-testid="flare"></div>` : "";
  flareOn = false;
  app.innerHTML = `
    <header class="mast">
      <p class="kicker">第 ${state.roundsPlayed + 1} ラウンド</p>
      <h1>${esc(state.names[player])}の番</h1>
    </header>
    <section class="opp" data-testid="opponent-hand" aria-label="${foe.some((card) => card.extra) ? "相手の手札。エクストラは燃えています" : "相手の手札"}">
      <p class="turn">${esc(state.names[1 - player])}の手札</p>
      <div class="fan opp-fan">${foe.map((card, index) => opponentBack(card, index, foe.length)).join("")}</div>
    </section>
    <section class="scoreboard">${fighter(1 - player)}${fighter(player)}</section>
    <div class="fan own-fan" data-testid="fan">${mine.map((entry, index) => fanCard(entry, index, mine.length)).join("")}</div>
    <footer class="dock">
      <p class="composed ${previewGekiatsu() ? "ignite" : ""} ${pick.extra ? "burning" : ""}" data-testid="preview">${esc(previewText())}</p>
      <button type="button" class="primary" data-action="confirm" ${ready() ? "" : "disabled"}>この呼び名で伺う</button>
    </footer>
    ${detailHtml()}
    ${peekHtml()}
    ${dealHtml()}
    ${flare}`;
}

function handEntries(player) {
  const hand = state.hands[player];
  const entries = [];
  for (const index of hand.nani) entries.push({ frame: "nani", index, key: `nani:${index}` });
  for (const index of hand.dou) entries.push({ frame: "dou", index, key: `dou:${index}` });
  for (const index of hand.meishi) entries.push({ frame: "noun", index, key: `noun:${index}` });
  hand.magic.forEach((id, slot) => entries.push({ frame: "magic", id, slot, key: `magic:${slot}` }));
  return entries;
}

function fanPose(index, count, selected, wide) {
  const gap = wide ? (count >= 8 ? 30 : 34) : 18;
  const span = gap * Math.max(count - 1, 0);
  const x = count <= 1 ? 0 : -span / 2 + (span / (count - 1)) * index;
  const rot = count <= 1 ? 0 : (x / Math.max(span, 1)) * 26;
  const y = (x * x) / 820 - (wide ? 14 : 6) - (selected ? 22 : 0);
  return `transform:translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rot.toFixed(2)}deg);z-index:${selected ? 40 : index + 1}`;
}

function cardSelected(entry) {
  if (entry.frame === "nani") return pick.nani === entry.index;
  if (entry.frame === "dou") return pick.dou.includes(entry.index);
  if (entry.frame === "noun") return pick.noun === entry.index;
  const info = magicName[entry.id];
  return !!info && info.timing === "commit" && !!pick[entry.id];
}

function fanCard(entry, index, count) {
  const selected = cardSelected(entry);
  const pose = fanPose(index, count, selected, true);
  if (entry.frame === "magic") return magicCard(entry, pose, selected);
  const card = entry.frame === "nani" ? cards.nani[entry.index] : entry.frame === "dou" ? cards.dou[entry.index] : cards.meishi[entry.index];
  const kind = entry.frame === "noun" ? "noun" : entry.frame;
  const hot = card.gekiatsu ? "gekiatsu" : "";
  const pip = entry.frame === "nani" ? "何" : entry.frame === "dou" ? "どう" : "名";
  return `<button type="button" class="card fan-card ${hot} ${selected ? "selected" : ""}" style="${pose}" data-action="inspect" data-key="${entry.key}" data-kind="${kind}" data-index="${entry.index}" aria-pressed="${selected}">
    <span class="pip">${pip}</span>
    ${card.gekiatsu ? '<span class="flame">激アツ</span>' : ""}
    <span class="card-text">${esc(card.text)}</span>
  </button>`;
}

function magicCard(entry, pose, selected) {
  const info = magicName[entry.id];
  const name = info?.name || entry.id;
  const burning = entry.id === "extra" ? "card-extra" : "";
  return `<button type="button" class="card fan-card magic-card magic-${esc(entry.id)} ${burning} ${selected ? "selected" : ""}" style="${pose}" data-action="inspect" data-key="${entry.key}" data-kind="magic" data-id="${esc(entry.id)}" aria-pressed="${selected}">
    ${fireBits(entry.id === "extra")}
    <span class="magic-icon">${magicIcon(entry.id)}</span>
    <span class="card-text">${esc(name)}</span>
  </button>`;
}

function fireBits(on) {
  if (!on) return "";
  return `<span class="tongues" aria-hidden="true"></span><span class="sparks" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;
}

function opponentBacks(player) {
  const hand = state.hands[player];
  const plain = hand.nani.length + hand.dou.length + hand.meishi.length + hand.magic.filter((id) => id !== "extra").length;
  const extras = hand.magic.filter((id) => id === "extra").length;
  return [...Array(plain).fill({ extra: false }), ...Array(extras).fill({ extra: true })];
}

function opponentBack(card, index, count) {
  const pose = fanPose(index, count, false);
  const burning = card.extra ? "back-extra" : "";
  return `<div class="back ${burning}" style="${pose}" aria-hidden="true">${fireBits(card.extra)}</div>`;
}

function magicIcon(id) {
  const common = `viewBox="0 0 32 32" aria-hidden="true"`;
  if (id === "peek") {
    return `<svg ${common}><path d="M2 16s5.5-8 14-8 14 8 14 8-5.5 8-14 8S2 16 2 16z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16" cy="16" r="3.2" fill="currentColor"/></svg>`;
  }
  if (id === "shuffle") {
    return `<svg ${common}><path d="M6 10h12l-3-3M18 10l-3 3M26 22H14l3 3M14 22l3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (id === "boost") {
    return `<svg ${common}><path d="M18 3 8 18h7l-2 11 12-17h-8l1-9z" fill="currentColor"/></svg>`;
  }
  if (id === "flush") {
    return `<svg ${common}><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" stroke-width="2"/><path d="M11 16h10M16 8v3M16 21v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  return `<svg ${common}><path d="M16 2c.2 3.2-2.4 4.8-2.2 8.2.2 2.2 1.6 3.2 2.4 3.4 1.6-2.2 3.8-2 4.6-4.8 2.2 2.4 3.2 5 3.2 7.6A8 8 0 0 1 16 30a8 8 0 0 1-8-8.6c0-3.2 1.6-5.4 3.2-8 1.2 2.2 2.2 2.6 2.8 2.6C13.2 12 14 8 16 2z" fill="currentColor"/></svg>`;
}

function skipDealSetting() {
  try { return localStorage.getItem("gca-skip-deal") === "1"; } catch { return false; }
}

function motionsReduced() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function quietDeal() {
  if (new URLSearchParams(location.search).has("e2e")) return true;
  if (motionsReduced()) return true;
  return skipDealSetting();
}

function handSnap(player) {
  const hand = state.hands[player];
  return { nani: [...hand.nani], dou: [...hand.dou], meishi: [...hand.meishi], magic: [...hand.magic] };
}

function addedCards(before, after) {
  const pool = [...(before || [])];
  const added = [];
  for (const card of after) {
    const at = pool.indexOf(card);
    if (at === -1) added.push(card);
    else pool.splice(at, 1);
  }
  return added;
}

function prepareDeal(viewer) {
  const key = JSON.stringify(state.hands);
  if (deal && deal.handKey === key) return;
  const prev = known[viewer];
  if (prev?.key === key) {
    deal = null;
    return;
  }
  const flights = [];
  for (const player of [0, 1]) {
    const before = prev?.[player];
    const after = state.hands[player];
    const face = player === viewer;
    for (const card of addedCards(before?.nani, after.nani)) flights.push({ player, frame: "nani", card, face });
    for (const card of addedCards(before?.dou, after.dou)) flights.push({ player, frame: "dou", card, face });
    for (const card of addedCards(before?.meishi, after.meishi)) flights.push({ player, frame: "noun", card, face });
    for (const card of addedCards(before?.magic, after.magic)) flights.push({ player, frame: "magic", card, face });
  }
  known[viewer] = { 0: handSnap(0), 1: handSnap(1), key };
  if (quietDeal() || flights.length === 0) {
    deal = null;
    return;
  }
  const mine = flights.filter((flight) => flight.face);
  const theirs = flights.filter((flight) => !flight.face);
  const ordered = [];
  for (let i = 0; i < Math.max(mine.length, theirs.length); i += 1) {
    if (mine[i]) ordered.push(mine[i]);
    if (theirs[i]) ordered.push(theirs[i]);
  }
  const id = ++dealSeq;
  deal = { flights: ordered, handKey: key, id };
  window.setTimeout(() => {
    if (!deal || deal.id !== id) return;
    deal = null;
    document.querySelector("[data-testid=deal]")?.remove();
  }, 1080);
}

function dealHtml() {
  if (!deal) return "";
  const counts = { true: 0, false: 0 };
  for (const flight of deal.flights) counts[flight.face] += 1;
  const seen = { true: 0, false: 0 };
  const total = deal.flights.length;
  const bits = deal.flights.map((flight, index) => {
    const side = flight.face ? "true" : "false";
    const at = seen[side];
    seen[side] += 1;
    const count = counts[side];
    const dx = count <= 1 ? 0 : -96 + (192 * at) / (count - 1);
    const dy = flight.face ? 280 : 36;
    const rot = (at - (count - 1) / 2) * 8;
    const delay = total <= 1 ? 0 : (700 * index) / (total - 1);
    return `<div class="deal-card ${dealFaceClass(flight)}" style="--dx:${dx.toFixed(0)}px;--dy:${dy}px;--rot:${rot.toFixed(1)}deg;--delay:${delay.toFixed(0)}ms">${dealFace(flight)}</div>`;
  }).join("");
  return `<div class="deal" data-action="skip-deal" data-testid="deal">
    <div class="deal-deck" aria-hidden="true"><i></i><i></i><i></i></div>
    ${bits}
    <p class="deal-hint">タップで飛ばす</p>
  </div>`;
}

function dealFaceClass(flight) {
  if (!flight.face) return flight.card === "extra" ? "back back-extra" : "back";
  if (flight.frame === "magic") return `mini-face magic-card magic-${flight.card} ${flight.card === "extra" ? "card-extra" : ""}`;
  const list = flight.frame === "nani" ? cards.nani : flight.frame === "dou" ? cards.dou : cards.meishi;
  return `mini-face ${list[flight.card].gekiatsu ? "gekiatsu" : ""}`;
}

function dealFace(flight) {
  if (!flight.face) return fireBits(flight.card === "extra");
  if (flight.frame === "magic") {
    const name = magicName[flight.card]?.name || flight.card;
    return `${fireBits(flight.card === "extra")}<span class="magic-icon">${magicIcon(flight.card)}</span><span class="card-text">${esc(name)}</span>`;
  }
  const list = flight.frame === "nani" ? cards.nani : flight.frame === "dou" ? cards.dou : cards.meishi;
  return `<span class="card-text">${esc(list[flight.card].text)}</span>`;
}

function detailHtml() {
  if (!detail) return "";
  const entry = handEntries(state.builder).find((item) => item.key === detail);
  if (!entry) return "";
  let kind = "";
  let title = "";
  let body = "";
  let canPlay = true;
  let playLabel = "出す";
  if (entry.frame === "nani") {
    const card = cards.nani[entry.index];
    kind = "何が";
    title = card.text;
    body = "呼び名の主語です。先っぽが、根元が、のように、普通にも想像にも読めます。";
    playLabel = pick.nani === entry.index ? "戻す" : "出す";
  } else if (entry.frame === "dou") {
    const card = cards.dou[entry.index];
    kind = "どうなってる";
    title = card.text;
    body = "呼び名の状態です。何が、のあと、名詞の前につながります。";
    playLabel = pick.dou.includes(entry.index) ? "戻す" : "出す";
  } else if (entry.frame === "noun") {
    const card = cards.meishi[entry.index];
    title = card.text;
    if (card.gekiatsu) {
      kind = "激アツ名詞";
      body = `音が際どい名詞です。呼び名の点数が ${cards.gekiatsuBonus} 点上がります。完全アウトのときは上がりません。`;
    } else {
      kind = "名詞";
      body = "呼び名の着地点です。";
    }
    playLabel = pick.noun === entry.index ? "戻す" : "出す";
  } else {
    const info = magicName[entry.id];
    kind = info?.name || entry.id;
    title = "魔法";
    body = info?.text || "";
    if (entry.id === "extra") body += "持っていることは、相手からも燃えた裏面で分かります。";
    if (!info || info.timing === "after") {
      canPlay = false;
      body += "判定のあと、ダメージの前に使います。";
    } else if (info.timing === "commit" && pick[entry.id]) playLabel = "戻す";
  }
  const play = canPlay
    ? `<button type="button" class="primary" data-action="commit" data-key="${entry.key}">${playLabel}</button>`
    : "";
  return `<div class="sheet" data-testid="detail">
    <button type="button" class="backdrop" data-action="close-detail" aria-label="閉じる"></button>
    <div class="sheet-card">
      <p class="kicker">種別</p>
      <h2>${esc(kind)}</h2>
      <p class="detail-title">${esc(title)}</p>
      <p>${esc(body)}</p>
      <p class="hint">出すのはこのボタンです。カードをすばやく二回タップしても出せます。</p>
      ${play}
      <button type="button" class="texty" data-action="close-detail">閉じる</button>
    </div>
  </div>`;
}

function queueInspect(key) {
  const now = performance.now();
  if (inspectTimer && inspectTimer.key === key && now - inspectTimer.at < 340) {
    window.clearTimeout(inspectTimer.timer);
    inspectTimer = null;
    playKey(key);
    return;
  }
  if (inspectTimer) window.clearTimeout(inspectTimer.timer);
  inspectTimer = {
    key,
    at: now,
    timer: window.setTimeout(() => {
      inspectTimer = null;
      detail = key;
      render();
    }, 280),
  };
}

function playKey(key) {
  const entry = handEntries(state.builder).find((item) => item.key === key);
  detail = null;
  if (!entry) {
    render();
    return;
  }
  if (entry.frame === "nani") {
    pick.nani = pick.nani === entry.index ? null : entry.index;
    render();
    return;
  }
  if (entry.frame === "dou") {
    toggleDou(entry.index);
    return;
  }
  if (entry.frame === "noun") {
    pick.noun = pick.noun === entry.index ? null : entry.index;
    render();
    return;
  }
  const info = magicName[entry.id];
  if (!info || info.timing === "after") {
    detail = key;
    render();
    return;
  }
  if (info.timing === "plan") {
    useImmediate(entry.id);
    return;
  }
  const turningOn = !pick[entry.id];
  pick[entry.id] = turningOn;
  if (!pick.extra && pick.dou.length > 1) pick.dou = pick.dou.slice(0, 1);
  if (entry.id === "extra" && turningOn) flareOn = true;
  render();
}

function fighter(player) {
  const hp = state.hp[player];
  const width = Math.max(0, Math.min(100, (hp / RULES.hp) * 100));
  return `<div class="fighter ${state.builder === player ? "active" : ""}">
    <div class="fighter-top"><span class="who">${esc(state.names[player])}</span><span class="hpnum" data-testid="hp-${player}">${hp}</span></div>
    <div class="bar ${hp <= 10 ? "low" : ""}"><div class="fill" style="width:${width}%"></div></div>
  </div>`;
}

function previewText() {
  if (pick.nani == null || pick.noun == null || pick.dou.length === 0) return "何が、どうなってる、名詞を選ぶ";
  if (pick.extra && pick.dou.length < 2) return "どうなってるをもう一枚";
  return buildLine(cards, pick.nani, pick.dou, pick.noun);
}

function previewGekiatsu() {
  if (pick.noun == null) return false;
  return cards.meishi[pick.noun].gekiatsu;
}

function ready() {
  if (pick.nani == null || pick.noun == null) return false;
  return pick.extra ? pick.dou.length === 2 : pick.dou.length === 1;
}

function peekHtml() {
  if (!state?.notice) return "";
  const card = state.notice;
  return `<div class="sheet" data-testid="peek">
    <div class="sheet-card">
      <h2>のぞき見</h2>
      <p>相手の${esc(card.frame)}が、一枚見えました。</p>
      <p class="peek-card ${card.gekiatsu ? "ignite" : ""}">${esc(card.text)}</p>
      <button type="button" class="primary" data-action="dismiss-peek">閉じる</button>
    </div>
  </div>`;
}

function toggleDou(index) {
  const has = pick.dou.includes(index);
  if (pick.extra) {
    pick.dou = has ? pick.dou.filter((item) => item !== index) : pick.dou.concat(index).slice(-2);
  } else {
    pick.dou = has ? [] : [index];
  }
  render();
}

function useImmediate(id) {
  const player = state.builder;
  if (id === "peek") playPeek(state, cards, player, magicName);
  if (id === "shuffle") {
    playShuffle(state, player);
    pick = blankPick();
  }
  render();
}

function confirm() {
  if (!ready()) return;
  lockIn(state, state.builder, {
    nani: pick.nani,
    dou: pick.dou.slice(),
    noun: pick.noun,
    extra: pick.extra,
    boost: pick.boost,
  });
  pick = blankPick();
  if (state.mode === "cpu") {
    if (!state.locked[1]) cpuAct(state, 1, cards, scores, synergy);
    beginResolution(state, cards, scores, synergy, tsukkomi);
    screen = "reveal";
    render();
    return;
  }
  if (!bothLocked(state)) {
    state.builder = 1 - state.builder;
    screen = "pass";
    render();
    return;
  }
  beginResolution(state, cards, scores, synergy, tsukkomi);
  screen = "reveal";
  render();
}

function renderReveal() {
  const pending = state.pending;
  const articles = pending.plays.map((play) => `
    <article>
      <p class="who">${esc(state.names[play.player])}${play.boost ? " ・ブースト" : ""}${play.extra ? " ・エクストラ" : ""}</p>
      <p class="composed ${play.gekiatsu ? "ignite" : ""} ${play.extra ? "burning" : ""}" data-testid="line-${play.player}">${esc(play.line)}</p>
      <p class="stamp ${TIER_CLASS[play.tier]}" data-testid="tier-${play.player}">${esc(play.tier)}</p>
      <p class="score-num ${TIER_CLASS[play.tier]}" data-testid="score-${play.player}">${formatScore(play.score)}</p>
      <p data-testid="comment-${play.player}">${esc(play.comment)}</p>
    </article>`).join("");
  const plan = pending.flushed
    ? "八切りが入り、このラウンドのダメージはありません。"
    : `予定のダメージ　${esc(state.names[0])} −${pending.damage[0]}　／　${esc(state.names[1])} −${pending.damage[1]}`;
  app.innerHTML = `
    <section class="duel" data-testid="reveal">
      <p class="kicker">AI紳士審査員</p>
      ${articles}
      <p class="planned" data-testid="plan">${plan}</p>
      <button type="button" class="primary" data-action="after-reveal">${pending.flushQueue.length ? "八切りを聞く" : "ダメージを確定"}</button>
    </section>`;
}

function afterReveal() {
  const queue = state.pending.flushQueue;
  if (queue.length === 0) {
    finishRound(state);
    openBuilder();
    return;
  }
  const who = queue[0];
  if (state.mode === "cpu" && who === 1) {
    respondFlush(state, 1, cpuFlushDecision(state.pending, 1));
    afterReveal();
    return;
  }
  screen = state.mode === "hotseat" ? "flush-pass" : "flush";
  render();
}

function renderFlush() {
  const player = state.pending.flushQueue[0];
  app.innerHTML = `
    <section class="pass" data-testid="flush">
      <p class="kicker">判定のあと、ダメージの前</p>
      <h1>${esc(state.names[player])}</h1>
      <p>八切りを切ると、このラウンドの勝敗も自爆もブーストの反動も、全部無かったことになります。</p>
      <p class="planned">このままなら、あなたの体力は ${state.pending.damage[player]} 減ります。</p>
      <button type="button" class="primary" data-action="flush-yes">八切りを切る</button>
      <button type="button" class="texty" data-action="flush-no">切らない</button>
    </section>`;
}

function answerFlush(use) {
  const player = state.pending.flushQueue[0];
  respondFlush(state, player, use);
  afterReveal();
}

function renderEnd() {
  const title = state.winner === "draw" ? "引き分けです" : `${esc(state.names[state.winner])}の勝ちです`;
  const rows = state.log.map((entry, index) => {
    if (entry.flushed) return `<li>第${index + 1}ラウンドは八切り。</li>`;
    return `<li>第${index + 1}　${esc(entry.plays[0].line)}（${formatScore(entry.plays[0].score)}）／ ${esc(entry.plays[1].line)}（${formatScore(entry.plays[1].score)}）</li>`;
  }).join("");
  app.innerHTML = `
    <section class="end" data-testid="end">
      <p class="kicker">決着</p>
      <h1>${title}</h1>
      <p>${esc(state.names[0])} ${state.hp[0]}　／　${esc(state.names[1])} ${state.hp[1]}</p>
      <ol class="recap">${rows}</ol>
      <button type="button" class="primary" data-action="again">もう一局</button>
      <button type="button" class="texty" data-action="title">最初に戻る</button>
    </section>`;
}

if (new URLSearchParams(location.search).has("e2e")) {
  window.__gca = {
    cards: () => cards,
    state: () => state,
    setHand(player, hand) {
      state.hands[player] = {
        nani: [...hand.nani],
        dou: [...hand.dou],
        meishi: [...hand.meishi],
        magic: [...hand.magic],
      };
      pick = blankPick();
      screen = "build";
      render();
    },
  };
}

boot();
