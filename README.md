# Radar de competencia

Aplicacion web generica para construir benchmarks trazables entre competidores.

## Desarrollo local

Requisitos:
- Node.js 22 o superior
- Claves opcionales de Anthropic y Firecrawl para ejecutar integraciones reales

```powershell
Copy-Item .env.example .env.local
npm install
npm run dev
```

Abre http://localhost:3000.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API |
| `ANTHROPIC_MODEL` | Modelo de Claude |
| `FIRECRAWL_API_KEY` | Map y scrape de sitios |
| `APP_PASSWORD` | Proteccion simple de despliegue |

Las claves nunca llegan al navegador ni se guardan en el repositorio.

## Parte 1: proyectos y brief

La portada permite crear y listar proyectos guardados en SQLite. En cada
proyecto, completa la entrevista de contexto; la pregunta de investigación es
obligatoria. Claude puede hacer hasta tres rondas de aclaraciones y, al terminar,
presenta un brief editable para aprobar. El brief aprobado queda asociado al
proyecto y se puede revisar o editar después.

La entrevista necesita `ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL` configurados en
`.env.local`. Las llamadas a Claude se ejecutan exclusivamente en rutas del
servidor.

## Parte 2: competidores y páginas

Después de aprobar el brief, guarda entre 3 y 4 competidores con nombre y URL.
Al mapearlos, Firecrawl recibe un límite de 150 URLs por sitio; el servidor
acepta el dominio original, sus variantes con o sin `www`, sus subdominios y el
dominio canónico cuando el sitio redirige a él; las rutas de idioma o país no
alteran la validación del dominio. Descarta los demás resultados. Claude puede
proponer hasta 5 páginas por competidor usando URLs, títulos y descripciones del
map. Prioriza el idioma y mercado del brief, busca cobertura entre dimensiones
distintas y evita páginas genéricas cuando hay fuentes más específicas. La
interfaz muestra URLs recibidas/aceptadas y el motivo si no quedan URLs. El
servidor verifica que cada URL propuesta aparezca en el map y que cada dimensión
exista en el brief.

Antes de leer páginas, revisa la selección, quita propuestas o agrega URLs
manuales del mismo dominio y confirma el total. La interfaz informa el resultado
por página, los caracteres obtenidos y alerta cuando hay menos de 500. Los
markdown y sus fechas, dimensiones y URLs se guardan en SQLite. Una página
guardada se reutiliza sin llamar a Firecrawl; el botón **Refrescar selección**
fuerza una nueva lectura.

El mapeo y el scrape usan `FIRECRAWL_API_KEY`; las propuestas usan
`ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL`. Estas llamadas ocurren solo en rutas del
servidor.

## Persistencia

SQLite se guarda en `/data/radar.db`. En EasyPanel monta un volumen persistente en `/data`.

## Scripts

```powershell
npm run dev
npm run lint
npm run build
npm start
```
