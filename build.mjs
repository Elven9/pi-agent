// Bundles the extensions that import Markdown (scenario system prompts, docs) into dist/, one
// file each: dist/scenario-profile.js (scenario prompt/tools/skills), dist/subagent.js
// (subagents) and dist/agent-docs.js (--pi-agent-docs). pi loads TypeScript extensions directly
// but not `.md` imports, so the package manifest points at these bundles; the other extensions
// load from src/. The bundles are committed (pi doesn't build git packages); the release pull
// request rebuilds them.
//
// pi provides typebox and its own packages to extensions, so those stay external (bundling a
// copy would bypass pi's module mapping). yaml is bundled. Markdown imports
// (`import prompt from "./prompts/x.md"`) are inlined as strings.
//
// Source maps (linked, with embedded sources) are on by default for local debugging. Set
// PI_AGENT_SOURCEMAP=0 to omit them.
import { build } from "esbuild";
import { readFile, rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });

// The release in package.json, for src/session-version/session-version.ts (from source it reads the file).
const { version } = JSON.parse(await readFile("package.json", "utf8"));

// yaml's Node entry is CommonJS and calls require("process"); ESM bundles have no `require`.
const requireShim = 'import { createRequire as __piAgentCreateRequire } from "node:module";\nconst require = __piAgentCreateRequire(import.meta.url);';

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  sourcemap: process.env.PI_AGENT_SOURCEMAP === "0" ? false : "linked",
  legalComments: "none",
  loader: { ".md": "text" },
  logLevel: "info",
  define: { __PI_AGENT_VERSION__: JSON.stringify(version) },
};

await build({
  ...common,
  entryPoints: {
    "scenario-profile": "src/scenario-profile/index.ts",
    subagent: "src/subagent/index.ts",
    "agent-docs": "src/agent-docs/index.ts",
  },
  outdir: "dist",
  external: ["typebox", "typebox/*", "@earendil-works/*"],
  banner: { js: requireShim },
});
