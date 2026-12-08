import { normalizeCards } from "./cards.js";
import { CPU_LEVELS, cpuAct, cpuDiscardSlots, cpuFlushDecision } from "./cpu.js";
import {
  GAUGE,
  RULES,
  beginResolution,
  bothLocked,
  combatPower,
  buildLine,
  concealPower,
  createGame,
  fillChoice,
  finishRound,
  gaugePower,
  judgePhrase,
  lockIn,
  needsDiscard,
  performDiscard,
  playPeek,
  playShuffle,
  respondFlush,
  timeBonus,
} from "./engine.js";
import { gaugeOfWords, gaugeView, mergeModel, weightLevel, wordsOfPick } from "./gauge.js";
import { REVIEW_ACTIONS, dispatchReview, openReview, renderReview } from "./review.js";
import { playSfx } from "./sfx.js";

const browser = typeof document !== "undefined";
const app = browser ? document.querySelector("#app") : null;
const OVERRIDE_STORE = "gca-gauge-override-v1";
const TIER_CLASS = {
  健全すぎ: "safe",
  ほのかに際どい: "mild",
  ギリギリ紳士: "edge",
  完全アウト: "out",
  意味不明: "dud",
};

let cards = null;
let scores = null;
let baseGauge = null;
let gaugeModel = null;
let tables = null;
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
let oreOn = false;
let known = [null, null];
let inspectTimer = null;
let powerPhase = "";
let lastGaugeWidth = 0;
let turnStart = 0;
let turnKey = "";
let turnTick = 0;
let discardPick = blankDrop();
let cpuLevel = "普通";

function blankPick() {
  return { nani: null, dou: [], noun: null, boost: false, extra: false, ore: false };
}

function blankDrop() {
  return { nani: [], dou: [], meishi: [] };
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

function formatScore(score) {
  return score < 0 ? `−${Math.abs(score)}` : String(score);
}

function combatText(play) {
  return formatScore(combatPower(play));
}

if (browser) app.addEventListener("change", (event) => {
  if (event.target.name === "cpu-level") {
    cpuLevel = CPU_LEVELS[event.target.value] ? event.target.value : "普通";
    try { localStorage.setItem("gca-cpu-level", cpuLevel); } catch { /* 保存できない端末がある */ }
    return;
  }
  if (event.target.id !== "skip-deal") return;
  try { localStorage.setItem("gca-skip-deal", event.target.checked ? "1" : "0"); } catch { /* 保存できない端末がある */ }
});

if (browser) app.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (action === "start") start(button.dataset.mode);
  else if (action === "open") {
    screen = needsDiscard(state, state.builder) ? "discard" : "build";
    if (screen === "discard") discardPick = blankDrop();
    render();
  } else if (action === "inspect") queueInspect(button.dataset.key);
  else if (action === "commit") playKey(button.dataset.key);
  else if (action === "close-detail") {
    detail = null;
    render();
  } else if (action === "skip-deal") {
    deal = null;
    render();
  } else if (action === "confirm") confirm();
  else if (action === "discard-mark") toggleDiscard(button.dataset.frame, Number(button.dataset.slot));
  else if (action === "discard-go") finishDiscard();
  else if (action === "review") {
    screen = "review";
    openReview(reviewHost);
  } else if (REVIEW_ACTIONS.has(action)) reviewHost.dispatch(action, button.dataset);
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
  }
});

/** センテンス審査（js/review.js）が使う、ゲームの状態への窓口。 */
const reviewHost = {
  get app() { return app; },
  get cards() { return cards; },
  get baseGauge() { return baseGauge; },
  get gaugeModel() { return gaugeModel; },
  esc,
  isActive: () => screen === "review",
  dispatch: (action, dataset) => dispatchReview(reviewHost, action, dataset),
  applyOverride(override) {
    try {
      if (override) localStorage.setItem(OVERRIDE_STORE, JSON.stringify(override));
      else localStorage.removeItem(OVERRIDE_STORE);
    } catch {
      /* 保存できない端末がある */
    }
    setGaugeModel(override);
  },
  toTitle() {
    screen = "title";
    render();
  },
};

function loadOverride() {
  try {
    const raw = localStorage.getItem(OVERRIDE_STORE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setGaugeModel(override) {
  gaugeModel = mergeModel(baseGauge, override);
  tables = { cards, scores, gauge: gaugeModel };
}

async function boot() {
  try {
    const [cardRes, scoreRes, gaugeRes, magicRes, tsukkomiRes] = await Promise.all([
      fetch("data/cards.json"),
      fetch("data/scores.json"),
      fetch("data/gauge.json"),
      fetch("data/magic.json"),
      fetch("data/tsukkomi.json"),
    ]);
    cards = normalizeCards(await cardRes.json());
    scores = await scoreRes.json();
    if (!gaugeRes.ok) throw new Error("ゲージの表を読めません");
    baseGauge = await gaugeRes.json();
    setGaugeModel(loadOverride());
    try { cpuLevel = CPU_LEVELS[localStorage.getItem("gca-cpu-level")] ? localStorage.getItem("gca-cpu-level") : "普通"; } catch { cpuLevel = "普通"; }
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
  if (screen === "discard") return renderDiscard();
  if (screen === "build") return renderBuild();
  if (screen === "reveal") return renderReveal();
  if (screen === "flush") return renderFlush();
  if (screen === "end") return renderEnd();
  if (screen === "review") return renderReview(reviewHost);
}

function renderTitle() {
  app.innerHTML = `
    <section class="title">
      <p class="kicker">GENTLEMAN CARD ACTION</p>
      <div class="ornament" aria-hidden="true"><span></span></div>
      <h1>ジェントルマン<br>カードアクション</h1>
      <p class="epigraph">何が、どうなってる、名詞。</p>
      <p class="note">三つをつないで呼び名を作り、開いてから審査します。際どいほど強く、ノットエレガントゲージが振り切れたら自爆です。</p>
      <div class="mode-list">
        <button type="button" class="mode" data-action="start" data-mode="hotseat">
          <span class="btn-title">二人で一卓</span>
          <span class="btn-sub">交互に隠して決める</span>
        </button>
        <button type="button" class="mode" data-action="start" data-mode="cpu">
          <span class="btn-title">一人で稽古</span>
          <span class="btn-sub">コンピュータ紳士と</span>
        </button>
        <button type="button" class="mode admin" data-action="review">
          <span class="btn-title">センテンス審査</span>
          <span class="btn-sub">管理者用。下品さと面白さを選んで、ゲージを育てる${gaugeModel?.source && gaugeModel.source !== "base" ? "（調整を反映中）" : ""}</span>
        </button>
      </div>
      <div class="names">
        <label>上の名前<input id="name-a" type="text" maxlength="12" value="あなた"></label>
        <label>下の名前<input id="name-b" type="text" maxlength="12" value="紳士B"></label>
        <p class="hint">一人で稽古するとき、相手はコンピュータ紳士です。</p>
        <fieldset class="cpu-level">
          <legend>コンピュータ紳士の強さ</legend>
          <div class="radios">${Object.keys(CPU_LEVELS).map((level) => `<label><input type="radio" name="cpu-level" value="${level}" ${level === cpuLevel ? "checked" : ""}> ${level}</label>`).join("")}</div>
        </fieldset>
        <label class="skip-deal"><input id="skip-deal" type="checkbox" ${skipDealSetting() ? "checked" : ""}> 配る演出を省く</label>
      </div>
      <details>
        <summary>卓のきまり</summary>
        <ul class="rules">
          <li>体力 ${RULES.hp}。ラウンドは ${RULES.rounds}。持ち時間は ${RULES.turnSeconds} 秒。</li>
          <li>語にはそれぞれ下品度があり、選ぶたびにノットエレガントゲージが伸びる。意味が重なる組み合わせは上乗せ。</li>
          <li>ゲージが高いほど戦闘力が上がる（70 からはさらに上乗せ）。70 から先は危険ゾーンで、正確な位置は見えない。</li>
          <li>ゲージが 100 を超えていたら完全アウト。開けるまで誰にも分からない。相手のゲージも対決まで見えない。</li>
          <li>手札は何が ${RULES.nani}、どうなってる ${RULES.dou}、名詞 ${RULES.meishi}。出したあとは捨てて引き直せる。魔法は最大 ${RULES.magicMax}。</li>
          <li>高い点の側がラウンドを取り、その点数が相手のダメージ。同点はダメージなし。</li>
          <li>完全アウトは、自分の体力が減る。相手がプラスなら、さらに相手の攻撃も受ける。意味不明は戦闘力0で、誰の体力も減らない。</li>
          <li>ブーストは勝ちで2倍、負けでその2倍を自分から。</li>
          <li>紳士協定は判定のあと。結ぶと、そのラウンドのダメージは全部無かったことになる。</li>
          <li>エクストラを持っていることは、相手からも燃えた裏面で分かります。</li>
          <li>俺のは名詞の前に「俺の」を付ける。ゲージが上乗せされ戦闘力も少し上がるが、完全アウトに近づく。</li>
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
      ? [readName("#name-a", "あなた"), `コンピュータ紳士（${cpuLevel}）`]
      : [readName("#name-a", "紳士A"), readName("#name-b", "紳士B")],
    cpuLevel,
  };
  beginMatch();
}

function beginMatch() {
  state = createGame({ ...lastConfig, cards, magic });
  lastGaugeWidth = 0;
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
    cpuAct(state, 1, tables);
    state.builder = 0;
  }
  pick = blankPick();
  if (state.mode === "cpu" && needsDiscard(state, 1)) {
    performDiscard(state, 1, cpuDiscardSlots(state.hands[1], cards));
  }
  if (state.mode === "hotseat") screen = "pass";
  else screen = needsDiscard(state, 0) ? "discard" : "build";
  if (screen === "discard") discardPick = blankDrop();
  render();
}

function renderPass() {
  const name = screen === "flush-pass"
    ? state.names[state.pending.flushQueue[0]]
    : state.names[state.builder];
  const lead = screen === "flush-pass" ? "紳士協定の判断です" : "手札は伏せてあります";
  app.innerHTML = `
    <section class="pass" data-testid="${screen === "flush-pass" ? "flush-pass" : "pass"}">
      <p class="kicker">${esc(lead)}</p>
      <h1>端末を<br>${esc(name)}へ</h1>
      <p>${screen === "flush-pass" ? "判定はもう出ています。結ぶかどうかだけ、本人が決めます。" : "次の人が決めるまで、呼び名は隠しです。"}</p>
      <button type="button" class="primary" data-action="${screen === "flush-pass" ? "flush-pass" : "open"}">${esc(name)}として開く</button>
    </section>`;
}

function renderBuild() {
  const player = state.builder;
  prepareDeal(player);
  startTurnClock();
  const hand = state.hands[player];
  const foe = opponentBacks(1 - player);
  const flare = flareOn ? `<div class="flare-burst" data-testid="flare"></div>` : "";
  flareOn = false;
  const oreBurst = oreOn ? `<div class="ore-burst" data-testid="ore-burst" aria-hidden="true"><span>俺の</span></div>` : "";
  oreOn = false;
  const power = powerBanner();
  const meter = gaugeHtml();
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
    ${timerHtml()}
    ${meter}
    ${power.html}
    <div class="hand-rows" data-testid="fan">
      ${rowHtml("何が", "nani", hand.nani)}
      ${rowHtml("どうなってる", "dou", hand.dou)}
      ${rowHtml("名詞", "noun", hand.meishi)}
    </div>
    ${magicHtml(hand)}
    <footer class="dock">
      <p class="composed ${previewGekiatsu() ? "ignite" : ""} ${pick.extra ? "burning" : ""} ${pick.ore ? "ore" : ""}" data-testid="preview">${esc(previewText())}</p>
      <button type="button" class="primary" data-action="confirm" ${ready() ? "" : "disabled"}>この呼び名で伺う</button>
    </footer>
    ${detailHtml()}
    ${peekHtml()}
    ${dealHtml()}
    ${flare}
    ${oreBurst}`;
  notePower(power.phase);
}

function rowHtml(label, frame, list) {
  const cardsHtml = list.map((index, slot) => rowCard(frame, index, slot)).join("");
  return `<section class="hand-row"><h2>${label}</h2><div class="cards">${cardsHtml}</div></section>`;
}

function rowCard(frame, index, slot) {
  const entry = { frame: frame === "noun" ? "noun" : frame, index, slot, key: `${frame}:${slot}` };
  const selected = cardSelected(entry);
  if (frame === "magic") return "";
  const card = frame === "nani" ? cards.nani[index] : frame === "dou" ? cards.dou[index] : cards.meishi[index];
  const hot = card.gekiatsu ? (frame === "dou" ? "dou-hot" : "gekiatsu") : "";
  const pip = frame === "nani" ? "何" : frame === "dou" ? "どう" : "名";
  return `<button type="button" class="card row-card ${hot} ${selected ? "selected" : ""}" data-action="inspect" data-key="${entry.key}" data-kind="${frame === "noun" ? "noun" : frame}" data-index="${index}" data-slot="${slot}" aria-pressed="${selected}">
    <span class="pip">${pip}</span>
    ${card.gekiatsu ? '<span class="flame">激アツ</span>' : ""}
    <span class="card-text">${esc(card.text)}</span>
  </button>`;
}

function magicHtml(hand) {
  if (!hand.magic.length) return "";
  return `<div class="magic-row">${hand.magic.map((id, slot) => magicCard({ frame: "magic", id, slot, key: `magic:${slot}` }, "", cardSelected({ frame: "magic", id }))).join("")}</div>`;
}

function selectedKinds() {
  const kinds = [];
  if (pick.nani != null) kinds.push("nani");
  if (pick.dou.length) kinds.push("dou");
  if (pick.noun != null) kinds.push("noun");
  return kinds;
}

function currentJudged() {
  if (pick.nani == null || pick.noun == null || pick.dou.length === 0) return null;
  return judgePhrase(tables, pick.nani, pick.dou, pick.noun, null, Math.random, pick.ore);
}

function pickedWords() {
  return wordsOfPick(cards, pick.nani, pick.dou, pick.noun, pick.ore);
}

function pickSeed() {
  return (pick.nani ?? 0) * 7 + pick.dou.reduce((sum, index) => sum * 31 + index + 1, 0) * 13 + (pick.noun ?? 0) * 101 + (pick.ore ? 7 : 1);
}

/** ノットエレガントゲージ。0〜70 は数値どおり、70 から先は揺れて位置が分からない。 */
function gaugeHtml() {
  const words = pickedWords();
  if (words.length === 0) {
    lastGaugeWidth = 0;
    return `<section class="gauge" data-testid="gauge" data-zone="idle"><div class="gauge-head"><span>ノットエレガントゲージ</span><span class="gauge-num">0</span></div><div class="gauge-track"><div class="gauge-fill" style="--w:0%"></div><div class="gauge-fog"></div></div></section>`;
  }
  if (ready()) {
    // 最後の一枚で確定したら、戦闘力と同じく？？？。実際の値は結果の場面で見せる。
    return `<section class="gauge" data-testid="gauge" data-zone="secret">
    <div class="gauge-head"><span>ノットエレガントゲージ</span><span class="gauge-num">？？？</span></div>
    <div class="gauge-track"><div class="gauge-fill" style="--w:100%"></div><div class="gauge-fog"></div></div>
  </section>`;
  }
  const view = gaugeView(gaugeOfWords(gaugeModel, words), pickSeed());
  const grow = view.width !== lastGaugeWidth ? "grow" : "";
  const from = lastGaugeWidth;
  lastGaugeWidth = view.width;
  return `<section class="gauge" data-testid="gauge" data-zone="${view.zone}">
    <div class="gauge-head"><span>ノットエレガントゲージ</span><span class="gauge-num">${esc(view.label)}</span></div>
    <div class="gauge-track"><div class="gauge-fill ${grow}" style="--from:${from.toFixed(1)}%;--w:${view.width.toFixed(1)}%"></div><div class="gauge-fog"></div></div>
  </section>`;
}

function powerBanner() {
  const kinds = selectedKinds();
  const bonus = timeBonus(secondsLeft());
  if (kinds.length >= 3) {
    const judged = currentJudged();
    const label = concealPower(judged, bonus);
    const phase = label === "？？？" ? "secret" : "number";
    return {
      phase,
      html: `<section class="power-banner zap" data-testid="power" data-phase="${phase}"><p class="kicker">${phase === "secret" ? "危険ゾーンの戦闘力" : "確定の戦闘力"}</p><p class="power-num">${label}</p></section>`,
    };
  }
  if (kinds.length === 2) {
    const partial = gaugeOfWords(gaugeModel, pickedWords());
    const label = partial >= GAUGE.dangerFrom ? "？？？" : `${gaugePower(partial) + bonus}〜`;
    return {
      phase: "range",
      html: `<section class="power-banner zap" data-testid="power" data-phase="range"><p class="kicker">仮の戦闘力</p><p class="power-num">${label}</p></section>`,
    };
  }
  return { phase: "idle", html: `<section class="power-banner" data-testid="power" data-phase="idle"><p class="kicker">戦闘力</p><p class="power-num">—</p></section>` };
}

function notePower(phase) {
  if (phase === powerPhase) return;
  powerPhase = phase;
  if (phase === "range") playSfx("power-provisional");
  if (phase === "number") playSfx("power-confirm");
  if (phase === "secret") playSfx("power-secret");
}

function secondsLeft() {
  if (!turnStart) return RULES.turnSeconds;
  return Math.max(0, RULES.turnSeconds - (performance.now() - turnStart) / 1000);
}

function timerHtml() {
  const bonus = timeBonus(secondsLeft());
  return `<div class="timer-block">
    <div class="timer-bar"><div data-testid="timer-fill" style="width:${(secondsLeft() / RULES.turnSeconds) * 100}%"></div></div>
    <p class="turn" data-testid="bonus-now">残りボーナス +${bonus}</p>
  </div>`;
}

function startTurnClock() {
  const key = `${state.roundsPlayed}:${state.builder}`;
  if (turnKey === key) return;
  turnKey = key;
  turnStart = performance.now();
  window.clearTimeout(turnTick);
  const tick = () => {
    if (screen !== "build" || turnKey !== key) return;
    const left = secondsLeft();
    const fill = document.querySelector("[data-testid=timer-fill]");
    if (fill) fill.style.width = `${(left / RULES.turnSeconds) * 100}%`;
    const label = document.querySelector("[data-testid=bonus-now]");
    if (label) label.textContent = `残りボーナス +${timeBonus(left)}`;
    const power = document.querySelector("[data-testid=power]");
    if (power?.dataset.phase === "number") {
      const judged = currentJudged();
      const num = power.querySelector(".power-num");
      if (judged && num) num.textContent = concealPower(judged, timeBonus(left));
    }
    if (left <= 0) {
      timeoutPlay();
      return;
    }
    turnTick = window.setTimeout(tick, 200);
  };
  turnTick = window.setTimeout(tick, 200);
}

function timeoutPlay() {
  playSfx("time-up");
  const filled = fillChoice(state.hands[state.builder], pick, state.rng);
  pick.nani = filled.nani;
  pick.dou = filled.dou;
  pick.noun = filled.noun;
  pick.extra = filled.extra && state.hands[state.builder].magic.includes("extra");
  pick.ore = filled.ore && state.hands[state.builder].magic.includes("ore");
  confirm(0);
}

function handEntries(player) {
  const hand = state.hands[player];
  const entries = [];
  hand.nani.forEach((index, slot) => entries.push({ frame: "nani", index, slot, key: `nani:${slot}` }));
  hand.dou.forEach((index, slot) => entries.push({ frame: "dou", index, slot, key: `dou:${slot}` }));
  hand.meishi.forEach((index, slot) => entries.push({ frame: "noun", index, slot, key: `noun:${slot}` }));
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
  if (id === "ore") {
    return `<svg ${common}><circle cx="16" cy="9" r="5" fill="currentColor"/><path d="M6 29c0-6 4.5-10 10-10s10 4 10 10z" fill="currentColor"/><path d="M23 4l2-2M26 8h3M9 4 7 2M6 8H3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (id === "flush") {
    return `<svg ${common}><path d="M7 3h13l5 5v21H7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M11 10h9M11 14h9M11 18h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="20" cy="23" r="3.2" fill="currentColor"/></svg>`;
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
    body = `呼び名の主語です。先っぽが、根元が、のように、普通にも想像にも読めます。${vulgarHint("nani", card.text)}`;
    playLabel = pick.nani === entry.index ? "戻す" : "出す";
  } else if (entry.frame === "dou") {
    const card = cards.dou[entry.index];
    kind = "どうなってる";
    title = card.text;
    body = `呼び名の状態です。何が、のあと、名詞の前につながります。${vulgarHint("dou", card.text)}`;
    playLabel = pick.dou.includes(entry.index) ? "戻す" : "出す";
  } else if (entry.frame === "noun") {
    const card = cards.meishi[entry.index];
    title = card.text;
    if (card.gekiatsu) {
      kind = "激アツ名詞";
      body = `音が際どい名詞です。ゲージを押し上げやすい代わりに、振り切れやすくもあります。${vulgarHint("meishi", card.text)}`;
    } else {
      kind = "名詞";
      body = `呼び名の着地点です。${vulgarHint("meishi", card.text)}`;
    }
    playLabel = pick.noun === entry.index ? "戻す" : "出す";
  } else {
    const info = magicName[entry.id];
    kind = info?.name || entry.id;
    title = "魔法";
    body = info?.text || "";
    if (entry.id === "extra") body += "持っていることは、相手からも燃えた裏面で分かります。";
    if (entry.id === "ore") body += `ゲージは目安で +${gaugeModel.words?.ore?.["俺の"] ?? 0}。例：先っぽが湿ってる俺のバナナ。`;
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

function vulgarHint(kind, text) {
  return `下品度の目安は「${weightLevel(gaugeModel, kind, text)}」。組み合わせで上下します。`;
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
  if (entry.id === "ore" && turningOn) {
    oreOn = true;
    playSfx("magic-ore");
  }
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
  return buildLine(cards, pick.nani, pick.dou, pick.noun, pick.ore);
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
      <p>相手の${esc(card.frame)}${card.frame.endsWith("が") ? "" : "が"}、一枚見えました。</p>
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

function confirm(bonusOverride) {
  if (!ready()) return;
  window.clearTimeout(turnTick);
  const bonus = bonusOverride == null ? timeBonus(secondsLeft()) : bonusOverride;
  lockIn(state, state.builder, {
    nani: pick.nani,
    dou: pick.dou.slice(),
    noun: pick.noun,
    extra: pick.extra,
    boost: pick.boost,
    ore: pick.ore,
    timeBonus: bonus,
  });
  pick = blankPick();
  if (state.mode === "cpu") {
    if (!state.locked[1]) cpuAct(state, 1, tables);
    beginResolution(state, tables, tsukkomi);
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
  beginResolution(state, tables, tsukkomi);
  screen = "reveal";
  render();
}

function renderReveal() {
  const pending = state.pending;
  // コンピュータ紳士戦では相手を上、自分を下に置き、自分の札が最初に目に入るようにする。
  const plays = state.mode === "cpu" ? pending.plays.slice().sort((a, b) => b.player - a.player) : pending.plays;
  const articles = plays.map((play) => `
    <article data-testid="play-${play.player}">
      <p class="who">${esc(state.names[play.player])}${play.boost ? " ・ブースト" : ""}${play.extra ? " ・エクストラ" : ""}${play.ore ? " ・俺の" : ""}</p>
      <p class="composed ${play.gekiatsu ? "ignite" : ""} ${play.extra ? "burning" : ""} ${play.ore ? "ore" : ""}" data-testid="line-${play.player}">${esc(play.line)}</p>
      <p class="stamp ${TIER_CLASS[play.tier]}" data-testid="tier-${play.player}">${esc(play.tier)}</p>
      ${revealGauge(play)}
      <p class="score-num ${TIER_CLASS[play.tier]}" data-testid="score-${play.player}">${combatText(play)}</p>
      <p data-testid="comment-${play.player}">${esc(play.comment)}</p>
    </article>`).join("");
  const plan = pending.flushed
    ? "紳士協定が結ばれ、このラウンドのダメージはありません。"
    : `予定の戦闘力　${esc(state.names[0])} −${pending.damage[0]}　／　${esc(state.names[1])} −${pending.damage[1]}`;
  app.innerHTML = `
    <section class="duel" data-testid="reveal">
      <p class="kicker">AI紳士審査員</p>
      ${articles}
      <p class="planned" data-testid="plan">${plan}</p>
      <button type="button" class="primary" data-action="after-reveal">${pending.flushQueue.length ? "紳士協定を確認" : "ダメージを確定"}</button>
    </section>`;
  if (state.mode === "cpu") {
    // 下に置いた自分の札の頭を画面の上端にそろえ、最初に目に入る点数を自分のものにする。相手の札は上へ戻れば見える。
    const mine = app.querySelector('[data-testid="play-0"]');
    if (mine) mine.scrollIntoView({ block: "start" });
  }
}

function revealGauge(play) {
  const width = Math.min(100, play.gauge);
  const label = play.out ? `ゲージ ${Math.round(play.gauge)}　振り切れ` : `ゲージ ${Math.round(play.gauge)}`;
  return `<div class="gauge reveal-gauge" data-zone="${play.out ? "over" : play.gauge >= GAUGE.dangerFrom ? "hot" : "clear"}" data-testid="gauge-${play.player}">
    <div class="gauge-head"><span>${label}</span></div>
    <div class="gauge-track"><div class="gauge-fill grow" style="--from:0%;--w:${width.toFixed(1)}%"></div></div>
  </div>`;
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
      <p>紳士協定を結ぶと、このラウンドの勝敗も自爆もブーストの反動も、全部無かったことになります。</p>
      <p class="planned">このままなら、あなたの体力は ${state.pending.damage[player]} 減ります。</p>
      <button type="button" class="primary" data-action="flush-yes">紳士協定を結ぶ</button>
      <button type="button" class="texty" data-action="flush-no">結ばない</button>
    </section>`;
}

function answerFlush(use) {
  const player = state.pending.flushQueue[0];
  respondFlush(state, player, use);
  afterReveal();
}

function renderDiscard() {
  const player = state.builder;
  const hand = state.hands[player];
  const row = (label, frame, list) => `<section class="hand-row"><h2>${label}</h2><div class="cards">${list.map((index, slot) => {
    const card = frame === "nani" ? cards.nani[index] : frame === "dou" ? cards.dou[index] : cards.meishi[index];
    const on = discardPick[frame].includes(slot) ? "selected" : "";
    const hot = card.gekiatsu ? (frame === "dou" ? "dou-hot" : "gekiatsu") : "";
    return `<button type="button" class="card row-card ${hot} ${on}" data-action="discard-mark" data-frame="${frame}" data-slot="${slot}">${esc(card.text)}</button>`;
  }).join("")}</div></section>`;
  app.innerHTML = `
    <section class="discard" data-testid="discard">
      <p class="kicker">捨てて引き直す</p>
      <h1>${esc(state.names[player])}</h1>
      <p>いらないカードを選ぶ。同じ種類が補充され、何が・どうなってる・名詞は3枚に戻る。持ち時間の外です。</p>
      ${row("何が", "nani", hand.nani)}
      ${row("どうなってる", "dou", hand.dou)}
      ${row("名詞", "meishi", hand.meishi)}
      <button type="button" class="primary" data-action="discard-go">捨てて次へ</button>
    </section>`;
}

function toggleDiscard(frame, slot) {
  const list = discardPick[frame];
  const at = list.indexOf(slot);
  if (at >= 0) list.splice(at, 1);
  else list.push(slot);
  render();
}

function finishDiscard() {
  performDiscard(state, state.builder, discardPick);
  discardPick = blankDrop();
  pick = blankPick();
  powerPhase = "";
  screen = "build";
  render();
}

function renderEnd() {
  const title = state.winner === "draw" ? "引き分けです" : `${esc(state.names[state.winner])}の勝ちです`;
  const rows = state.log.map((entry, index) => {
    if (entry.flushed) return `<li>第${index + 1}ラウンドは紳士協定。</li>`;
    return `<li>第${index + 1}　${esc(entry.plays[0].line)}（${combatText(entry.plays[0])}）／ ${esc(entry.plays[1].line)}（${combatText(entry.plays[1])}）</li>`;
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

if (browser && new URLSearchParams(location.search).has("e2e")) {
  window.__gca = {
    cards: () => cards,
    gauge: () => gaugeModel,
    state: () => state,
    setHand(player, hand) {
      state.hands[player] = {
        nani: [...hand.nani],
        dou: [...hand.dou],
        meishi: [...hand.meishi],
        magic: [...hand.magic],
      };
      pick = blankPick();
      state.notice = null;
      screen = "build";
      turnKey = "";
      render();
    },
  };
}

if (browser) boot();
