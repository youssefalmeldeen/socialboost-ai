// Bundles the interface into the Android assets folder: esbuild for code, Tailwind's own compiler for styles.
import { build } from "esbuild";
import { compile } from "tailwindcss";
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), src = join(here, "src"), require = createRequire(import.meta.url);
const out = process.env.OUT || join(here, "../app/src/main/assets/www");
mkdirSync(out, { recursive: true });
await build({ entryPoints: [process.env.ENTRY || join(src, "App.tsx")], bundle: true, minify: !process.env.ENTRY, outfile: join(out, "app.js"), format: "iife", globalName: process.env.ENTRY ? "T" : undefined, jsx: "transform", target: "chrome87", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".json": "json" }, legalComments: "none", logLevel: "warning" });
const css = await compile(readFileSync(join(src, "styles.css"), "utf8"), {
  base: src,
  loadStylesheet: async (id) => { const path = require.resolve(id === "tailwindcss" ? "tailwindcss/index.css" : id); return { path, base: dirname(path), content: readFileSync(path, "utf8") }; },
});
const words = new Set(readdirSync(src).filter((f) => f.endsWith(".tsx")).flatMap((f) => readFileSync(join(src, f), "utf8").match(/[^\s"'`{}<>=;]+/g) || []));
writeFileSync(join(out, "app.css"), css.build([...words]));
copyFileSync(join(here, "index.html"), join(out, "index.html"));
console.log("Built to", out);
