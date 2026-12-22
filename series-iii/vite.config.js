import { resolve } from "node:path"
import { defineConfig } from "vite"
import wasm from "vite-plugin-wasm"
import { pieces } from "./src/pieces.js"

const root = import.meta.dirname

// Where the site is served from. It is "/" by itself, and "/series-iii/" when
// it is built as part of the whole Kinetic States site.
const base = process.env.KS_BASE || "/"
const internal = new RegExp(`href="/(?=("|(${pieces.map((p) => p.slug).join("|")})/"))`, "g")

// Every page carries the same top bar. It is written once here and placed
// wherever a page has <!--bar-->, with the current study marked.
function bar(path) {
  const here = pieces.find((p) => path.startsWith(`/${p.slug}/`))
  const links = pieces
    .map((p) => {
      const current = p === here ? ' aria-current="page"' : ""
      return `<li><a class="bar-link" href="${base}${p.slug}/"${current}><span class="code">${p.code}</span> ${p.name}</a></li>`
    })
    .join("\n        ")
  const index = here ? "" : ' aria-current="page"'
  return `<header class="bar">
    <a class="brand" href="${base}">Kinetic States</a>
    <nav class="bar-nav" aria-label="Studies">
      <button type="button" class="bar-menu" id="menu" aria-expanded="false" aria-controls="studies">Studies</button>
      <ul id="studies">
        ${links}
        <li><a class="bar-link" href="${base}"${index}>Index</a></li>
      </ul>
    </nav>
  </header>`
}

export default defineConfig({
  base,
  plugins: [
    wasm(),
    {
      name: "shared-bar",
      transformIndexHtml: {
        order: "pre",
        handler: (html, ctx) => html.replace("<!--bar-->", bar(ctx.path)).replace(internal, `href="${base}`),
      },
    },
  ],
  build: {
    target: "esnext",
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: { manualChunks: { three: ["three"] } },
      input: {
        index: resolve(root, "index.html"),
        ...Object.fromEntries(pieces.map((p) => [p.slug, resolve(root, p.slug, "index.html")])),
      },
    },
  },
})
