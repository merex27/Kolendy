const audio = document.querySelector("audio");
const list = document.querySelector("ol");
const alertBox = document.querySelector("[role=alert]");
const byId = id => document.getElementById(id);
const play = byId("play");
const seek = byId("seek");
const volume = byId("volume");
const mute = byId("mute");
const repeat = byId("repeat");
const shuffle = byId("shuffle");

const sync = byId("sync");
const countdown = byId("countdown");
let live = false;
let ticker, calibration;

let queue = tracks;
let current = queue[0];
let context;

function time(seconds) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

function label(button, text) {
  button.title = text;
  button.setAttribute("aria-label", text);
}

function drawList() {
  list.replaceChildren();
  tracks.forEach(track => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.innerHTML = "<span aria-hidden='true'></span><span></span><span></span>";
    const [indicator, title, duration] = button.children;
    title.textContent = track.file.replace(/\.mp3$/i, "");
    duration.textContent = time(Math.round(track.seconds));
    if (track === current) {
      button.setAttribute("aria-current", "true");
      indicator.className = "bars";
      indicator.innerHTML = "<i></i><i></i><i></i><i></i>";
    }
    button.onclick = () => {
      if (track === current) return togglePlay();
      leaveLive();
      select(track);
    };
    item.append(button);
    list.append(item);
  });
}

function fill(slider) {
  slider.style.setProperty("--fill", slider.value / slider.max * 100 + "%");
}

function updateTime() {
  seek.value = audio.currentTime;
  byId("elapsed").textContent = time(audio.currentTime);
  seek.setAttribute("aria-valuetext", time(audio.currentTime) + " / " + time(Math.round(current.seconds)));
  fill(seek);
}

function select(track, start = true, offset = 0) {
  const focused = list.contains(document.activeElement);
  current = track;
  audio.src = "music/" + encodeURIComponent(track.file);
  if (offset) audio.currentTime = offset;
  seek.max = track.seconds;
  byId("duration").textContent = time(Math.round(track.seconds));
  alertBox.hidden = true;
  updateTime();
  drawList();
  if (focused) list.querySelector("[aria-current]").focus({ preventScroll: true });
  if (start) startPlayback();
}

function showError() {
  leaveLive();
  alertBox.textContent = "Nie można odtworzyć pliku " + current.file;
  alertBox.hidden = false;
}

function startPlayback() {
  alertBox.hidden = true;
  if (audio.error) audio.load();
  // Browsers can silence local file URLs routed through Web Audio.
  if (!context && window.AudioContext && location.protocol !== "file:") {
    context = new AudioContext();
    const source = context.createMediaElementSource(audio);
    source.connect(context.destination);
    listenTo(source);
  }
  if (context?.state === "suspended") context.resume();
  audio.play().catch(error => {
    if (error.name !== "AbortError") showError();
  });
}

function togglePlay() {
  if (audio.paused && live) followLive(true);
  else if (audio.paused) startPlayback();
  else audio.pause();
}

function advance(step) {
  leaveLive();
  const index = queue.indexOf(current);
  select(queue[(index + step + queue.length) % queue.length]);
}

function followLive(join = false) {
  if (!live) return;
  const position = livePosition();
  countdown.textContent = time(position.remaining);
  // A local pause never stops the shared timer. Play catches up to it.
  if (!join && audio.paused && !audio.ended) return;
  if (join || current !== position.track) {
    if (current !== position.track) {
      select(position.track, true, position.seconds);
      return;
    }
    audio.currentTime = position.seconds;
    startPlayback();
  } else if (audio.readyState >= 2 && !audio.seeking && !audio.ended &&
             Math.abs(audio.currentTime - position.seconds) > .35) {
    audio.currentTime = position.seconds;
  }
}

function leaveLive() {
  if (!live) return;
  live = false;
  clearInterval(ticker);
  clearInterval(calibration);
  countdown.textContent = "";
  sync.setAttribute("aria-pressed", "false");
  label(sync, "Dołącz do wspólnego słuchania");
  shuffle.disabled = repeat.disabled = false;
}

sync.onclick = () => {
  if (live) return leaveLive();
  live = true;
  sync.setAttribute("aria-pressed", "true");
  label(sync, "Wyłącz synchronizację");
  shuffle.disabled = repeat.disabled = true;
  followLive(true);
  ticker = setInterval(followLive, 250);
  checkClock();
  calibration = setInterval(checkClock, 600000);
};
audio.onplaying = () => followLive();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) followLive();
});

function updateVolume() {
  const silent = audio.muted || volume.value === "0";
  mute.classList.toggle("muted", silent);
  label(mute, silent ? "Włącz dźwięk" : "Wycisz");
  fill(volume);
}

volume.oninput = () => {
  audio.muted = false;
  audio.volume = volume.value / 100;
  updateVolume();
};
mute.onclick = () => {
  if (volume.value === "0") {
    volume.value = 75;
    volume.oninput();
  } else {
    audio.muted = !audio.muted;
    updateVolume();
  }
};
seek.oninput = () => {
  leaveLive();
  audio.currentTime = Number(seek.value);
  updateTime();
};
audio.onloadedmetadata = () => {
  if (Number.isFinite(audio.duration)) seek.max = audio.duration;
};
audio.ontimeupdate = updateTime;
audio.onerror = showError;
audio.onplay = () => {
  document.body.classList.add("playing");
  label(play, "Pauza");
};
audio.onpause = () => {
  document.body.classList.remove("playing");
  label(play, "Odtwórz");
};
audio.onended = () => {
  if (live) return followLive();
  if (current !== queue.at(-1) || repeat.getAttribute("aria-pressed") === "true") {
    advance(1);
  } else {
    select(queue[0], false);
  }
};
play.onclick = togglePlay;
byId("prev").onclick = () => advance(-1);
byId("next").onclick = () => advance(1);
repeat.onclick = () => {
  repeat.setAttribute("aria-pressed", repeat.getAttribute("aria-pressed") !== "true");
};
shuffle.onclick = () => {
  const on = shuffle.getAttribute("aria-pressed") !== "true";
  shuffle.setAttribute("aria-pressed", on);
  queue = on ? [current, ...randomized(tracks.filter(track => track !== current))] : tracks;
};
document.addEventListener("keydown", event => {
  if (event.code === "Space" && event.target === document.body) {
    event.preventDefault();
    if (!event.repeat) togglePlay();
  }
});
document.querySelectorAll("button[aria-label]").forEach(button => {
  button.title = button.getAttribute("aria-label");
});
volume.oninput();
select(current, false);
