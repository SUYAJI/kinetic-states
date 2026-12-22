// Adds Series II and Series III to the built Series I site, so one deployment
// serves all three : / , /series-ii/ and /series-iii/ .
// Run after `vite build`, which writes Series I to dist/.
import { execSync } from "node:child_process";
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (command, env = {}) =>
  execSync(command, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });

// Series II is already built, so it is copied as it is.
cpSync(`${root}series-ii`, `${root}dist/series-ii`, { recursive: true });

// Series III is built from source into its own folder of the same site.
run("npm ci --prefix series-iii");
run(
  "npm run build --prefix series-iii -- --outDir ../dist/series-iii --emptyOutDir",
  { KS_BASE: "/series-iii/" },
);
