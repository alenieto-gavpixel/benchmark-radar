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

## Persistencia

SQLite se guarda en `/data/radar.db`. En EasyPanel monta un volumen persistente en `/data`.

## Scripts

```powershell
npm run dev
npm run lint
npm run build
npm start
```
