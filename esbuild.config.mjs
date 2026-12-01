import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import { syncToVault } from "./scripts/sync-to-vault.mjs";

const prod = process.argv[2] === "production";

const syncPlugin = {
  name: "sync-to-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) {
        try {
          syncToVault();
        } catch (err) {
          console.warn(
            `[mindmap-studio] 跳过同步：${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
  plugins: [syncPlugin],
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}

