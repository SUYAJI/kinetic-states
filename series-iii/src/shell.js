// What every page shares: the study menu on small screens and the panel's Info switch.

const menu = document.getElementById("menu")
const list = document.getElementById("studies")
if (menu && list) {
  const set = (open) => menu.setAttribute("aria-expanded", String(open))
  menu.addEventListener("click", () => set(menu.getAttribute("aria-expanded") !== "true"))
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
      set(false)
      menu.focus()
    }
  })
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target) && !list.contains(e.target)) set(false)
  })
}

// The panel opens with its description on wide screens. On a phone it starts
// as one row, so the study is not covered before anyone has seen it.
const info = document.getElementById("info")
const panel = document.getElementById("panel")
if (info && panel) {
  const set = (open) => {
    info.setAttribute("aria-expanded", String(open))
    info.textContent = open ? "Hide" : "Info"
    panel.classList.toggle("is-closed", !open)
  }
  set(matchMedia("(min-width: 760px) and (min-height: 560px)").matches)
  info.addEventListener("click", () => set(info.getAttribute("aria-expanded") !== "true"))
}
