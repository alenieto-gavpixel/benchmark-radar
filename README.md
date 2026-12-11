# Benchmark Radar («Ojo de Detective»)

Aplicación para investigar entre tres y cuatro competidores a partir de sus
sitios públicos. Una entrevista define la pregunta de investigación y los
aspectos a comparar; la matriz resultante muestra fuentes y evidencias, y se
puede exportar en Markdown, CSV o Excel. La interfaz está disponible en español
e inglés.

## Desarrollo local

Repositorio: https://github.com/alenieto-gavpixel/benchmark-radar.

### Requisitos en Windows

- Git.
- Node.js 26 (incluye npm).
- Visual Studio Build Tools con la carga de trabajo **Desktop development with C++**.
- Python 3, necesario junto con las herramientas de C++ para compilar `better-sqlite3`.
- Acceso a la API de Anthropic y a Firecrawl. Para sugerir competidores, la
  herramienta de búsqueda web debe estar habilitada en la consola de Anthropic
  de la organización.

En PowerShell, instala las herramientas con `winget`:

```powershell
winget install --id Git.Git --exact
winget show --id OpenJS.NodeJS --exact --versions
$versionNode26 = Read-Host "Escribe una versión 26 disponible en la lista"
winget install --id OpenJS.NodeJS --exact --version $versionNode26
winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Python.Python.3.13 --exact
```

Reinicia la terminal y comprueba con `node --version` que la versión principal
sea 26. Si instalas Visual Studio Build Tools mediante su interfaz, selecciona
**Desktop development with C++**.

### Clonar e instalar

Clona el repositorio en una ruta sin espacios, por ejemplo `C:\Proyectos`:

```powershell
New-Item -ItemType Directory -Force C:\Proyectos
Set-Location C:\Proyectos
git clone https://github.com/alenieto-gavpixel/benchmark-radar.git
Set-Location C:\Proyectos\benchmark-radar
Copy-Item .env.example .env.local
npm install
```

Configura `.env.local` como se indica en **Variables de entorno**. Si npm
bloquea scripts de instalación, autoriza los de `better-sqlite3` y `esbuild`
y vuelve a compilar:

```powershell
npm install-scripts approve better-sqlite3 esbuild
npm rebuild
```

El proyecto ya incluye autorizaciones para las versiones fijadas de estas
dependencias; aprobar scripts puede modificar `package.json`.

Si PowerShell muestra un error de permisos al ejecutar `npm` o `npx`, usa
`npm.cmd` o `npx.cmd` en su lugar, por ejemplo `npm.cmd install` o
`npm.cmd run dev`.

### Ejecutar y probar

```powershell
npm run dev
```

Abre http://localhost:3000. Si ese puerto está ocupado, Next.js usa el siguiente
disponible (por ejemplo, 3001): utiliza la dirección que muestra la terminal.

Ejecuta las pruebas con la red bloqueada y respuestas simuladas, sin hacer
solicitudes reales, ni siquiera con claves ficticias. `npm test` por sí solo no
bloquea la red: configura el aislamiento antes de ejecutarlo.

```powershell
npm test
```

Para desbloquear el ingreso en local tras demasiados intentos fallidos, ejecuta
`npm run reset-login-attempts`.

No ejecutes `npm run build` mientras `npm run dev` use la misma carpeta del
proyecto: ambos comparten `.next`. Si aparecen errores de hidratación o
**Internal Server Error** tras cambios, detén la app de este repositorio,
elimina su carpeta `.next` y vuelve a iniciarla. Si un agente realiza estas
acciones, debe pedir permiso antes de detener la app o borrar la carpeta.

La interfaz permite cambiar entre español e inglés desde el selector superior;
la elección se conserva en una cookie. El idioma de la investigación se elige
al iniciar la entrevista y se usa para el plan de investigación, la matriz y los
hallazgos. Si cambias el idioma de la interfaz, el contenido ya generado
conserva su idioma original; volver a analizarlo puede usar análisis con IA y
generar un costo. Puedes editar el nombre de un proyecto desde su tarjeta o
dentro del proyecto, y eliminarlo con sus datos asociados desde cualquiera de
esos lugares.

Tras aprobar el plan puedes solicitar sugerencias de competidores. Antes de
buscar se muestra el costo máximo: un análisis con IA y hasta cinco búsquedas
web mediante la herramienta `web_search` de Anthropic, que pueden generar costos
adicionales. Claude busca entre seis y ocho candidatos cuando existan fuentes
suficientes, mediante consultas variadas y una mezcla de líderes, alternativas
populares y nichos relevantes; una misma fuente pública puede respaldar varios
candidatos. Cada sugerencia incluye nombre, URL oficial, motivo,
tipo directo o indirecto y enlace a la fuente. Se guardan solo al confirmar
entre tres y cuatro competidores. Los competidores de la entrevista son
opcionales, aparecen primero y se identifican como «Tuyo». Para invitados,
esta acción consume un análisis con IA y no descuenta páginas.

El servidor exige que la URL de la fuente aparezca en los resultados o citas de
esa llamada, comprueba que el sitio oficial sea público y responda, y elimina
duplicados por nombre o dominio, incluidos los de la entrevista. Acepta IPv4 e
IPv6 públicas y bloquea direcciones privadas o locales. Si falla la sugerencia,
la interfaz indica la etapa. El registro del servidor
incluye el estado HTTP y los detalles de respuesta disponibles, con credenciales
y encabezados sensibles ocultos. La verificación fallida de un sitio descarta
ese candidato sin detener los demás; la interfaz muestra el motivo de cada
descarte. Se aceptan respuestas que requieren autenticación o limitan el acceso,
siempre que el sitio responda. Firecrawl no interviene en las sugerencias: se
usa después para mapear sitios y leer páginas.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `ANTHROPIC_API_KEY` | Clave de API para los análisis con Claude |
| `ANTHROPIC_MODEL` | Identificador del modelo de Claude que se usará |
| `FIRECRAWL_API_KEY` | Clave de API para mapear y leer sitios con Firecrawl |
| `APP_PASSWORD` | Contraseña de acceso de la dueña |
| `SESSION_SECRET` | Clave aleatoria para firmar las sesiones (mínimo 32 caracteres) |
| `GUEST_PASSWORD` | Contraseña opcional para el acceso de invitado |
| `GUEST_DAILY_AI_LIMIT` | Llamadas diarias a Claude para invitados (por defecto 20) |
| `GUEST_DAILY_PAGE_LIMIT` | Páginas leídas diariamente con Firecrawl para invitados (por defecto 40) |

Configura estas variables en `.env.local` para desarrollo o en EasyPanel para
despliegue. Mantén las claves y contraseñas fuera del repositorio y de las
capturas de pantalla. No uses `#`, `$` ni comillas en las contraseñas para evitar
problemas de interpretación en archivos de entorno.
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

Para activar el acceso invitado, configura `GUEST_PASSWORD` en `.env.local` o
en EasyPanel y reinicia o implementa de nuevo la aplicación. Para revocarlo,
elimina esa variable y reinicia o implementa de nuevo; si solo cambias la
contraseña, revocas las sesiones existentes, pero permites nuevas entradas con
la nueva contraseña. Al cambiarla o eliminarla, las sesiones de invitado
existentes dejan de ser válidas.
Usa contraseñas distintas para dueña e invitado: si coinciden, prevalece el rol
de dueña. La dueña puede eliminar cualquier proyecto; el invitado solo puede
eliminar proyectos creados por el rol invitado. Los proyectos anteriores a esta
función se atribuyen a la dueña.

Los límites son compartidos por el acceso invitado y se reinician a medianoche
en `America/Bogota`. Un proyecto usa aproximadamente 10–14 análisis con IA,
aunque la cantidad varía según las repreguntas, competidores y reintentos.
Para orientar el presupuesto de unos dos proyectos diarios se recomienda
configurar `GUEST_DAILY_AI_LIMIT=30` y `GUEST_DAILY_PAGE_LIMIT=40`; no es una
garantía, pues el consumo real depende de las acciones realizadas. Si no se
configuran, los valores predeterminados siguen siendo 20 y 40, respectivamente.
Para ajustar los cupos, cambia `GUEST_DAILY_AI_LIMIT` y
`GUEST_DAILY_PAGE_LIMIT` en el entorno y reinicia o implementa de nuevo la
aplicación. Los valores vacíos o ausentes usan los predeterminados; configura
enteros no negativos para cambiarlos.
Cada llamada a Claude del invitado cuenta, incluidos los reintentos. Las páginas
leídas o refrescadas con Firecrawl cuentan; las servidas desde caché no. Las
lecturas se contabilizan al iniciarlas, incluso si luego fallan.
La interfaz muestra los cupos restantes junto a «Cerrar sesión». En desarrollo
el arranque informa únicamente la longitud de las contraseñas cargadas.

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

El listado de proyectos incluye la etapa actual para la barra de progreso del
dashboard: entrevista, plan, competidores, páginas, matriz o insights. La etapa
de insights indica que la matriz está completa; no implica que los hallazgos ya
se hayan generado. «En curso» cuenta los proyectos iniciados sin matriz completa.

La entrevista necesita `ANTHROPIC_API_KEY` y `ANTHROPIC_MODEL` configurados en
`.env.local`. Las llamadas a Claude se ejecutan exclusivamente en rutas del
servidor.

## Parte 2: competidores y páginas

Después de aprobar el plan, guarda entre 3 y 4 competidores con nombre y URL.
Si aún no has guardado competidores, la app precarga hasta los primeros 4 de la
respuesta opcional de la entrevista, sin usar IA, y los marca como «Tuyo».
También puedes solicitar sugerencias con fuente. Revisa los nombres y completa
las URL que falten; la lista solo se guarda al confirmar la selección.
Escribe un competidor por línea, por ejemplo `Nombre — https://ejemplo.com`;
también puedes separar nombre y URL con ` - ` o `:`. Si solo escribes la URL,
se usa el dominio como nombre provisional. Sin una URL válida, un guion sin
espacios se conserva como parte del nombre.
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
manuales del mismo dominio y confirma el total. Las propuestas, enlaces manuales,
origen y selección se guardan como borrador al modificar la revisión, y se
restauran al abrir el proyecto. El servidor registra por competidor los conteos
de URLs del mapa, descartes por dominio, formato o calidad y propuestas recibidas
y validadas; estos datos ayudan a distinguir un mapa vacío de un filtrado o una
propuesta sin resultados válidos. La interfaz informa el resultado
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

## Diseño y contribuciones visuales

Los tokens de color y los estilos compartidos están en `src/app/globals.css`;
Geist se carga con `next/font` en `src/app/layout.tsx`. El login tiene un tema
oscuro con panel de vidrio y el interior usa un tema claro cálido. En cambios
exclusivamente visuales, conserva el flujo y no modifiques `src/app/api`,
`src/lib` ni las validaciones.

## Despliegue en EasyPanel

1. Crea una aplicación con GitHub como fuente, selecciona este repositorio y
   la rama `master`. Si necesitas un token de GitHub para acceder al repositorio,
   usa uno con permisos de solo lectura y no lo guardes en el repositorio.
   Selecciona la compilación con el `Dockerfile` de la raíz.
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
   Para el uso recomendado de unos dos proyectos diarios, configura los límites
   de invitado en 30 análisis y 40 páginas; el consumo real puede variar.
3. Agrega un volumen persistente montado en `/data`. La imagen ejecuta la app
   como usuario `node` (UID 1000) y prepara esa carpeta para escritura; asegura
   que el volumen también permita escribir a ese usuario.
4. Configura el puerto interno `3000`. El contenedor escucha en `0.0.0.0`; si
   defines `PORT`, el servidor usa ese puerto.
5. Asigna tu dominio a la aplicación y habilita HTTPS en EasyPanel. Para la
   comprobación de disponibilidad, usa `GET /api/health`.
6. Para actualizar, crea un commit con los cambios revisados, haz push a la
   rama `master` y pulsa **Implementar** en EasyPanel para reconstruir y
   desplegar la aplicación.

El contexto de Docker excluye los archivos `.env*` y la carpeta de datos. Las
claves se inyectan solo en tiempo de ejecución mediante las variables de
EasyPanel.

## Scripts

```powershell
npm run dev
npm test
npm run lint
npm run build
npm start
npm run reset-login-attempts
```
