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
- La consulta que lista proyectos devuelve la etapa actual para la barra del dashboard: entrevista, plan, competidores, páginas, matriz o insights. Insights indica matriz completa, no necesariamente hallazgos generados.
- Los tokens y estilos compartidos están en `src/app/globals.css`; Geist se carga con `next/font` en `src/app/layout.tsx`. El login es oscuro con panel de vidrio y el interior es claro y cálido. Los cambios exclusivamente visuales no deben modificar `src/app/api`, `src/lib` ni validaciones.

## Competidores
- Los competidores de la entrevista son opcionales; aparecen primero, se identifican como «Tuyo» y no se duplican en las sugerencias. Si no se indican, se muestran solo sugerencias.
- Tras aprobar el plan y confirmar el costo, Claude usa `web_search` de Anthropic con un máximo de cinco búsquedas. La búsqueda web debe estar habilitada en la consola de Anthropic de la organización y puede generar costos adicionales. Se buscan entre 6 y 8 candidatos cuando haya suficientes fuentes, con consultas variadas y mezcla de líderes, alternativas y nichos; una misma fuente puede respaldar varios candidatos.
- Cada candidato incluye nombre, URL oficial, motivo, tipo directo o indirecto y URL de la fuente. El servidor valida que la fuente aparezca en los resultados o citas de esa llamada, que el sitio oficial sea público y responda, y que no haya duplicados por nombre o dominio. Acepta IPv4 e IPv6 públicas y bloquea direcciones privadas o locales. La interfaz muestra el motivo de cada descarte.
- El usuario elige y confirma entre 3 y 4 antes de guardar. Para invitados, esta acción consume un análisis con IA y ninguna página. Firecrawl no se usa para sugerir competidores, solo para mapear y leer páginas.

## Límites de invitado
- Para orientar el presupuesto de unos dos proyectos diarios se recomiendan `GUEST_DAILY_AI_LIMIT=30` y `GUEST_DAILY_PAGE_LIMIT=40`. El consumo real varía; si no se configuran, los valores predeterminados son 20 y 40, respectivamente.

## Alcance
- **v1:** interfaz ES/EN, hasta 8 sugerencias de competidores basadas en resultados de búsqueda web de Anthropic con confirmación del usuario, proyectos guardados que se pueden editar y eliminar, acceso con contraseña y acceso de invitado, y exportación en Markdown, CSV y Excel. Excel incluye las hojas Resumen, Comparativo, Hallazgos, Brechas, Oportunidades, Por validar y Detalle.

## Cómo trabajar en este repo
- Empezar siempre en **modo plan**: proponer el plan y esperar aprobación antes de escribir código.
- Nunca ejecutar llamadas reales a Firecrawl o Claude (map, scrape, propuestas, extracción) sin permiso explícito del usuario, porque gastan créditos. Para verificar, usar lint, build y pruebas sin red.
- Las pruebas deben ejecutarse con la red bloqueada y usar mocks; nunca deben hacer solicitudes reales, ni siquiera con claves ficticias. `npm test` no bloquea la red por sí solo.
- Nunca ejecutar `npm run build` mientras `npm run dev` use la misma carpeta del proyecto: comparten `.next`. Si aparecen errores de hidratación o **Internal Server Error** tras cambios, detener la app de este repositorio, borrar su `.next` y reiniciarla, previa autorización para interactuar con la app y borrar la carpeta.
- Cada bug corregido debe incluir una prueba automática que lo cubra.
- No abrir el navegador ni interactuar con aplicaciones locales sin permiso explícito del usuario. Benchmark Radar puede correr en otro puerto distinto de 3000; nunca interactuar con aplicaciones de otros proyectos.
- Nunca leer, mostrar ni registrar el contenido de `.env.local` ni valores de variables secretas.
- En Windows con PowerShell, usar `npm.cmd` y `npx.cmd` si hay errores de permisos de scripts.
- Para desbloquear el ingreso en local, ejecutar `npm run reset-login-attempts`.
