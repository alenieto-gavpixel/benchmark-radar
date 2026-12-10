<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Principios (no negociables)
- **Acceso y costos.** Hay dos roles: dueña con `APP_PASSWORD` e invitado con `GUEST_PASSWORD`. El invitado tiene límites diarios de análisis con IA y páginas configurados con `GUEST_DAILY_AI_LIMIT` y `GUEST_DAILY_PAGE_LIMIT`, en la zona `America/Bogota`, y no puede borrar proyectos ajenos. Sugerir competidores consume un análisis con IA, no páginas, y usa hasta cinco búsquedas web de Anthropic. Los permisos y límites se validan siempre en el servidor.

## Arquitectura
- Los prompts y respuestas de selección, extracción y hallazgos usan identificadores estables `dim_*` y `comp_*`. La validación de la investigación debe pasar por el módulo compartido `src/lib/research-validation.ts`.

## Alcance
- **v1:** interfaz ES/EN, hasta 8 sugerencias de competidores basadas en resultados de búsqueda web de Anthropic con confirmación del usuario, proyectos guardados que se pueden editar y eliminar, acceso con contraseña y acceso de invitado, y exportación en Markdown, CSV y Excel. Excel incluye las hojas Resumen, Comparativo, Hallazgos, Brechas, Oportunidades, Por validar y Detalle.

## Cómo trabajar en este repo
- Nunca ejecutar llamadas reales a Firecrawl o Claude (map, scrape, propuestas, extracción) sin permiso explícito del usuario, porque gastan créditos. Para verificar, usar lint, build y pruebas sin red.
- Cada bug corregido debe incluir una prueba automática que lo cubra.
- No abrir el navegador ni interactuar con aplicaciones locales sin permiso explícito del usuario. Benchmark Radar puede correr en otro puerto distinto de 3000; nunca interactuar con aplicaciones de otros proyectos.
- Nunca leer, mostrar ni registrar el contenido de `.env.local` ni valores de variables secretas.
- En Windows con PowerShell, usar `npm.cmd` y `npx.cmd` si hay errores de permisos de scripts.
- Para desbloquear el ingreso en local, ejecutar `npm run reset-login-attempts`.
