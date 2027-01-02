# Jarvis dashboard foundation

- Codename: 2026-12-slate-heron
- Status: ready
- Target: jarvis-core-dashboard (`~/projects/agents-infra/repos/jarvis-core-dashboard`, empty repo, no commits yet)
- Based on: Cli-Proxy-API-Management-Center@98adea3111c90721ad458d7c9b547376e2829b9e (look, stack, UI kit);
  jarvis-core@4ae52d1cb30c00694c5cdd405741efa8dc98de6d (API conventions: `/v1` prefix, RFC 9457 problem details)

## Decisions

| Decision | Reason |
| --- | --- |
| Start a fresh repo and copy selected files from the reference; do not fork | The reference is ~105k lines, mostly CLIProxyAPI features; its layout imports plugin and auth-file code |
| Keep the reference stack: Bun, Vite, React 19, strict TS, react-router (hash), Zustand, SCSS Modules, Prettier and ESLint config | It is the stack the user wants; it is light and current |
| TanStack Query for server state; no axios; a small `fetch` wrapper | Replaces the reference's hand-written TTL caches, dedup and stale-response guards; polling and refetch come free |
| Plain English strings, no i18n | Personal tool; removes i18next and the locale files |
| Keep `motion` (only `motion/mini`) | `hooks/motion.ts` and `PageTransition` depend on it |
| Drop login and stored credentials | Services have no auth of their own; access is controlled by the network (LAN, Tailscale, Cloudflare) |
| Keep the reference's login loading animation as a boot screen on every page load | The user wants the animation; without login it runs on app start ([app-shell](plan/app-shell.md#boot-screen)) |
| Served by jarvis-core (`go:embed`) on the same origin as its API; jarvis-core proxies other services later | Same origin: no CORS, one thing to deploy |
| jarvis-core's build downloads a release file of this repo's `dist/` | Keeps the two repos independent; no submodule |
| Multi-file build with relative asset paths (`base: './'`), hash routing; no single-file plugin | Works under any mount path chosen by jarvis-core; single file is not needed when embedding |
| Keep the MIT notice of the reference for copied files | The reference is MIT (Router-For.ME) |

## Architecture

```
features/<page>  ──►  services/api (fetch wrapper + queryOptions per resource)  ──►  same-origin /v1/...
     │                         ▲
     ▼                         │ QueryClient (TanStack Query)
components/{ui,charts,common}  │
     ▲                         │
components/layout (shell) ─────┘ header refresh invalidates active queries
stores/: theme, notifications, confirmation only (client state)
styles/: tokens and global styles; variables.scss injected into every SCSS module
```

| Module | Question it answers | Plan | Status |
| --- | --- | --- | --- |
| foundation | How is the repo built, checked and run? | [plan/foundation.md](plan/foundation.md) | ready |
| theme-and-ui | What does it look like and which building blocks do pages use? | [plan/theme-and-ui.md](plan/theme-and-ui.md) | ready |
| app-shell | How does the user move around the app? | [plan/app-shell.md](plan/app-shell.md) | ready |
| api-client | How does a page get data from a backend? | [plan/api-client.md](plan/api-client.md) | ready |

Source layout:

```
src/
  main.tsx  App.tsx  vite-env.d.ts
  router/          routes.tsx
  components/
    ui/            generic primitives (Button, Modal, Sheet, Tooltip, ...)
    charts/        SVG charts (Sparkline, Meter, ThroughputChart, LiveWire, curve.ts)
    common/        NotificationContainer, ConfirmationModal, PageTransition
    layout/        MainLayout, Sidebar, Header
  features/<name>/ page, components, hooks, logic of one feature
  hooks/  services/api/  stores/  styles/  types/  utils/
tests/             *.test.ts (bun:test)
```

## Open questions

- None.
