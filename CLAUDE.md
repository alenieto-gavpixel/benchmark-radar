# Radar de competencia

## Qué es
Una app web genérica que sirve para **cualquier producto**. Primero recoge el contexto con una entrevista guiada. Después investiga entre 3 y 4 competidores en sus sitios públicos y arma una **matriz comparativa en la que cada dato lleva la URL de donde salió**.

No está atada a ninguna industria. Lo que cambia de un producto a otro son las respuestas de la entrevista; el código es el mismo.

## Principios (no negociables)
1. **Trazabilidad.** Cada celda de la matriz lleva: valor, URL fuente y una frase textual corta como evidencia. Si no hay fuente, la celda dice **"No encontrado"**. Nunca se infieren ni se estiman datos, sobre todo los precios.
2. **Genérico.** No se hardcodea ningún producto, industria ni competidor. Las dimensiones de comparación salen del brief de cada proyecto.
3. **El usuario decide.** La app propone (repreguntas, dimensiones, páginas a leer) y el usuario confirma o edita antes de cada paso costoso.
4. **Caché.** El markdown que trae Firecrawl se guarda. No se vuelve a scrapear una página ya guardada salvo que el usuario pida "refrescar".
5. **Secretos solo en variables de entorno.** Las claves nunca van en el repo ni llegan al navegador. `.env.local` (y cualquier `.env*` con valores) va en `.gitignore`; `.env.example` se sube sin secretos.
6. **Una pregunta manda.** Sin pregunta de investigación no se avanza. Las dimensiones y los hallazgos salen de ella.
7. **Fecha en cada dato.** Cada matriz muestra cuándo se leyeron las páginas, porque la información pública cambia.
8. **Solo información pública.** El radar no recibe ni procesa datos internos de la empresa que lo usa (ventas, transacciones, clientes, tickets).
9. **Los datos de la app no se suben.** La carpeta `/data` (base SQLite y caché de Firecrawl) va en `.gitignore`.
10. **Acceso y costos.** Hay dos roles: dueña con `APP_PASSWORD` e invitado con `GUEST_PASSWORD`. El invitado tiene límites diarios de análisis con IA y páginas configurados con `GUEST_DAILY_AI_LIMIT` y `GUEST_DAILY_PAGE_LIMIT`, en la zona `America/Bogota`, y no puede borrar proyectos ajenos. Los permisos y límites se validan siempre en el servidor.

## Flujo

### 1. Entrevista de contexto (intake)
Preguntas base:
- ¿Qué producto es y qué problema resuelve?
- ¿Para quién es? (segmento, tamaño de cliente, país o mercado)
- **¿Qué decisión quieres tomar con este benchmark?** (pregunta de investigación; es obligatoria)
- ¿Cuál es tu propuesta de valor actual? ¿Y tu precio, si aplica?
- ¿Qué competidores conoces? (opcional: nombre y sitio web; si no los conoce, se sugieren)
- ¿Qué aspectos quieres comparar? (si no lo sabe, la app propone)
- Restricciones: idioma, mercado, tipo de competidor (directo, alternativo o sustituto)

**Repreguntas inteligentes:** Claude evalúa las respuestas y hace hasta 3 rondas de repreguntas solo cuando falta algo crítico o hay una ambigüedad. Ejemplos: "¿B2B o B2C?", "¿comparas contra competidores directos o contra alternativas?", "¿la pregunta de investigación es sobre precio, funcionalidades o posicionamiento?". Si una respuesta ya es clara, no repregunta.

**Salida:** un **brief de investigación** (JSON más una vista legible) con el producto, el segmento, el mercado, la pregunta de investigación y las dimensiones a comparar. El usuario lo aprueba o lo edita.

### 2. Competidores
Tras aprobar el plan, el usuario puede confirmar un análisis con Claude y hasta cinco búsquedas mediante la herramienta `web_search` de Anthropic. La búsqueda web debe estar habilitada en la consola de Anthropic de la organización; puede generar costos adicionales. Claude busca entre 6 y 8 candidatos cuando existan suficientes fuentes, con consultas variadas y una mezcla de líderes, alternativas y nichos relevantes. Cada candidato incluye nombre, URL oficial, motivo, tipo directo o indirecto y URL de la fuente; una misma fuente puede respaldar varios candidatos.

El servidor valida que la fuente aparezca en los resultados o citas de esa llamada, que el sitio oficial sea público y responda, y que no haya duplicados por nombre o dominio, incluidos los de la entrevista. Acepta IPv4 e IPv6 públicas y bloquea direcciones privadas o locales. La interfaz muestra el motivo de cada descarte. Los competidores opcionales de la entrevista aparecen primero y se identifican como «Tuyo»; si no se indican, se muestran solo sugerencias. El usuario elige y confirma entre 3 y 4 antes de guardar. Para invitados, la acción consume un análisis con IA y ninguna página. Firecrawl no se usa para sugerir competidores, solo para mapear y leer páginas.

### 3. Recolección (Firecrawl)
- `map` del sitio de cada competidor para obtener su lista de URLs.
- Claude elige las páginas relevantes según las dimensiones del brief (precios, producto, funcionalidades, docs, FAQ), con un máximo de 5 por competidor. El usuario puede ajustar la selección.
- `scrape` en markdown y guardado en caché.

### 4. Extracción (Claude)
Para cada competidor y cada dimensión, Claude devuelve:
`{ valor, sourceUrl, evidencia, estado: "encontrado" | "parcial" | "no_encontrado" }`

### 5. Matriz e insights
- Una tabla con los competidores en filas y las dimensiones en columnas; cada celda lleva su link a la fuente.
- Debajo, los hallazgos que **responden a la pregunta de investigación**, las brechas y oportunidades para el producto propio, y la lista de datos "No encontrado" para validar a mano.

### 6. Exportar
En Markdown, CSV y Excel. Excel incluye las hojas Resumen, Comparativo, Hallazgos, Brechas, Oportunidades, Por validar y Detalle.

## Dimensiones
- **Siempre:** propuesta de valor, segmento objetivo, funcionalidades clave, precios y planes.
- **Variables:** las que salgan del brief (ej.: integraciones, tiempos de servicio, seguridad, soporte, canales).

## Reglas para los prompts de Claude
- En la extracción, responder **solo** con lo que está en el markdown entregado. En las sugerencias, usar resultados o citas de la búsqueda de esa llamada. No usar conocimiento previo sobre el competidor.
- Citar la URL exacta de la página y una frase textual corta (menos de 20 palabras) como evidencia.
- Precios: registrarlos solo si aparecen explícitos, con moneda y periodicidad. Si la página dice "contactar a ventas", se registra tal cual.
- Si el dato no aparece: `"No encontrado"`.
- Las salidas son estructuradas (tool use / JSON schema) y se validan con zod antes de guardarlas.
- El idioma de salida es el del brief.

## Arquitectura
- **Next.js (App Router) + TypeScript.** Las llamadas a Claude y a Firecrawl van solo en las rutas del servidor.
- **SDKs:** `@anthropic-ai/sdk` y `@mendable/firecrawl-js`.
- **Persistencia:** SQLite (`better-sqlite3`) en `/data`.
- **Deploy:** un `Dockerfile` para EasyPanel con un volumen persistente montado en `/data`.
- **Acceso:** contraseña de dueña (`APP_PASSWORD`) y acceso opcional de invitado (`GUEST_PASSWORD`), con permisos y límites validados en el servidor.
- **Investigación:** los prompts y respuestas de selección, extracción y hallazgos usan identificadores estables `dim_*` y `comp_*`. La validación de la investigación debe pasar por el módulo compartido `src/lib/research-validation.ts`.
- **Progreso:** la consulta que lista proyectos devuelve la etapa actual para la barra del dashboard: entrevista, plan, competidores, páginas, matriz o insights. Insights indica matriz completa, no necesariamente hallazgos generados.
- **Diseño:** los tokens y estilos compartidos están en `src/app/globals.css`; Geist se carga con `next/font` en `src/app/layout.tsx`. El login es oscuro con panel de vidrio y el interior es claro y cálido. Los cambios exclusivamente visuales no deben modificar `src/app/api`, `src/lib` ni validaciones.

## Variables de entorno
```
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=
FIRECRAWL_API_KEY=
APP_PASSWORD=
SESSION_SECRET=
GUEST_PASSWORD=
GUEST_DAILY_AI_LIMIT=
GUEST_DAILY_PAGE_LIMIT=
```

Para orientar el presupuesto de unos dos proyectos diarios se recomiendan `GUEST_DAILY_AI_LIMIT=30` y `GUEST_DAILY_PAGE_LIMIT=40`. El consumo real varía; si no se configuran, los valores predeterminados son 20 y 40, respectivamente.

## Modelo de datos
- `Project { id, name, createdAt }`
- `Brief { projectId, product, problem, segment, market, researchQuestion, ownValueProp, ownPricing, dimensions[], qa[] }`
- `Competitor { id, projectId, name, website }`
- `Page { id, competitorId, url, markdown, fetchedAt }`
- `Cell { competitorId, dimension, value, sourceUrl, evidence, status }`
- `Insights { projectId, findings[], gaps[], opportunities[] }`

## Alcance
- **v1 (nivel base):** intake con repreguntas → brief → sugerencia y selección de competidores → Firecrawl con caché → matriz con fuentes → insights → exportar en Markdown, CSV y Excel → proyectos guardados, editables y eliminables → deploy en EasyPanel + repo en GitHub sin credenciales. Incluye interfaz ES/EN, acceso con contraseña y acceso de invitado.
- **v2 (extra):**
  - Conectar con el caso "Voz del cliente", para que los insights crucen lo que piden los clientes con lo que ofrece la competencia.
  - Monitoreo semanal con n8n de los sitios ya cargados, avisando en Teams/Slack solo lo que cambió.
  - Plantillas de dimensiones por tipo de producto (fintech, SaaS B2B, etc.), reutilizando briefs anteriores.
- **Fuera de alcance:**
  - Datos internos de la empresa que usa la app.
  - Páginas con login.
  - Precios negociados o no publicados (si dice "contactar a ventas", se registra así y no se estima).
  - Probar la experiencia real dentro de los productos de la competencia.
  - Cuentas multiusuario y roles adicionales.
  - Reemplazar el discovery con clientes: el benchmark lo complementa.

## Caso de prueba
Para probar la app de punta a punta se usa un producto real, ingresado como respuestas de la entrevista (nunca en el código ni en el repo). Ejemplo de tipo de producto: una plataforma B2B de dispersión de pagos en Colombia, comparada contra 3 o 4 competidores con sitios públicos.

## Criterios de éxito
- 100 % de las celdas con URL y evidencia, o "No encontrado".
- 0 datos inventados en una revisión manual por muestra.
- Funciona con dos productos muy distintos (uno fintech y uno no fintech) sin tocar código.
- Los hallazgos responden la pregunta de investigación.
- Ninguna clave en el repo.
- Recargar un proyecto no vuelve a llamar a Firecrawl.

## Cómo trabajar en este repo
- Empezar siempre en **modo plan**: proponer el plan y esperar aprobación antes de escribir código.
- Nunca ejecutar llamadas reales a Firecrawl o Claude (map, scrape, propuestas, extracción) sin permiso explícito del usuario, porque gastan créditos. Para verificar, usar lint, build y pruebas sin red.
- Las pruebas deben ejecutarse con la red bloqueada y usar mocks; nunca deben hacer solicitudes reales, ni siquiera con claves ficticias. `npm test` no bloquea la red por sí solo.
- Nunca ejecutar `npm run build` mientras `npm run dev` use la misma carpeta del proyecto: comparten `.next`. Si aparecen errores de hidratación o **Internal Server Error** tras cambios, detener la app de este repositorio, borrar su `.next` y reiniciarla, previa autorización para interactuar con la app y borrar la carpeta.
- No abrir el navegador ni interactuar con aplicaciones locales sin permiso explícito. Benchmark Radar puede correr en un puerto distinto de 3000; nunca interactuar con aplicaciones de otros proyectos.
- Nunca leer, mostrar ni registrar el contenido de `.env.local` ni valores de variables secretas.
- En Windows con PowerShell, usar `npm.cmd` y `npx.cmd` si hay errores de permisos de scripts.
- Para desbloquear el ingreso en local, ejecutar `npm run reset-login-attempts`.
- Cada bug corregido debe incluir una prueba automática que lo cubra.
- Hacer commits pequeños por paso del flujo.
- Mantener un README con setup local, variables de entorno y pasos de deploy en EasyPanel.
- Antes de construir, probar Firecrawl a mano con los sitios del caso de prueba solo después de obtener permiso explícito del usuario.
- Antes de desplegar, probar de punta a punta con dos productos distintos: uno fintech y uno no fintech.