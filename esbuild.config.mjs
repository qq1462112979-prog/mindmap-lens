import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import fs from "fs";
import path from "path";

const prod = process.argv[2] === "production";
const defaultVaultPluginDir = "e:\\总布置笔记\\.obsidian\\plugins\\mindmap-studio";
const targetPluginDir = process.env.OBSIDIAN_PLUGIN_DIR || defaultVaultPluginDir;

function syncToVault() {
  const vaultPluginsParent = path.dirname(targetPluginDir);
  if (!fs.existsSync(vaultPluginsParent)) {
    return;
  }
  fs.mkdirSync(targetPluginDir, { recursive: true });
  for (const file of ["main.js", "manifest.json", "styles.css"]) {
    if (fs.existsSync(file)) {
      fs.copyFileSync(file, path.join(targetPluginDir, file));
    }
  }
  console.log(`[mindmap-studio] Synced build artifacts to ${targetPluginDir}`);
}

const syncPlugin = {
  name: "sync-to-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length === 0) {
        syncToVault();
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
