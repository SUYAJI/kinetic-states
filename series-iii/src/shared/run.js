// The frame loop every study runs on, with the Pause button and the status line.

// True when the visitor has asked their system for less motion. Studies use it
// to switch off whatever they would otherwise do by themselves while idle.
export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches

const status = document.getElementById("status")
const pauseButton = document.getElementById("pause")
let paused = false
let started = false

function say(text, isError = false) {
  if (!status) return
  status.textContent = text
  status.classList.toggle("is-error", isError)
  status.classList.toggle("is-quiet", !isError && text !== "Loading")
}

// Ask for the next frame. While paused, nothing is simulated or drawn.
export function next(frame) {
  requestAnimationFrame((t) => {
    if (paused) return next(frame)
    if (!started) {
      started = true
      say("")
      document.body.classList.add("is-running")
    }
    frame(t)
  })
}

export function fail(text) {
  started = true
  say(text, true)
}

pauseButton?.addEventListener("click", () => {
  paused = !paused
  pauseButton.setAttribute("aria-pressed", String(paused))
  say(paused ? "Paused" : "")
})

const cannotStart = () => {
  if (!started) fail("This study could not start here. It needs a browser with WebGL 2 turned on.")
}
window.addEventListener("error", cannotStart)
window.addEventListener("unhandledrejection", cannotStart)
