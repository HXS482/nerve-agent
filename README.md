# Nerve

LLM agent desktop app. Electron main process + preload bridge + React renderer,
built with electron-vite and TypeScript.

## Requirements

- Node.js 22+ (the Electron runtime ships its own Node)
- npm 10+
- Windows (the window shell uses DWM acrylic APIs; macOS/Linux are untested)

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Electron app with HMR |
| `npm run build` | Bundles main / preload / renderer into `out/` |
| `npm run package` | Build + electron-builder installer into `release/` |
| `npm run typecheck` | `tsc -b` over `tsconfig.node.json` + `tsconfig.web.json` |
| `npm test` | Vitest over `src/**/*.test.ts`, run on Electron's Node |
| `npm run restore:native` | Re-download `better-sqlite3`'s Electron-ABI prebuilt |

`better-sqlite3` is compiled against Electron's ABI, so tests must run under
Electron's Node (`ELECTRON_RUN_AS_NODE=1`). `scripts/run-vitest.cjs` does that
wrapping for you; plain `npx vitest` fails in every sqlite-backed suite.

OpenSSL/ABI note: `npm run rebuild` and `electron-builder` both run node-gyp,
which needs MSVC. Without it they fail *after* deleting
`node_modules/better-sqlite3/build/`, breaking the app and every sqlite test.
`npm run restore:native` puts the official prebuilt back (no compiler needed);
it also falls back to the Windows certificate store when a local proxy's root CA
isn't in Node's bundle.

## Layout

```
src/main       Electron main process: agent core, IPC, gateway, stores, tools
src/preload    contextBridge API exposed as window.claude
src/renderer   React UI (components, hooks, stores, styles)
src/shared     Types and constants shared by main / preload / renderer
src/vendor     Vendored TencentDB memory engine
packages/      Publishable packages (plugin-sdk)
docs/          Design notes and implementation plans
resources/     App icons and packaged assets
scripts/       Repo tooling (test runner, native-binary restore, CDP helper)
```

## TypeScript baseline

`tsc -b` emits declarations only, into `.cache/types`, and never into `src/`.
If `*.js` / `*.d.ts` show up next to sources again, check `outDir` first —
that is what used to litter the tree.
