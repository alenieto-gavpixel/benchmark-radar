# Radar de competencia

Aplicacion web generica para comparar competidores con informacion publica y fuentes trazables.

## Desarrollo local

Requisitos:
- Node.js 22 o superior
- Claves opcionales de Anthropic y Firecrawl para ejecutar integraciones reales

```powershell
Copy-Item .env.example .env.local
npm install
npm test
npm run lint
npm run build
npm run dev
```

Abre http://localhost:3000.
`npm test` ejecuta pruebas locales con respuestas simuladas; no llama a Claude
ni a Firecrawl.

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
| `APP_PASSWORD` | Contraseña de acceso a la app |
| `GUEST_PASSWORD` | Contraseña opcional para el acceso de invitado |
| `GUEST_DAILY_AI_LIMIT` | Llamadas diarias a Claude para invitados (por defecto 20) |
| `GUEST_DAILY_PAGE_LIMIT` | Páginas leídas diariamente con Firecrawl para invitados (por defecto 40) |
| `SESSION_SECRET` | Clave aleatoria para firmar las sesiones (mínimo 32 caracteres) |

Las claves nunca llegan al navegador ni se guardan en el repositorio.
La aplicación falla cerrada si falta `APP_PASSWORD` o `SESSION_SECRET`, o si
`SESSION_SECRET` tiene menos de 32 caracteres. Para generar una clave local,
ejecuta:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copia el resultado en `SESSION_SECRET` de `.env.local`; no lo compartas ni lo
subas al repositorio. La pantalla de ingreso admite español e inglés. La sesión
dura 7 días y se guarda en una cookie firmada, `httpOnly`, `sameSite=strict` y
`secure` en producción. Tras cinco contraseñas incorrectas desde una misma
dirección, el ingreso se bloquea durante 15 minutos. El contador guarda una
huella de la dirección, no la IP en claro.

Si `GUEST_PASSWORD` está configurada, permite entrar como invitado. Si se
cambia o elimina, las sesiones de invitado existentes dejan de ser válidas.
Usa contraseñas distintas para dueña e invitado: si coinciden, prevalece el rol
de dueña. La dueña puede eliminar cualquier proyecto; el invitado solo puede
eliminar proyectos creados por el rol invitado. Los proyectos anteriores a esta
función se atribuyen a la dueña.

Los límites se reinician a medianoche en `America/Bogota`. Los valores vacíos o
ausentes usan los predeterminados; configura enteros no negativos para cambiarlos.
Cada llamada a Claude del invitado cuenta, incluidos los reintentos. Las páginas
leídas o refrescadas con Firecrawl cuentan; las servidas desde caché no. Las
lecturas se contabilizan al iniciarlas, incluso si luego fallan.
La interfaz muestra los cupos restantes junto a «Cerrar sesión». En desarrollo
el arranque informa únicamente la longitud de las contraseñas cargadas.

En local, puedes restablecer el contador de intentos fallidos con
`npm run reset-login-attempts`.

En EasyPanel, mantén la app detrás del proxy y no expongas directamente el
puerto de Next.js. Configura el proxy para establecer o reemplazar
`X-Forwarded-For`; en producción el servidor usa su primer valor solo para el
límite de intentos, nunca para autorizar el acceso. En desarrollo local Next.js
provee la dirección de la conexión directa cuando no se envía esa cabecera.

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
Se excluyen rutas de acceso, cuenta, legales y empleo. Después de leer, se avisa
si una página tiene poco contenido o parece ser un muro de cookies.

El mapeo y el scrape usan `FIRECRAWL_API_KEY`; las propuestas usan
`ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL`. Estas llamadas ocurren solo en rutas del
servidor.

## Parte 3: extracción y matriz

Los prompts de selección, extracción y hallazgos usan identificadores estables
para competidores y aspectos. El servidor traduce esos identificadores a nombres
canónicos antes de guardar o mostrar los resultados; también reconoce respuestas
antiguas con diferencias de mayúsculas, tildes o espacios.

La extracción usa únicamente el cuerpo de las páginas guardadas, excluyendo el
título inicial y los metadatos. Si una respuesta se corta por longitud, se
reintenta una vez. Los resultados válidos se guardan aunque otras celdas falten o
no pasen la validación; estas se conservan con su motivo y se cuentan para
revisión. También se puede extraer o re-extraer un único competidor; esa acción
solo reemplaza sus celdas.

El servidor registra en sus logs `stop_reason`, tokens, errores de parseo y
validaciones fallidas por paso. No registra claves de servicio ni contenido
completo de las páginas.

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
Antes de generar, la interfaz informa que puede requerir hasta 2 análisis con IA.
Los hallazgos, brechas y oportunidades citan celdas por sus identificadores; el
servidor valida las referencias contra la matriz y muestra los nombres.
Las citas a celdas **Parcial** se señalan explícitamente. Una celda **No
encontrado** solo puede respaldar que el dato no aparece en las páginas
revisadas; no que el competidor carezca de esa capacidad. Si parte de la
respuesta no pasa la validación, se guardan los elementos válidos y los demás
quedan listados con su motivo y conteo.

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

SQLite y las páginas guardadas se guardan en `DATA_DIR/radar.db`. En local,
`DATA_DIR` por defecto es `./data`; el contenedor configura `DATA_DIR=/data`.

## Despliegue en EasyPanel

1. Crea una aplicación desde este repositorio de GitHub y selecciona construir
   con el `Dockerfile` de la raíz.
2. Configura estas variables en EasyPanel (no las agregues al repositorio ni a
   la imagen):
   - `ANTHROPIC_API_KEY`
   - `ANTHROPIC_MODEL`
   - `FIRECRAWL_API_KEY`
   - `APP_PASSWORD`
   - `GUEST_PASSWORD` (opcional)
   - `GUEST_DAILY_AI_LIMIT` (opcional; predeterminado: 20)
   - `GUEST_DAILY_PAGE_LIMIT` (opcional; predeterminado: 40)
   - `SESSION_SECRET` (clave aleatoria de al menos 32 caracteres)
3. Agrega un volumen persistente montado en `/data`. La imagen ejecuta la app
   como usuario `node` (UID 1000) y prepara esa carpeta para escritura; asegura
   que el volumen también permita escribir a ese usuario.
4. Configura el puerto interno `3000`. El contenedor escucha en `0.0.0.0`; si
   defines `PORT`, el servidor usa ese puerto.
5. Asigna tu dominio a la aplicación y habilita HTTPS en EasyPanel. Para la
   comprobación de disponibilidad, usa `GET /api/health`.

El contexto de Docker excluye los archivos `.env*` y la carpeta de datos. Las
claves se inyectan solo en tiempo de ejecución mediante las variables de
EasyPanel.

## Scripts

```powershell
npm run dev
npm run lint
npm run build
npm start
```
