// End-break prompt (main.ts showBreakPrompt): shown when someone on a break
// comes back to the computer ("back"), has been on break a long time while
// at it ("long"), or clicked End break in the app on the web page ("link").
const $ = (id) => document.getElementById(id);
// Server clock minus this computer's (main.ts viewState).
let offset = 0;

function time(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function minutesSince(iso) {
  return Math.max(0, Math.round((Date.now() + offset - Date.parse(iso)) / 60000));
}

const TITLES = { back: "Welcome back", long: "Still on break?", link: "End your break?" };

function render(state) {
  offset = state.serverOffsetMs || 0;
  $("title").textContent = TITLES[state.promptKind] || "Welcome back";
  if (state.breakStart) {
    const mins = minutesSince(state.breakStart);
    $("since").textContent = `You've been on break since ${time(state.breakStart)} (${mins} min).`;
  }
  // Only worth saying when answering late moves the time.
  const late = state.promptKind === "back" && state.resumeFrom && Date.now() + offset - Date.parse(state.resumeFrom) >= 60000;
  $("resume").hidden = !late;
  if (late) $("resume").textContent = `Ending it now starts your work time at ${time(state.resumeFrom)}, when you came back.`;
}

async function answer(choice) {
  const buttons = document.querySelectorAll("button");
  for (const b of buttons) b.disabled = true;
  const result = await window.hclm.invoke("welcome:answer", choice);
  if (!result.ok) $("error").textContent = result.error || "Something went wrong";
  for (const b of buttons) b.disabled = false;
}

window.hclm.onState(render);
window.hclm.invoke("state:get").then(render);
setInterval(() => window.hclm.invoke("state:get").then(render), 30000);
$("end").addEventListener("click", () => answer("end"));
$("still").addEventListener("click", () => answer("still"));
$("day").addEventListener("click", () => answer("day"));
