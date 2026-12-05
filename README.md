# Radar de competencia

Aplicacion web generica para comparar competidores con informacion publica y fuentes trazables.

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

La interfaz permite cambiar entre español e inglés desde el selector superior;
la elección se conserva en una cookie. El idioma de la investigación se elige
al iniciar la entrevista y se usa para el plan de investigación, la matriz y los
hallazgos. Si cambias el idioma de la interfaz, el contenido ya generado
conserva su idioma original; volver a analizarlo puede usar análisis con IA y
generar un costo. Puedes editar el nombre de un proyecto desde su tarjeta o
dentro del proyecto, y eliminarlo con sus datos asociados desde cualquiera de
esos lugares.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API |
| `ANTHROPIC_MODEL` | Modelo de Claude |
| `FIRECRAWL_API_KEY` | Map y scrape de sitios |
| `APP_PASSWORD` | Proteccion simple de despliegue |

Las claves nunca llegan al navegador ni se guardan en el repositorio.

## Parte 1: proyectos y plan de investigación

La portada permite crear y listar proyectos guardados en SQLite. En cada
proyecto, completa la entrevista de contexto; la pregunta de investigación es
obligatoria. Claude puede hacer hasta tres rondas de aclaraciones y, al terminar,
presenta un plan de investigación editable para aprobar. El plan aprobado queda
asociado al proyecto y se puede revisar o editar después.

La entrevista necesita `ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL` configurados en
`.env.local`. Las llamadas a Claude se ejecutan exclusivamente en rutas del
servidor.

## Parte 2: competidores y páginas

Después de aprobar el plan, guarda entre 3 y 4 competidores con nombre y URL.
Al mapearlos, Firecrawl recibe un límite de 150 URLs por sitio; el servidor
acepta el dominio original, sus variantes con o sin `www`, sus subdominios y el
dominio canónico cuando el sitio redirige a él; las rutas de idioma o país no
alteran la validación del dominio. Descarta los demás resultados. Claude puede
proponer hasta 5 páginas por competidor usando URLs, títulos y descripciones del
map. Prioriza el idioma y mercado del plan, busca cobertura entre dimensiones
distintas y evita páginas genéricas cuando hay fuentes más específicas. La
interfaz muestra URLs recibidas/aceptadas y el motivo si no quedan URLs. El
servidor verifica que cada URL propuesta aparezca en el map y que cada dimensión
exista en el plan.

Antes de leer páginas, revisa la selección, quita propuestas o agrega URLs
manuales del mismo dominio y confirma el total. La interfaz informa el resultado
por página, los caracteres obtenidos y alerta cuando hay menos de 500. Los
markdown y sus fechas, dimensiones y URLs se guardan en SQLite. Una página
guardada se reutiliza sin llamar a Firecrawl; el botón **Refrescar selección**
fuerza una nueva lectura.

El mapeo y el scrape usan `FIRECRAWL_API_KEY`; las propuestas usan
`ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL`. Estas llamadas ocurren solo en rutas del
servidor.

## Parte 3: extracción y matriz

La extracción usa únicamente el cuerpo de los markdown guardados, excluyendo el
título inicial y los metadatos. Antes de ejecutarla, la interfaz muestra las
llamadas iniciales y avisa que la división por límite de salida o los reintentos
de dimensiones faltantes pueden añadir llamadas. El servidor solicita hasta
8.000 tokens de salida; si Claude responde `max_tokens`, divide las dimensiones
en grupos y registra `stop_reason`, tokens de entrada y tokens de salida de cada
llamada en el log del servidor, junto con errores al interpretar el JSON.
Compara dimensiones sin distinguir mayúsculas, tildes o espacios repetidos.
Exige todos los aspectos del plan y reintenta una sola vez únicamente los
faltantes. Si aún no llegan, la celda queda marcada como evidencia no verificada
con el motivo. También se puede extraer o re-extraer un único competidor; esa
acción solo reemplaza sus celdas.

Los resultados se guardan en SQLite y se vuelven a cargar al abrir el proyecto;
solo las acciones **Re-extraer** vuelven a llamar a Claude.

Cada celda incluye valor, estado, evidencia textual y enlace a la página leída.
El servidor verifica que la URL pertenezca a una página guardada del competidor
y que la evidencia, tras normalizar espacios y formato Markdown, aparezca en su
markdown con menos de 20 palabras. Las celdas que no pasan la validación quedan
marcadas como **Evidencia no verificada** con el motivo. Las celdas **No
encontrado** se normalizan a ese valor, sin cita ni URL específica, y enlazan las
páginas revisadas.

## Parte 4: hallazgos y exportación

La sección de hallazgos analiza la pregunta de investigación y la matriz guardada.
Antes de generar, la interfaz indica que se hará 1 análisis con IA y solicita
confirmación; técnicamente, se envía una solicitud a Claude. Cada hallazgo, brecha y oportunidad debe citar celdas por
competidor y dimensión; el servidor valida esas referencias contra la matriz.
Las citas a celdas **Parcial** se señalan explícitamente. Si la evidencia no
alcanza para responder la pregunta, el resultado lo indica en vez de forzar una
conclusión. La lista para validación manual se deriva de las celdas **No
encontrado** y **Evidencia no verificada**.

Los hallazgos se guardan en SQLite y se reutilizan al recargar. Si cambia el plan
o la matriz, se marca el resultado como desactualizado y se requiere una nueva
confirmación para generarlo. Las exportaciones usan el nombre del proyecto y la
fecha actual en el nombre del archivo. Los textos fijos de las exportaciones
siguen el idioma de la interfaz, mientras que los datos de investigación
conservan el idioma elegido para el proyecto. Markdown incluye la matriz, fuentes,
fechas, hallazgos y sus citas. CSV es una exportación simple de la matriz y lleva
BOM UTF-8. Excel se genera en el servidor a partir de los datos guardados e
incluye las hojas **Resumen**, **Comparativo**, **Hallazgos**, **Brechas**,
**Oportunidades**, **Por validar** y **Detalle**. El resumen muestra la respuesta
a la pregunta, una guía de lectura, los datos del proyecto, las fechas en hora
de Colombia y el conteo por estado. El comparativo incluye los valores y la
cobertura por competidor, con sus fuentes agrupadas por dimensión; las
evidencias y la matriz completa se conservan en **Detalle**. Las URLs revisadas
aparecen sin marcas de fecha.

## Persistencia

SQLite se guarda en `/data/radar.db`. En EasyPanel monta un volumen persistente en `/data`.

## Scripts

```powershell
npm run dev
npm run lint
npm run build
npm start
```
