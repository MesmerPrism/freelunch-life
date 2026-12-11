import { connectPresenter, rememberedPresenterRole } from "./presenter-link.mjs";

const $ = (id) => document.getElementById(id);
const controls = $("controls");
const chapters = $("chapters");
const conditions = $("conditions");
const seek = $("seek");
const slice = $("slice");
let state;
let pendingResult;
const editing = new Set();

const descriptions = {
  unpaired: "This phone has no saved headset.",
  enrolling: "Saving this headset…",
  connecting: "Connecting…",
  waiting: "Waiting for the Quest walkthrough…",
  connected: "Connected. Controls show the headset’s reported state.",
  reconnecting: "Connection lost. Reconnecting…",
  closed: "This phone’s saved headset was removed.",
  error: "The headset connection could not be opened.",
};

function optionList(control, choices, current) {
  const shape = JSON.stringify(choices);
  if (control.dataset.shape !== shape) {
    control.replaceChildren(...choices.map(({ id, label }) => new Option(label, id)));
    control.dataset.shape = shape;
  }
  if (control.value !== current) control.value = current ?? "";
}

function showStatus({ phase, name, message }) {
  document.documentElement.dataset.presenterStatus = phase;
  $("headset-name").textContent = name || "Headset";
  const status = $("link-status");
  const description = message || descriptions[phase];
  if (status.textContent !== description) status.textContent = description;
  $("setup-note").hidden = !["unpaired", "closed", "error"].includes(phase);
  $("forget").hidden = !name && rememberedPresenterRole() !== "phone";
  if (phase !== "connected") {
    controls.disabled = true;
    editing.clear();
  }
}

function showState(current) {
  state = current;
  controls.disabled = !state;
  if (!state) {
    pendingResult = undefined;
    $("command-result").hidden = true;
    delete controls.dataset.chapter;
    if (controls.hidden) return;
    $("stage-title").textContent = "Waiting for the Quest";
    $("read-time").textContent = "";
    $("reading").hidden = true;
    return;
  }
  controls.hidden = false;
  controls.dataset.chapter = state.chapter;
  $("stage-title").textContent = state.title;
  $("read-time").textContent = state.hasModel ? state.time : "";
  $("playback").hidden = !state.hasModel;
  $("reading").textContent = state.cellReading || "";
  $("reading").hidden = !state.hasModel || !state.cellReading;

  optionList(chapters, state.chapters, state.chapter);
  $("inspect").hidden = state.conditions.length < 2;
  $("comparison").hidden = $("inspect").hidden;
  optionList(conditions, state.conditions, state.condition);
  $("play").textContent = state.playing ? "Pause" : "Play";
  $("play").disabled = seek.disabled = state.maxIndex < 1;
  seek.max = state.maxIndex;
  seek.setAttribute("aria-valuetext", state.time);
  if (!editing.has(seek)) seek.value = state.index;

  if (!editing.has(slice)) {
    slice.value = state.slice;
    $("read-slice").value = Math.round(state.slice * 100) + "%";
  }
}

function showReceipt({ id, applied, timedOut }) {
  if (pendingResult !== id) return;
  pendingResult = undefined;
  const result = $("command-result");
  result.hidden = applied;
  if (!applied) {
    result.textContent = timedOut ? "The Quest did not confirm the action." : "The Quest could not apply that action.";
    if (state) showState(state);
  }
}

const connection = connectPresenter({ role: "phone", onStatus: showStatus, onState: showState, onReceipt: showReceipt });

function send(action, value) {
  pendingResult = connection.sendCommand(action, value) || undefined;
  const result = $("command-result");
  result.hidden = Boolean(pendingResult);
  if (!pendingResult) {
    result.textContent = "Wait for the Quest to reconnect.";
    if (state) showState(state);
  }
}

function useRange(control, action) {
  const begin = () => editing.add(control);
  const finish = () => editing.delete(control);
  control.addEventListener("pointerdown", begin);
  control.addEventListener("input", begin);
  control.addEventListener("pointercancel", () => { finish(); if (state) showState(state); });
  control.addEventListener("blur", finish);
  control.addEventListener("change", () => { finish(); send(action, Number(control.value)); });
}

chapters.addEventListener("change", () => send("chapter", chapters.value));
conditions.addEventListener("change", () => send("compare", conditions.value));
$("play").addEventListener("click", () => send(state?.playing ? "pause" : "play"));
$("reset").addEventListener("click", () => send("reset"));
useRange(seek, "seek");
useRange(slice, "slice");
slice.addEventListener("input", () => { $("read-slice").value = Math.round(Number(slice.value) * 100) + "%"; });
$("forget").addEventListener("click", () => {
  if (!connection.forget()) $("link-status").textContent = "This browser could not clear the saved headset.";
});
