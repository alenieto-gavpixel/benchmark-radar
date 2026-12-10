<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Cómo trabajar en este repo
- Nunca ejecutar llamadas reales a Firecrawl o Claude (map, scrape, propuestas, extracción) sin permiso explícito del usuario, porque gastan créditos. Para verificar, usar lint, build y pruebas sin red.
- Cada bug corregido debe incluir una prueba automática que lo cubra.
- No abrir el navegador ni interactuar con aplicaciones locales sin permiso explícito del usuario. Benchmark Radar puede correr en otro puerto distinto de 3000; nunca interactuar con aplicaciones de otros proyectos.
