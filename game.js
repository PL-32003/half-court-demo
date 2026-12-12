"use strict";

const $ = (id) => document.getElementById(id);
const elements = {
  stage: $("stage"), media: $("stage-media"), tag: $("stage-tag"), source: $("stage-source"),
  kicker: $("stage-kicker"), title: $("stage-title"), detail: $("stage-detail"),
  start: $("start"), controlTitle: $("control-title"), controlDetail: $("control-detail"),
  choices: $("choices"), finishChoices: $("finish-choices"), shotPanel: $("shot-panel"), shoot: $("shoot"), actionLabel: $("action-label"), needle: $("needle"), zone: $("ideal-zone"),
  announcement: $("announcement")
};
const {
  target, sampleTimingZone, sampleTimingDuration, sampleDefenseTiming, meterPosition,
  pickCpuShot, playerTimingMade, playerShotResult, cpuShotResult, cpuFreeThrowMade, scoreShot, nextOwner
} = window.gameRules;
const names = {player: "玩家", cpu: "對手"};
const shotNames = {jump: "投籃", layup: "上籃", dunk: "灌籃", three: "三分投籃", ft: "罰球"};
const attackChoices = ["drive", "three"];
const finishChoices = ["jump", "layup", "dunk"];
const resultNames = {made: "命中", miss: "未中", blocked: "遭到攔截", "foul-made": "犯規・命中", "foul-miss": "犯規・未中"};
const bundled = window.bundledClips || {};
const poster = window.gamePoster;
let currentVideo;
let pendingVideo;
let abortPlayback;
let timing;
let muted = true;
let runId = 0;
let game;

function emptyGame() {
  return {
    state: "home", owner: "player", score: {player: 0, cpu: 0}, playerStreak: 0, cpuStreak: 0,
    mode: "full", focusCharge: 0, perfects: 0, defended: 0, review: null,
    pressure: "open", shot: null, throws: 0, throwNumber: 0
  };
}

const digitSegments = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];

function showScore(side, points) {
  const display = $(side + "-score");
  if (display.dataset.score === String(points)) return;
  if (display.dataset.score !== undefined && Number(display.dataset.score) < points &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    display.animate([{filter:"brightness(1.8)"},{filter:"brightness(1)"}], {duration:430});
  }
  display.dataset.score = points;
  display.setAttribute("aria-label", names[side] + " " + points + " 分");
  const digits = Array.from(String(points).padStart(2, "0"), (number) => {
    const digit = document.createElement("span");
    digit.className = "digit";
    digit.setAttribute("aria-hidden", "true");
    for (const segment of "abcdefg") {
      const lamp = document.createElement("i");
      lamp.className = "segment " + segment + (digitSegments[number].includes(segment) ? " on" : "");
      digit.append(lamp);
    }
    return digit;
  });
  display.replaceChildren(...digits);
}

document.querySelector(".target-score").textContent = target;

function showPlayBadge(text, side) {
  const badge = $("play-badge");
  badge.hidden = !text;
  badge.textContent = text;
  badge.dataset.side = side;
  if (text && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    badge.animate([{opacity:.2, transform:"translateY(5px) scale(.93)"}, {opacity:1, transform:"none"}], {duration:260});
  }
}

function board() {
  if (game.state !== "result") $("play-badge").hidden = true;
  document.body.dataset.phase = game.state;
  for (const side of Object.keys(names)) {
    showScore(side, game.score[side]);
    $(side + "-score-card").classList.toggle("active", game.state !== "home" && game.state !== "over" && side === game.owner);
  }
  $("restart").hidden = game.state === "home" || game.state === "over";
  $("choose-mode").hidden = game.state !== "over";
}

function showCharge(canUse = false, active = false) {
  const button = $("focus-play");
  const charge = game.focusCharge;
  const full = charge === 2;
  button.hidden = game.state === "home" || game.state === "over";
  button.disabled = !canUse || !full || active;
  button.dataset.active = String(active);
  button.dataset.ready = String(full);
  const status = active ? "×0.45" : full ? "專注已就緒" : "專注蓄能中";
  $("focus-ribbon").hidden = button.hidden || !full;
  $("focus-status").textContent = status;
  button.setAttribute("aria-label", "F 專注 " + charge + "/2，" + (active ? "減速中" : status));
  button.querySelectorAll(".charge-cell").forEach((cell, i) => {
    cell.classList.toggle("filled", i < charge);
  });
}

function controls(title, detail, options = "") {
  showCharge();
  $("review").hidden = game.state !== "result" || !game.review;
  elements.controlTitle.textContent = title;
  elements.controlDetail.textContent = detail;
  elements.choices.hidden = options !== "choice";
  elements.finishChoices.hidden = options !== "finish-choice";
  elements.shotPanel.hidden = options !== "timing" && options !== "defense";
  elements.shotPanel.dataset.mode = options;
  elements.actionLabel.textContent = options === "defense" ? "防守" : "出手";
}

function stage(title, detail, options = {}) {
  elements.stage.dataset.mode = options.mode || "play";
  elements.tag.textContent = options.tag || names[game.owner] + "進攻";
  elements.kicker.textContent = options.kicker || "";
  elements.title.textContent = title;
  elements.detail.textContent = detail;
  elements.source.hidden = !options.source;
  elements.source.textContent = options.source || "";
  elements.start.hidden = !options.start;
  $("clutch-start").hidden = game.state !== "home";
}

function releaseVideo(video) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function clearMedia() {
  abortPlayback?.();
  if (pendingVideo) {
    pendingVideo.onplaying = null;
    releaseVideo(pendingVideo);
    pendingVideo = null;
  }
  if (currentVideo) releaseVideo(currentVideo);
  currentVideo = null;
  elements.media.replaceChildren();
  if (poster) {
    const image = document.createElement("img");
    image.src = poster;
    image.alt = "";
    elements.media.append(image);
  }
}

function findClip(slot) {
  if (!bundled[slot]) return null;
  return typeof bundled[slot] === "string" ? {src: bundled[slot], name: "內建影片"} : bundled[slot];
}

async function wait(ms, id) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return id === runId;
}

function makeVideo(clip) {
  const video = document.createElement("video");
  video.preload = "auto";
  video.playsInline = true;
  video.muted = muted;
  video.src = clip.src;
  return video;
}

async function playWithSoundFallback(video) {
  try {
    await video.play();
  } catch (error) {
    if (error.name !== "NotAllowedError" || video.muted) throw error;
    video.muted = true;
    await video.play();
  }
}

async function playResult(slot, title, detail, summary, hold, id) {
  if (id !== runId) return false;
  const clip = findClip(slot);
  controls(summary, detail);
  if (!clip) {
    clearMedia();
    stage(title, detail, {source: "文字演示"});
    return wait(hold, id);
  }

  // Keep the last frame on screen until the next clip starts playing.
  if (!currentVideo) stage(title, detail);
  const video = makeVideo(clip);
  pendingVideo = video;
  const result = await new Promise((resolve) => {
    let inactivityTimeout;
    const finish = (played) => {
      clearTimeout(inactivityTimeout);
      abortPlayback = null;
      video.onplaying = video.onended = video.onerror = video.onwaiting = null;
      if (pendingVideo === video) pendingVideo = null;
      if (currentVideo !== video) releaseVideo(video);
      resolve(played);
    };
    let active = true;
    const complete = (played) => {
      if (!active) return;
      active = false;
      finish(played);
    };
    abortPlayback = () => complete(false);
    inactivityTimeout = setTimeout(abortPlayback, 3500);
    video.onplaying = () => {
      clearTimeout(inactivityTimeout);
      if (id !== runId) { complete(false); return; }
      if (currentVideo === video) return;
      const previousVideo = currentVideo;
      currentVideo = video;
      pendingVideo = null;
      elements.media.replaceChildren(video);
      if (previousVideo) releaseVideo(previousVideo);
      stage(title, detail, {mode: "video", source: "影片"});
    };
    video.onwaiting = () => {
      clearTimeout(inactivityTimeout);
      inactivityTimeout = setTimeout(() => complete(false), 4500);
    };
    video.onended = () => complete(true);
    video.onerror = () => complete(false);
    playWithSoundFallback(video).catch(() => complete(false));
  });
  if (id !== runId) return false;
  if (result) return wait(360, id);
  clearMedia();
  stage(title, detail, {source: "影片無法播放・文字演示"});
  return wait(hold, id);
}

function reset() {
  runId += 1;
  if (timing?.frame != null) cancelAnimationFrame(timing.frame);
  timing = null;
  game = emptyGame();
  clearMedia();
  stage("半場對決", "選擇突破路線，抓準時機出手。", {mode: "home", tag: "半場挑戰", kicker: "ONE ON ONE", start: true});
  elements.start.firstChild.textContent = "完整比賽 ";
  controls("挑一場開打", "完整比賽從 0：0 開始。逆轉賽點由你持球，落後兩分，一記三分就能翻盤。");
  board();
  elements.announcement.textContent = "";
}

function endMatch() {
  game.state = "over";
  const won = game.score.player >= target;
  const ending = won ? "win" : "loss";
  const headline = won ? (game.mode === "clutch" ? "逆轉成功！" : "拿下勝利！") : "對手拿下這一場";
  stage(headline, "終場比分　" + game.score.player + "： " + game.score.cpu,
    {mode: "final", tag: "終場", kicker: won ? "VICTORY" : "FINAL SCORE", start: true});
  elements.start.firstChild.textContent = "再戰同一模式 ";
  controls(game.mode === "clutch" ? "逆轉賽點 · 終場" : "完整比賽 · 終場",
    "停中白帶 " + game.perfects + " 次　／　成功封阻 " + game.defended + " 次");
  board();
  elements.start.focus({preventScroll:true});

  const src = window.endingClips?.[ending];
  if (!src) return;
  const id = runId;
  const film = makeVideo({src});
  pendingVideo = film;
  film.onplaying = () => {
    if (id !== runId || pendingVideo !== film) return;
    pendingVideo = null;
    if (currentVideo) releaseVideo(currentVideo);
    currentVideo = film;
    elements.media.replaceChildren(film);
  };
  playWithSoundFallback(film).catch(() => {
    if (pendingVideo === film) {
      pendingVideo = null;
      releaseVideo(film);
    }
  });
}

function beginMatch(mode = "full") {
  reset();
  game.mode = mode;
  if (mode === "clutch") {
    game.focusCharge = 2;
    game.score.player = target - 3;
    game.score.cpu = target - 1;
  }
  void wash(false, runId);
}

async function wash(exchange, id) {
  game.state = "wash";
  const owner = game.owner;
  const title = names[owner] + "洗球";
  const detail = exchange ? "球權交換，重新洗球。" : "洗球後開始進攻。";
  if (exchange) elements.announcement.textContent = "球權交換，" + names[owner] + "進攻";
  board();
  if (!(await playResult(owner + "-wash", title, detail, "過場－洗球", 950, id))) return;
  await beginAttack(id);
}

async function beginAttack(id) {
  if (id !== runId) return;
  const owner = game.owner;
  game.review = null;
  game.pressure = Math.random() < 0.46 ? "tight" : "open";
  if (owner === "cpu") {
    const shot = pickCpuShot();
    game.state = "cpu";
    board();
    const intro = shot === "three" ? "three" : "drive";
    const title = intro === "three" ? "對手三分投籃" : "對手過人";
    if (!(await playResult(owner + "-" + intro + "-intro", title, "準備防守。", "對手進攻", 650, id))) return;
    await prepareDefense(shot, id);
  } else {
    game.state = "choice";
    board();
    const defense = game.pressure === "tight" ? "對手貼身防守" : "對手留有出手空間";
    const toWin = target - game.score.player;
    const situation = toWin === 3 ? "三分命中就能拿下比賽。" : toWin <= 2 ? "命中兩分就能拿下比賽。" : defense + "。";
    controls("選擇進攻方式", situation, "choice");
    stage("如何進攻？", defense + "。", {kicker: "YOUR POSSESSION"});
    elements.announcement.textContent = "玩家進攻，按 1 選過人，按 2 選三分。";
  }
}

async function prepareDefense(shot, id) {
  if (id !== runId) return;
  const settings = sampleDefenseTiming(game.cpuStreak);
  const title = settings.fast ? "快速出手！" : "準備防守";
  const instruction = "游標進入藍色區域時按空白鍵，只有一趟。";
  board();
  stage(title, instruction);
  controls(title, "看準藍色區間");
  elements.announcement.textContent = title;
  if (!(await wait(settings.fast ? 700 : 500, id))) return;

  board();
  controls("防守時機", "游標進入藍色區間時按下", "defense");
  elements.announcement.textContent = instruction;
  elements.shoot.focus({preventScroll: true});
  startMeter({...settings, shot}, 1, id, ({expired, withinZone, label}) => {
    const defended = !expired && withinZone;
    const reason = defended ? (shot === "dunk" ? "阻止灌籃・防守犯規" : "防守成功")
      : label;
    void finishShot(shot, cpuShotResult(shot, defended), reason, id);
  });
}

async function preparePlayerAttack(choice, id) {
  if (id !== runId || game.state !== "choice") return;
  const slot = "player-" + choice + "-intro";
  const driving = choice === "drive";
  game.state = "preparing";
  if (findClip(slot)) {
    const title = driving ? "過人" : shotNames.three;
    board();
    const detail = driving ? "影片播完後選擇出手方式。" : "影片播完後開始操作。";
    if (!(await playResult(slot, title, detail, title, 0, id))) return;
  }
  if (!driving) {
    startTiming("three", id);
    return;
  }
  game.state = "finish-choice";
  board();
  stage("過人後怎麼出手？", "選擇投籃、上籃或灌籃。");
  controls("選擇出手方式", "按 1 投籃、按 2 上籃、按 3 灌籃", "finish-choice");
  elements.announcement.textContent = "過人完成，按 1 投籃、按 2 上籃、按 3 灌籃。";
}

function startTiming(type, id) {
  game.state = "timing";
  const timingType = type === "ft" && game.shot === "dunk" ? "dunkFreeThrow" : type;
  const durationType = timingType === "dunkFreeThrow" && game.throwNumber === 2
    ? "dunkSecondFreeThrow"
    : timingType;
  const duration = sampleTimingDuration(durationType, game.playerStreak);
  const {width, center} = sampleTimingZone(timingType);
  const title = type === "ft" ? "第 " + game.throwNumber + "／" + game.throws + " 球" : shotNames[type];
  board();
  const action = type === "dunk" ? "起跳" : "出手";
  stage(title, "游標來回一次，進入橘色區域時" + action + "。", {tag: type === "ft" ? "玩家罰球" : "玩家進攻"});
  const streakHint = game.playerStreak ? "・連中 " + game.playerStreak + " 球，游標加快" : "";
  controls(type === "ft" ? "罰球 " + game.throwNumber + "／" + game.throws : action + "時機",
    "去程或回程進入橘色區間時按下" + streakHint, "timing");
  elements.actionLabel.textContent = action;
  elements.announcement.textContent = title + "，游標來回一次，進入橘色區域時按空白鍵。";
  elements.shoot.focus({preventScroll: true});
  startMeter({width, center, duration, shot:type}, 2, id, (timingResult) => {
    const {label} = timingResult;
    const made = playerTimingMade(timingResult);
    if (type === "ft") {
      void finishFreeThrow(made, label, id);
    } else {
      void finishShot(type, playerShotResult(type, made, timingResult, game.pressure), label, id);
    }
  });
}

const focusSpeed = 0.45;
let effectsAudio;

function playTimingCue(notes) {
  if (muted) return;
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  if (!AudioEngine) return;
  try {
    effectsAudio ??= new AudioEngine();
    if (effectsAudio.state === "suspended") effectsAudio.resume().catch(() => {});
    const now = effectsAudio.currentTime;
    notes.forEach((frequency, index) => {
      const oscillator = effectsAudio.createOscillator();
      const volume = effectsAudio.createGain();
      const start = now + index * 0.075;
      oscillator.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.045, start + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
      oscillator.connect(volume);
      volume.connect(effectsAudio.destination);
      oscillator.onended = () => { oscillator.disconnect(); volume.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + 0.14);
    });
  } catch { /* Audio can be unavailable during offline or embedded playback. */ }
}

function startMeter({width, center, duration, shot}, passes, id, onSubmit) {
  const left = center - width / 2;
  const right = center + width / 2;
  const coreFraction = 0.32;
  const focusButton = $("focus-play");
  const panel = elements.shotPanel;
  const action = elements.actionLabel.textContent;
  const instruction = elements.controlDetail.textContent;
  let usedFocus = false;
  let startedAt = null;
  let progressAtChange = 0;
  let rate = 1;
  let displayedPasses = 0;
  let displayedPosition = 0;

  elements.zone.style.width = (width * 100) + "%";
  elements.zone.style.left = (left * 100) + "%";
  elements.zone.style.setProperty("--core-width", (100 * coreFraction) + "%");
  elements.needle.style.left = "0%";
  panel.dataset.moving = "false";
  panel.dataset.focus = "false";
  panel.dataset.direction = "out";
  showCharge(true);
  elements.actionLabel.textContent = "開始計時";
  elements.controlDetail.textContent = game.focusCharge === 2 ? "準備好再開始。按 F 可讓游標降至 45% 速度。" : "停在白帶充一格，集滿兩格可按 F。";
  elements.announcement.textContent = "按空白鍵開始計時。" + elements.controlDetail.textContent;

  function progressAt(now) {
    return progressAtChange + (now - startedAt) * rate / duration;
  }

  focusButton.onclick = () => {
    if (id !== runId || !timing || usedFocus || game.focusCharge < 2) return;
    const now = performance.now();
    if (startedAt !== null) {
      const progress = progressAt(now);
      if (progress >= passes) return;
      progressAtChange = progress;
      startedAt = now;
    }
    usedFocus = true;
    game.focusCharge = 0;
    rate = focusSpeed;
    showCharge(false, true);
    panel.dataset.focus = "true";
    elements.controlDetail.textContent = startedAt === null ? "專注已啟動。準備好後開始計時。" : "慢動作中，瞄準中央白帶。";
    elements.announcement.textContent = "專注已啟動，游標降至原速的百分之四十五。";
    playTimingCue([660, 440, 330]);
    elements.shoot.focus({preventScroll:true});
  };

  function advance(now) {
    if (!timing || id !== runId) return;
    displayedPasses = progressAt(Math.max(startedAt, now));
    displayedPosition = meterPosition(displayedPasses, passes);
    panel.dataset.direction = displayedPasses > 1 ? "back" : "out";
    elements.needle.style.left = (displayedPosition * 100) + "%";
    if (displayedPasses >= passes) submit();
    else timing.frame = requestAnimationFrame(advance);
  }

  function submit() {
    if (!timing || id !== runId) return;
    cancelAnimationFrame(timing.frame);
    timing = null;
    const expired = displayedPasses >= passes;
    const perfect = !expired && Math.abs(displayedPosition - center) <= width * coreFraction / 2;
    const defense = panel.dataset.mode === "defense";
    const withinZone = !expired && displayedPosition >= left && displayedPosition <= right;
    const early = displayedPasses > 1 ? displayedPosition > center : displayedPosition < center;
    const charged = perfect && game.focusCharge < 2;
    if (perfect) {
      game.perfects += 1;
      if (charged) game.focusCharge += 1;
      playTimingCue(charged && game.focusCharge === 2 ? [523, 659, 880, 1047] : [523, 659, 880]);
    } else if (withinZone) {
      playTimingCue([523]);
    }
    game.review = true;
    const review = $("review");
    review.dataset.side = defense ? "defense" : "offense";
    review.dataset.grade = perfect ? "perfect" : withinZone ? "good" : "miss";
    review.style.setProperty("--zone-left", (left * 100) + "%");
    review.style.setProperty("--zone-width", (width * 100) + "%");
    review.style.setProperty("--stop", (displayedPosition * 100) + "%");
    showCharge();
    const move = shot === "ft" ? "罰球" : shot === "dunk" ? "灌籃" : "出手";
    let label, caption;
    if (defense) {
      label = expired ? "封阻逾時" : !withinZone ? "錯過封阻區" : shot === "dunk" ? "阻止灌籃・犯規" : perfect ? "精準封阻" : "封阻成功";
      caption = withinZone ? (shot === "dunk" ? "對手獲得兩罰" : "球被擋下") : "對手取得出手機會";
    } else if (expired || !withinZone) {
      label = expired ? move + "逾時" : "區外・未中";
      caption = shot === "dunk" ? "灌籃未中，對手犯規" : move + "命中率 0%";
    } else if (perfect) {
      label = shot === "ft" ? "精準罰球・必進" : "精準出手・必進";
      caption = "命中率 100%";
    } else {
      label = move + (early ? "稍早" : "稍晚");
      caption = "橘區命中率 " + Math.round(window.gameRules.offTimingMakeChance * 100) + "%";
    }
    if (perfect) caption += charged ? " · F +1 格" : " · F 已滿";
    $("review-grade").textContent = label;
    $("review-caption").textContent = caption;
    onSubmit({expired, perfect, withinZone, early, label});
  }

  timing = {frame:null, submit() {
    startedAt = performance.now();
    panel.dataset.moving = "true";
    elements.actionLabel.textContent = "停止";
    elements.controlDetail.textContent = usedFocus ? "慢動作中，瞄準中央白帶。" : instruction;
    elements.announcement.textContent = "游標開始，按空白鍵停止並" + action + "。";
    timing = {submit, frame:requestAnimationFrame(advance)};
  }};
}

function pickFinish(type) {
  if (game.state !== "finish-choice") return;
  startTiming(type, runId);
}

async function finishShot(type, result, grade, id) {
  if (id !== runId) return;
  game.state = "result";
  game.shot = type;
  const owner = game.owner;
  const outcome = scoreShot(type, result);
  if (owner === "cpu" && result === "blocked") game.defended += 1;
  game.score[owner] += outcome.points;
  showPlayBadge(outcome.points ? names[owner] + " +" + outcome.points : result === "blocked" ? (owner === "cpu" ? "玩家封阻" : "對手封阻") : "", outcome.points ? owner : nextOwner(owner, false));
  const freeThrows = game.score[owner] < target ? outcome.freeThrows : 0;
  if (owner === "player") game.playerStreak = outcome.points ? game.playerStreak + 1 : 0;
  else game.cpuStreak = outcome.points ? game.cpuStreak + 1 : 0;
  const label = shotNames[type] + "・" + resultNames[result];
  const detail = [grade, outcome.points ? "+" + outcome.points + " 分" : "", freeThrows ? "罰球 " + freeThrows + " 次" : ""].filter(Boolean).join("　·　") || "本次進攻未得分。";
  elements.announcement.textContent = names[owner] + " " + label + (outcome.points ? " +" + outcome.points : "") + (freeThrows ? "，罰 " + freeThrows + " 球" : "");
  board();
  if (!(await playResult(owner + "-" + type + "-" + result, label, detail, names[owner] + " " + label, 1200, id))) return;
  if (freeThrows) {
    game.throws = freeThrows;
    game.throwNumber = 1;
    await freeThrow(id);
  } else {
    await settle(outcome.keepsBall, id);
  }
}

async function freeThrow(id) {
  if (id !== runId) return;
  if (game.owner === "player") {
    startTiming("ft", id);
  } else {
    game.review = null;
    await finishFreeThrow(cpuFreeThrowMade(game.shot), "", id);
  }
}

async function finishFreeThrow(made, grade, id) {
  if (id !== runId) return;
  const owner = game.owner;
  game.state = "result";
  const counter = "第 " + game.throwNumber + "／" + game.throws + " 球";
  if (made) game.score[owner] += 1;
  if (owner === "player") game.playerStreak = made ? game.playerStreak + 1 : 0;
  showPlayBadge(made ? names[owner] + " +1" : "", owner);
  const title = made ? "罰球命中" : "罰球未中";
  elements.announcement.textContent = names[owner] + " " + title + "（" + counter + "）" + (made ? " +1" : "");
  board();
  if (!(await playResult(owner + (made ? "-ft-made" : "-ft-miss"), title, [counter, grade, made ? "+1 分" : ""].filter(Boolean).join("　·　"), names[owner] + " " + title, 990, id))) return;
  if (game.score[owner] >= target || game.throwNumber >= game.throws) {
    await settle(made, id);
  } else {
    game.throwNumber += 1;
    await freeThrow(id);
  }
}

async function settle(made, id) {
  if (id !== runId) return;
  if (game.score[game.owner] >= target) {
    endMatch();
    return;
  }
  const previous = game.owner;
  game.owner = nextOwner(previous, made);
  if (previous !== game.owner) {
    game.cpuStreak = 0;
    await wash(true, id);
  } else await beginAttack(id);
}

const fullscreenButton = $("fullscreen");
async function enterFullscreen() {
  if (document.fullscreenEnabled && !document.fullscreenElement) {
    try { await document.documentElement.requestFullscreen(); }
    catch { /* Embedded browsers can still play in the fitted viewport. */ }
  }
}
fullscreenButton.hidden = !document.fullscreenEnabled;
fullscreenButton.onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await enterFullscreen();
};
document.addEventListener("fullscreenchange", () => {
  fullscreenButton.textContent = document.fullscreenElement ? "退出全螢幕" : "全螢幕";
});
elements.start.onclick = () => {
  void enterFullscreen();
  beginMatch(game.state === "over" ? game.mode : "full");
};
$("clutch-start").onclick = () => {
  void enterFullscreen();
  beginMatch("clutch");
};
function chooseMode() {
  reset();
  elements.start.focus();
}
$("restart").onclick = chooseMode;
$("choose-mode").onclick = chooseMode;
for (const choice of attackChoices) {
  $(choice).onclick = () => void preparePlayerAttack(choice, runId);
}
for (const choice of finishChoices) {
  $(choice).onclick = () => pickFinish(choice);
}
elements.shoot.onclick = () => timing?.submit();
$("sound").onclick = () => {
  muted = !muted;
  if (currentVideo) currentVideo.muted = muted;
  if (pendingVideo) pendingVideo.muted = muted;
  $("sound").setAttribute("aria-pressed", String(!muted));
  $("sound").textContent = muted ? "開啟聲音" : "關閉聲音";
};
document.addEventListener("keydown", (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === "KeyF" && !$("focus-play").hidden) {
    event.preventDefault();
    $("focus-play").click();
  }
  if (event.key === "1" || event.key === "2" || event.key === "3") {
    const choiceIndex = Number(event.key) - 1;
    if (game.state === "choice" && attackChoices[choiceIndex]) {
      void preparePlayerAttack(attackChoices[choiceIndex], runId);
    } else if (game.state === "finish-choice") {
      pickFinish(finishChoices[choiceIndex]);
    }
  }
  if (timing && event.code === "Space" && (event.target.tagName !== "BUTTON" || event.target.id === "shoot")) {
    event.preventDefault();
    timing?.submit();
  }
});

reset();
