// A pointer you can drive from the keyboard.
//
// The studies read pointer events from their canvas. While the canvas has
// focus, the arrow keys move a point across it and the same events are sent,
// so every study works the same way from a keyboard as from a mouse.
// Shift moves faster. Enter or Space presses, where a study uses a press.

// Speeds are in canvas widths a second, so they feel the same on any screen.
const SLOW = 0.22
const FAST = 2

export function keyboardPointer(canvas, { press = false } = {}) {
  const ring = document.createElement("div")
  ring.className = "key-pointer"
  ring.hidden = true
  canvas.after(ring)

  const held = new Set()
  let x = 0
  let y = 0
  let fast = false
  let last = 0
  let moving = false

  const send = (type) =>
    canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerType: "mouse", isPrimary: true, bubbles: true }))

  function place() {
    ring.style.transform = `translate(${x}px, ${y}px)`
  }

  function start() {
    const r = canvas.getBoundingClientRect()
    x = r.left + r.width / 2
    y = r.top + r.height * 0.55
    ring.hidden = false
    place()
    send("pointermove")
  }

  function tick(t) {
    if (!held.size) {
      moving = false
      return
    }
    const dt = Math.min(0.05, (t - last) / 1000)
    last = t
    const r = canvas.getBoundingClientRect()
    const d = (fast ? FAST : SLOW) * r.width * dt
    if (held.has("ArrowLeft")) x -= d
    if (held.has("ArrowRight")) x += d
    if (held.has("ArrowUp")) y -= d
    if (held.has("ArrowDown")) y += d
    x = Math.min(r.right - 2, Math.max(r.left + 2, x))
    y = Math.min(r.bottom - 2, Math.max(r.top + 2, y))
    place()
    send("pointermove")
    requestAnimationFrame(tick)
  }

  canvas.addEventListener("keydown", (e) => {
    if (e.key.startsWith("Arrow")) {
      e.preventDefault()
      if (ring.hidden) start()
      fast = e.shiftKey
      held.add(e.key)
      if (!moving) {
        moving = true
        last = performance.now()
        requestAnimationFrame(tick)
      }
    } else if (press && (e.key === "Enter" || e.key === " ") && !e.repeat) {
      e.preventDefault()
      if (ring.hidden) start()
      send("pointerdown")
      send("pointerup")
    }
  })
  canvas.addEventListener("keyup", (e) => {
    held.delete(e.key)
    fast = e.shiftKey
  })
  canvas.addEventListener("blur", () => {
    held.clear()
    if (!ring.hidden) {
      ring.hidden = true
      send("pointerleave")
    }
  })
  // A real pointer takes over from the keyboard one.
  canvas.addEventListener("pointermove", (e) => {
    if (e.isTrusted) ring.hidden = true
  })
}
