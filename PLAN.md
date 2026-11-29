# IDF Viewer: plan

> **Estado:** fases 0, 1 y 2a terminadas (2026-11-20). Siguiente: fase 2b (ver §9). Repositorio: https://github.com/AltamarMx/idf-viewer

---

## 0. Decisiones

| Tema | Decisión |
|---|---|
| Qué es | Visor de **solo lectura** de archivos de entrada de EnergyPlus (`.idf` y `.epJSON`). No edita, no simula, no exporta y no lee resultados de simulación. |
| Nombre | **IDF Viewer**. La licencia de EnergyPlus prohíbe usar "EnergyPlus" o "E+" en el nombre de un producto derivado. |
| Dirección | **https://altamarmx.github.io/idf-viewer/** (repositorio público `altamarmx/idf-viewer`) |
| Licencia | **MIT** para el código del visor. Los IDD y los ejemplos de EnergyPlus conservan su propia licencia (tipo BSD). |
| Interfaz | En **inglés**. Este documento sigue en español. |
| Versiones de EnergyPlus | **De 8.0 a 26.2** (la actual) y las que salgan después (§2) |
| Archivos | Un IDF a la vez, sin archivos complementarios (CSV, EPW) |
| Tecnología | TypeScript + Vite, publicado en GitHub Pages con GitHub Actions. Python con uv solo para herramientas de desarrollo. |
| Navegadores | Chrome, Edge, Firefox y Safari de los últimos ~3 años, con WebGL2. Internet Explorer no. |
| Privacidad | El IDF se lee en el navegador y **nunca se envía a ningún servidor** |

## 1. Restricciones y lo que implican

| Restricción | Consecuencia de diseño |
|---|---|
| GitHub Pages solo sirve archivos estáticos | La lectura del archivo, los cálculos y el 3D ocurren en el navegador. La dirección no cambia al navegar dentro del visor, porque no hay enlaces a vistas. |
| Sin servidor | El esquema de cada versión de EnergyPlus se genera de antemano como JSON y se descarga solo cuando hace falta. |
| Varias versiones de EnergyPlus | Ningún campo se lee por posición. Se resuelve por nombre con el esquema de la versión del archivo (§2). |
| Archivos grandes (miles de superficies, decenas de MB) | La lectura corre en un *Web Worker*, un proceso en segundo plano del navegador, para que la interfaz no se congele. El 3D agrupa la geometría y las tablas largas solo dibujan las filas visibles. |
| Privacidad | El IDF se lee del disco con la File API del navegador y nunca pasa por la red. No hay analítica. |

## 2. Versiones de EnergyPlus (8.0 → 26.2)

### Cómo funciona

1. **El lector de IDF es genérico.** La sintaxis no cambia entre versiones: objetos separados por `;`, campos por `,` y comentarios con `!`.
2. **Hay un esquema por versión.** El visor lee el objeto `Version` del archivo y descarga `schemas/<versión>.json`, que se genera a partir del `Energy+.idd` de esa versión. El esquema contiene nombres de campo, unidades, valores por defecto, rangos, opciones, grupos y referencias entre objetos.
3. **Respaldo.**
   - Las versiones de parche (p. ej. 9.0.1) usan el esquema de su versión menor (9.0).
   - Si no hay esquema para la versión del archivo, se usa el de la versión más cercana y se muestra un aviso.
   - Si el archivo no declara versión, se abre en *modo sin esquema*: los campos aparecen como "Field 1…N" y el 3D funciona para las clases de geometría conocidas.
4. **Sin conversión entre versiones.** Los *transition programs* de EnergyPlus quedan fuera de alcance.

### De dónde salen los 27 IDD (verificado)

| Versiones | Origen |
|---|---|
| 8.0–8.8 | Repositorio NREL/EnergyPlus en GitHub, etiqueta `v8.9.0`, carpeta `idd/` (`V8-0-0-Energy+.idd` … `V8-8-0-Energy+.idd`) |
| 8.9 | Mismo repositorio, etiqueta `v9.0.1`, archivo `idd/V8-9-0-Energy+.idd` |
| 9.0–26.2 | Tu instalación: `/Applications/EnergyPlus-26-2-0/PreProcess/IDFVersionUpdater/` |

Un script de Python (`tools/fetch_idds.py`) los reúne y otro (`tools/idd2json.py`) los convierte. Cuando salga una versión nueva de EnergyPlus, basta con instalarla y volver a correr ambos scripts. Algunos IDD antiguos traen caracteres que no son UTF-8, y el script los maneja.

**Licencia.** La de EnergyPlus permite redistribuir los IDD y los ejemplos si se conserva su aviso de copyright. Por eso se copia su `LICENSE.txt` junto a ellos.

### Limitaciones

- **El explorador genérico funciona igual en todas las versiones**, porque todo sale del esquema.
- **Las vistas especializadas (3D, horarios, cargas, ventilación) dependen de clases y campos concretos**, y algunos cambiaron entre versiones. Comparando los IDD 8.0, 9.0 y 26.2 se confirma que:
  - `WindowProperty:ShadingControl` (8.x) pasó a ser `WindowShadingControl` (9.0+);
  - la opción `Interpolate to Timestep` de los horarios pasó de `Yes/No` (8.x) a `Average/Linear/No` (9.0+);
  - el nodo externo del AFN referencia `Wind Pressure Coefficient Values` en 8.x y una curva (`Wind Pressure Coefficient Curve Name`) en 9.0+;
  - `Space` y `SpaceList` solo existen desde la 9.6.

  Cada uno de estos casos se programa y se prueba con archivos de esa versión.
- **Archivos anteriores a 8.0** se abren con el esquema 8.0 o sin esquema, con un aviso. Las vistas especializadas no están garantizadas.

---

## 3. Arquitectura

### 3.1 Recorrido de un archivo

```
 .idf / .epJSON  (disco del usuario, galería o URL)
        │  File API: lectura local, sin red
        ▼
 ┌─ Web Worker (segundo plano) ─────────────────────────────────┐
 │ 1. decodificar texto (UTF-8 o Windows-1252)                   │
 │ 2. leer objetos y campos, guardando el número de línea        │
 │ 3. leer Version → descargar schemas/<versión>.json            │
 │ 4. indexar clases, nombres y referencias entre objetos        │
 │ 5. cálculos a pedido: geometría, horarios del año, cargas,    │
 │    AFN y validaciones                                         │
 └───────────────────────────────────────────────────────────────┘
        │  resultados
        ▼
 Interfaz: explorador · 3D · gráficas · vista de texto · inspector
```

### 3.2 Estructura de carpetas

```
idf-viewer/
├── PLAN.md                  este documento
├── README.md                descripción pública (en inglés)
├── LICENSE                  MIT
├── index.html               página única del visor
├── package.json             dependencias de JavaScript
├── vite.config.ts           compilación; base = /idf-viewer/
├── pyproject.toml           herramientas de Python (uv)
├── .github/workflows/       pruebas y publicación en Pages
├── examples/                ← GALERÍA: pon aquí .idf o .epJSON
│   ├── examples.json        (opcional) título y descripción de cada ejemplo
│   └── LICENSE-EnergyPlus.txt
├── public/schemas/          esquemas generados: 8.0.json … 26.2.json + index.json
├── tools/                   Python: fetch_idds.py, idd2json.py, make_oracles.py
├── idd/                     IDD descargados (no se suben a git; se regeneran con tools/)
├── src/
│   ├── core/                lógica sin interfaz; corre en el worker y tiene pruebas
│   │   ├── parser/          IDF y epJSON → modelo
│   │   ├── schema/          carga de esquemas y resolución de versión
│   │   ├── model/           tipos e índice de referencias
│   │   ├── geometry/        vértices, reglas, áreas, normales, geometría simplificada
│   │   ├── schedules/       evaluador de horarios del año
│   │   ├── loads/           cargas internas y ocupación
│   │   ├── airflow/         AFN, ventilación e infiltración
│   │   └── validation/      revisiones y lista de problemas
│   ├── worker/              entrada del Web Worker
│   ├── features/            una carpeta por vista: explorer, viewer3d, summary,
│   │                        schedules, constructions, ventilation, problems, gallery
│   └── ui/                  componentes comunes (paneles, tablas, leyendas)
└── tests/
    ├── fixtures/            IDF pequeños y de varias versiones
    └── oracles/             valores de referencia calculados con EnergyPlus (§3.6)
```

**Cómo agregar un ejemplo a la galería:** copias el `.idf` a `examples/` y haces push. La compilación genera la lista y la publica. `examples.json` es opcional y sirve para ponerle un título bonito al ejemplo.

### 3.3 Modelo de datos y esquema

Cada objeto se guarda con su clase, sus valores tal como vienen en el archivo y su número de línea. Las clases y los nombres se comparan sin distinguir mayúsculas, igual que hace EnergyPlus.

```ts
interface IdfObject {
  id: number;          // posición en el archivo
  className: string;   // "BuildingSurface:Detailed"
  fields: string[];    // valores tal cual, sin convertir
  line: number;        // línea donde empieza el objeto
}
```

El esquema de cada versión es un JSON compacto generado a partir del IDD:

```jsonc
{
  "version": "26.2",
  "classes": {
    "zone": {
      "name": "Zone", "group": "Thermal Zones and Surfaces",
      "unique": false, "required": false,
      "extensible": null,                         // p. ej. { "size": 3, "start": 10 } para vértices
      "fields": [
        { "name": "Name", "type": "alpha", "required": true, "reference": ["ZoneNames"] },
        { "name": "Direction of Relative North", "type": "real", "units": "deg", "default": 0 }
      ]
    }
  }
}
```

Las notas largas del IDD (`\memo`, `\note`) van en un archivo aparte, `<versión>.docs.json`. Ese archivo solo se descarga cuando se muestra la ayuda de un campo.

Para leer `.epJSON` (A5), los nombres de campo se convierten con la misma regla que usa EnergyPlus para generar su esquema epJSON.

### 3.4 Librerías

| Para qué | Librería | Por qué |
|---|---|---|
| Interfaz | React + TypeScript | Es la más usada: tiene muchos componentes listos y es fácil encontrar ayuda |
| Paneles redimensionables | react-resizable-panels | Distribución en columnas que se puede ajustar |
| Tablas grandes | TanStack Table + TanStack Virtual | Miles de filas sin que la tabla se trabe |
| 3D | three.js | Estándar de WebGL |
| Gráficas | Apache ECharts | Incluye áreas apiladas, mapas de calor y gráficas polares, y sincroniza el zoom entre subpaneles (F8). Solo se descarga al abrir una gráfica. |
| Vista de texto | CodeMirror 6 | Maneja archivos de varios MB |
| Mapa | Mapa del mundo propio en SVG con Natural Earth 1:110m (dominio público) | Se cambió de Leaflet + OpenStreetMap en la fase 2c: los mosaicos de OpenStreetMap le dirían a un servidor de mapas dónde está el edificio, y el visor no envía nada del archivo. Sin conexión y sin dependencias |
| Red de flujo (L11) | Apache ECharts (gráfica `graph`) | Ya está en el proyecto. Se cambió de Cytoscape.js en la fase 3: las zonas se acomodan según su posición en planta, no automáticamente |
| Comunicación con el worker | Comlink | Simplifica el código |
| Instalable (K5) | vite-plugin-pwa | Se agrega en la última fase |
| Calidad | Vitest, Playwright, Biome | Pruebas unitarias, pruebas en navegador real y formato del código |
| Python | uv + pytest, solo biblioteca estándar | Sin dependencias extra |

Las versiones exactas se fijan al crear el proyecto.

### 3.5 Distribución de la interfaz

```
┌───────────────────────────────────────────────────────────────────────┐
│ IDF Viewer │ 5ZoneAirCooled.idf · v26.2 · 1,234 objects │ ⌘K Search │ ◐ │
├──────────────┬─────────────────────────────────────────┬──────────────┤
│ Classes      │ Summary │ 3D │ Table │ Text │ Schedules │ Inspector    │
│ Zones        │ Ventilation │ Problems                   │  fields      │
│ Schedules    │                                         │  units       │
│ Constructions│              vista activa               │  uses →      │
│ …            │                                         │  ← used by   │
└──────────────┴─────────────────────────────────────────┴──────────────┘
```

Al abrir el visor sin archivo se ven la galería y la zona para arrastrar o elegir un archivo.

### 3.6 Pruebas

- **Pruebas unitarias (Vitest)** de cada parte de `src/core/`: lector, esquemas, referencias, geometría, horarios, cargas y AFN.
- **EnergyPlus como referencia, solo en desarrollo.** El script `tools/make_oracles.py` corre tu EnergyPlus 26.2 sobre los ejemplos y guarda en `tests/oracles/` valores pequeños de referencia:
  - áreas, volúmenes y vértices de las superficies;
  - el valor hora por hora de cada horario;
  - el número de ocupantes y la potencia de iluminación y equipos de cada zona.

  Las pruebas comparan los cálculos del visor contra esos valores. El visor nunca lee resultados de simulación; EnergyPlus solo sirve para confirmar que el visor calcula igual que él.
- **Archivos de varias versiones:** se toman de la carpeta `testfiles/` del repositorio de EnergyPlus en etiquetas 8.x, 9.x y 22+. Con ellos se prueba la lectura, los nombres de campo y la geometría.
- **Prueba en navegador (Playwright):** abre el sitio compilado, carga un ejemplo y verifica que se ven el 3D y el inspector.

### 3.7 Publicación

- Con **cada push a `main`**, GitHub Actions corre las pruebas (TypeScript y Python), compila y publica en Pages.
- Con **cada pull request** se corren las pruebas y la compilación, sin publicar.
- Los esquemas y los ejemplos ya están en el repositorio, así que la compilación no necesita descargar nada de EnergyPlus.

---

## 4. Features aprobados

La fase de cada feature está en §6.

### A. Carga y lectura

- **A1 · Cargar archivo local:** arrastrar y soltar, selector de archivos o pegar texto. El navegador lee el archivo del disco y lo procesa ahí mismo, sin enviarlo a ningún servidor.
- **A2 · Lector IDF tolerante:**
  - comentarios `!` y `!-`, objetos en varias líneas, mayúsculas y minúsculas indistintas, campos vacíos y objetos extensibles (vértices);
  - guarda la línea de cada objeto y de cada campo;
  - detecta la codificación (UTF-8 o Windows-1252), porque los IDF con acentos guardados desde IDF Editor suelen venir en Windows-1252.
- **A3 · Detección de versión y esquema:** lee `Version`, descarga el esquema de esa versión y aplica los respaldos de §2.
- **A4 · Procesamiento en segundo plano:** la lectura y el índice se hacen en el Web Worker, con barra de progreso.
- **A5 · Lectura de epJSON:** abre `.epJSON` con el mismo modelo interno.
- **A6 · Abrir desde una URL:** `?url=https://…`, por ejemplo un IDF publicado en GitHub. Solo funciona si ese servidor permite CORS.
- **A7 · Galería de ejemplos:** usa la carpeta `examples/` (§3.2). Los ejemplos iniciales salen de los `ExampleFiles` de EnergyPlus 26.2, más el IDF de prueba que vas a aportar:

  | Archivo | Qué muestra |
  |---|---|
  | `1ZoneUncontrolled.idf` | Caso mínimo |
  | `4ZoneWithShading_Simple_1.idf` | Geometría simplificada |
  | `5ZoneAirCooledWithSpaces.idf` | `Space` (9.6+) |
  | `AirflowNetwork_MultiZone_House.idf` | Casa con AFN |
  | `AirflowNetwork_MultiZone_SmallOffice.idf` | Oficina con AFN |
  | `ASHRAE901_ApartmentHighRise_STD2019_Denver.idf` | Ventilación natural sin AFN, edificio alto |
  | `RefBldgMediumOfficeNew2004_Chicago.idf` | Edificio de referencia mediano |
  | `HospitalLowEnergy.idf` (4.4 MB) | Prueba de rendimiento con un archivo grande |

### B. Explorador e inspector

- **B1 · Árbol de clases:** las clases del archivo, agrupadas por grupo del IDD y con el número de objetos de cada una.
- **B2 · Inspector de objeto:** para cada campo muestra nombre, valor, unidades y valor por defecto (indicando si se está usando), y la descripción del IDD como ayuda.
- **B3 · Tabla por clase:** todos los objetos de una clase como hoja de cálculo (p. ej. todos los `Material`), con columnas que se pueden ordenar y filtrar.
- **B4 · Búsqueda global:** por nombre, clase o valor de campo, con atajo Ctrl/⌘+K.
- **B5 · Referencias cruzadas:** para cada objeto, lo que usa y lo que lo usa, y se puede navegar entre ellos (p. ej. superficie → construcción → materiales). Se basa en `\reference` y `\object-list` del IDD, así que funciona con cualquier clase.
- **B6 · Vista de texto:** el IDF original con colores de sintaxis, sincronizado con el inspector: un clic en un objeto lleva a su línea y viceversa.
- **B9 · Grafo de dependencias** *(aprobado el 2026-11-28)*: el objeto elegido al centro, lo que lo usa a la izquierda y lo que usa a la derecha, por niveles, con los objetos muy usados agrupados, las referencias rotas y los objetos sin uso marcados.

### C. Geometría 3D

- **C1 · Superficies detalladas:** `BuildingSurface:Detailed`, `FenestrationSurface:Detailed`, `Wall/RoofCeiling/Floor:Detailed` y `Shading:Site/Building/Zone:Detailed`.
- **C2 · Reglas de geometría:** respeta `GlobalGeometryRules` (vértice inicial, sentido de los vértices, coordenadas relativas o absolutas), el origen y la rotación de cada `Zone` y el `North Axis` de `Building`.
- **C3 · Navegación 3D:** orbitar, acercar y desplazar, con vistas predefinidas (planta, isométrica, fachadas N/S/E/O), indicador de norte y ejes.
- **C4 · Colorear por atributo:** por tipo de superficie, condición de frontera (C12), zona o construcción, con leyenda.
- **C5 · Selección vinculada:** un clic en una superficie la abre en el inspector, y seleccionar una zona o construcción en el explorador la resalta en 3D.
- **C6 · Geometría simplificada:** `Wall:Exterior`, `Window`, `Door`, `Roof`, `Floor:GroundContact`, `Shading:Overhang`, `Shading:Fin`, etc. Los vértices se calculan a partir del azimut, la inclinación y las dimensiones.
- **C7 · Capas y cortes:** mostrar u ocultar por zona, por nivel, sombreados o ventanas; transparencia; corte horizontal para ver el interior; vista explotada por pisos.
- **C8 · Diagnóstico visual de geometría:** normales para detectar superficies invertidas, superficies no planas o degeneradas, ventanas fuera de su muro, pares interzona inconsistentes y zonas no cerradas.
- **C9 · Elementos adicionales:** `Daylighting:ReferencePoint` y `Space` (9.6+).
- **C10 · Sol y sombras** *(cualitativo, como SketchUp; aprobado el 2026-11-28)*:
  - el sol de una fecha y hora en la ubicación de `Site:Location`, con las fórmulas de EnergyPlus;
  - sombras proyectadas sobre el modelo y sobre el suelo con *shadow mapping* de la tarjeta gráfica, la técnica de SketchUp; no se calcula la fracción soleada;
  - trayectoria solar alrededor del modelo: arcos del día 21 de cada mes y líneas de cada hora;
  - notas de cómo trata EnergyPlus esas sombras: `MinimalShadowing`, el sol promediado de `ShadowCalculation` y la ubicación del archivo de clima.
- **C12 · Visor de condiciones de frontera** *(paleta de OpenStudio/FloorspaceJS)*:
  - colorea cada superficie según su `Outside Boundary Condition`: `Outdoors`, `Ground`, `Surface`, `Zone`, `Adiabatic`, `Foundation`, `OtherSideCoefficients`, `OtherSideConditionsModel`, `GroundSlabPreprocessor*`, `GroundBasementPreprocessor*` y `GroundFCfactorMethod`;
  - usa los mismos colores que OpenStudio: azules para `Outdoors` (uno distinto según la exposición al sol y al viento), verde para `Surface`, rojo para `Adiabatic` y tonos tierra para `Ground`; los valores exactos se toman del código fuente de OpenStudio;
  - la leyenda muestra el número de superficies y el área de cada categoría, y cada categoría se puede ocultar o aislar;
  - al seleccionar una superficie interzona se resalta su pareja, y se marca si la pareja no existe o no apunta de regreso.

### D. Resumen del edificio y de las zonas

- **D1 · Tablero resumen:** versión, ubicación, periodo de simulación, timestep, número de zonas y superficies, área total y acondicionada, y objetos por grupo.
- **D2 · Envolvente por orientación:** área de muros y de ventanas por orientación y relación ventana-muro (WWR), calculadas a partir de la geometría.
- **D3 · Tabla de zonas:** área de piso, volumen y altura (calculados cuando vienen como `autocalculate`), multiplicador, número de superficies y si es acondicionada.
- **D4 · Densidades de diseño por zona:** personas, iluminación y equipos normalizados (W/m², m²/persona). Resuelve `ZoneList` y `SpaceList` y los distintos métodos de cálculo. Su variación en el tiempo está en F9.
- **D5 · Ubicación y clima de diseño:** `Site:Location` en un mapa, tabla de `SizingPeriod:DesignDay`, `RunPeriod` y días festivos.
- **D6 · Salidas solicitadas:** lista de `Output:Variable`, `Output:Meter` y reportes tabulares, con su frecuencia.

### E. Construcciones y materiales

- **E1 · Corte de capas:** diagrama de cada construcción de exterior a interior, con espesores a escala. Cada capa muestra sus propiedades **tal como están en el IDF**, sin calcular valores derivados:
  - `Material`: rugosidad, espesor, conductividad, densidad, calor específico y absortancias;
  - `Material:NoMass` y `Material:AirGap`: resistencia térmica;
  - vidrios y gases: datos ópticos, espesor y tipo de gas;
  - `WindowMaterial:SimpleGlazingSystem`: U, SHGC y VT declarados.
- **E3 · Uso de cada construcción:** qué superficies la usan, su área total y su resaltado en 3D.

### F. Horarios y cargas

- **F1 · Evaluador de horarios:** calcula los valores de cada timestep (60/N min, según `Timestep`) de todo el año para `Schedule:Compact`, `Schedule:Year`, `Week:*`, `Day:*` y `Schedule:Constant`. Toma en cuenta el día de la semana del 1 de enero según `RunPeriod`, los días festivos, el horario de verano y los días de diseño. Los `Schedule:File` aparecen en la lista con su archivo y columna, pero sin gráfica.
- **F2 · Mapa de calor anual:** día del año contra hora del día, con una fila por timestep.
- **F3 · Perfiles:** semana típica y días tipo (laborable, sábado, domingo, festivo, días de diseño).
- **F7 · Rastreo de uso de cada horario:**
  - para cada horario, qué objetos lo usan y en qué campo, es decir, con qué función;
  - sigue las cadenas indirectas hasta la zona y expande `ZoneList` y `SpaceList`;
  - funciona en ambos sentidos: desde una zona se ven todos los horarios que la afectan;
  - desde cada uso se puede saltar al objeto.
- **F8 · Horarios de una zona en subpaneles:**
  - al elegir una zona aparecen sus horarios, agrupados por origen (ocupación, actividad, iluminación, equipos, infiltración, ventilación, apertura de ventanas…);
  - los horarios se agregan uno por uno, cada uno en su propio subpanel apilado, con el eje de tiempo sincronizado;
  - los subpaneles se pueden reordenar y quitar, y cada uno se ve como línea, mapa de calor o día tipo.
- **F9 · Cargas internas por zona en el tiempo:** multiplica el nivel de diseño de cada carga por su horario y suma las que tienen la misma unidad.
  - **Potencia (W y W/m²):** áreas apiladas por tipo de carga, con el total de la zona arriba. Los tipos son personas (personas × nivel de actividad), iluminación y equipos eléctricos, de gas, de agua caliente, de vapor y otros.
  - **Ocupación (personas):** va en su propio panel, porque es otra unidad.
  - Resuelve los métodos de cálculo (absoluto, por área, por persona), `ZoneList`, `Space` y `SpaceList`.
  - Opción para descontar la fracción perdida de los equipos (`Fraction Lost`).
  - Solo incluye cargas internas: la infiltración, la ganancia solar y la envolvente dependen de la simulación.
- **F10 · Verificación de la ocupación:** número de personas en el tiempo, por zona y para todo el edificio o la casa (suma de las zonas con su multiplicador), en gráfica de línea y en mapa de calor. Muestra:
  - el pico de personas por zona y del edificio, con la fecha y la hora en que ocurre;
  - qué objetos `People` aportan a cada zona;
  - alertas de zonas sin ocupación, de varios `People` en una misma zona, de `People` asignados a una `ZoneList` que se replican en cada zona, de horarios con valores fuera de 0–1 y de niveles de actividad atípicos.

### H. Validación

> Es una revisión previa rápida y no reemplaza la validación de EnergyPlus.

- **H1 · Referencias rotas y nombres duplicados.**
- **H2 · Panel de problemas:** errores y advertencias con severidad y filtros. Un clic lleva al objeto o a la línea.
- **H3 · Validación contra el IDD:** campos obligatorios vacíos, valores fuera de rango, opciones inválidas, tipos numéricos, objetos únicos repetidos y objetos obligatorios faltantes.
- **H4 · Objetos sin uso:** materiales, construcciones, horarios o curvas que nadie referencia.
- **H5 · Problemas de geometría:** los hallazgos de C8 se agregan al panel de problemas.

### K. Experiencia de uso

- **K1 · Tema claro y oscuro.**
- **K3 · Interfaz en inglés.**
- **K5 · Instalable y sin conexión** *(al final)*:
  - se instala desde el navegador: en Chrome o Edge con el ícono de instalar, en Safari de macOS con Archivo → Agregar al Dock, y en iPhone o iPad con Compartir → Agregar a inicio;
  - queda con su propia ventana e ícono, funciona sin internet y se actualiza sola;
  - en Chrome y Edge de escritorio puede abrir `.idf` con doble clic.
- **K6 · Archivos recientes** *(prioridad más baja de todas)*: se guardan en el propio navegador, nunca en un servidor.

### L. Ventanas, ventilación natural e infiltración

> El visor muestra la **configuración**: qué ventanas pueden abrir, cuánto, con qué reglas y con qué coeficientes. Todo eso está en el IDF y **no requiere simulación**. Lo que sí requiere simulación, y por eso no se muestra, es cuánto se abre cada ventana hora por hora y cuánto aire pasa. La excepción es el modo `Constant`, donde la apertura es el factor máximo por el horario de disponibilidad y sí se puede graficar.

- **L1 · Inventario de ventanas y puertas:** detalladas y simplificadas, con muro anfitrión, zona, orientación, área, alturas de antepecho y dintel, construcción, marco, control de sombreado y multiplicador. Incluye U y SHGC cuando se declaran con `SimpleGlazingSystem` e indica si la ventana es operable en el AFN.
- **L2 · Ventanas en 3D por operabilidad:** fijas, operables (`DetailedOpening`, `SimpleOpening`, `HorizontalOpening`) o solo con fugas (`Crack`, `EffectiveLeakageArea`). También se pueden colorear por factor de apertura máximo o por Cd.
- **L3 · Resumen del AFN:** modo de control, cómo se obtienen los Cp (`Input` o `SurfaceAverageCalculation`), tipo de edificio, terreno, condiciones de referencia de las grietas, y qué zonas están en el AFN y cuáles no.
- **L4 · Ficha de apertura por ventana:** recorre la cadena superficie AFN → componente → nodo externo.
  - **Superficie:** factor de apertura, modo de control, setpoint, factor mínimo, límites de ΔT y Δh, horario de disponibilidad, control por ocupantes y rectángulo equivalente.
  - **Componente:** Cd y flujo con la ventana cerrada. En `DetailedOpening`, además, cada juego de factor de apertura con su Cd y sus factores de ancho, alto y altura de inicio.
  - **Nodo externo:** altura y Cp.
  - Con `ZoneLevel` muestra los valores **efectivos** heredados de la zona y de dónde viene cada uno.
- **L5 · Diagrama de apertura:** dibuja el área abierta en cada factor de apertura de un `DetailedOpening`, con una gráfica de Cd y del área efectiva contra el factor de apertura.
- **L6 · Reglas de apertura:** gráfica de cómo se modula la apertura entre los límites de ΔT o Δh, y explicación en texto de cada modo (`Temperature`, `Enthalpy`, `Constant`, `NoVent`, `ASHRAE55Adaptive`, `CEN15251Adaptive`).
- **L7 · Infiltración por zona:** las tres variantes de `ZoneInfiltration`, con valores normalizados (ACH, m³/s·m²), horario y coeficientes A/B/C/D. Identifica si los coeficientes corresponden al modelo constante (1, 0, 0, 0), DOE-2 (0, 0, 0.224, 0) o BLAST (0.606, 0.03636, 0.1177, 0). En las zonas del AFN muestra sus grietas y áreas de fuga.
- **L8 · Ventilación natural sin AFN:**
  - `ZoneVentilation:DesignFlowRate` y `ZoneVentilation:WindandStackOpenArea`, incluyendo Cd y el área de apertura comparada con el área de ventanas;
  - además, `ZoneMixing`, `ZoneCrossMixing`, `ZoneAirBalance:OutdoorAir` y `ZoneThermalChimney`.
- **L9 · Coeficientes de presión de viento (Cp):** gráfica polar de Cp contra dirección del viento para cada nodo externo. También muestra `Site:HeightVariation`, `Site:WeatherStation` y el terreno.
- **L11 · Red de flujo entre zonas:** diagrama de las conexiones posibles entre zonas (aperturas interiores y exteriores, `ZoneMixing`), con el tipo de componente y el Cd de cada una.
- **L12 · Validaciones de ventilación** (al panel de problemas):
  - zonas del AFN que además tienen `ZoneInfiltration`, `ZoneVentilation` o `ZoneMixing`;
  - `DetailedOpening` con factores de apertura que no van de 0 a 1 en orden;
  - Cd fuera de rango;
  - referencias AFN rotas;
  - ventanas sin nodo externo cuando los Cp son `Input`;
  - ventanas no rectangulares;
  - aperturas controladas por EMS.

## 5. Descartados y a futuro

**A futuro:**
- K6, archivos recientes, ya aprobado y con la prioridad más baja.
- L10, Cp calculados con `SurfaceAverageCalculation`.
- D7, termostatos.
- G1–G4, todo lo de HVAC: `HVACTemplate`, equipos por zona, diagrama de lazos y nodos.

Los objetos HVAC se pueden ver desde ahora en el explorador genérico.

**Descartados:**

| Feature | Motivo |
|---|---|
| A8 · Archivos complementarios, F6 · `Schedule:File` | Solo se abre el IDF |
| A9 · Varios archivos abiertos, I1–I3 · Comparación de archivos | Un IDF a la vez |
| B7 · Conversión SI ↔ IP | Siempre en SI |
| B8 · Historial de navegación | — |
| C11 · Exportar geometría o capturas, K2 · Exportar tablas, K7 · Exportar parte del IDF | Es solo un visor |
| C13 · Planta 2D | Lo de FloorspaceJS se refería a la paleta de colores (C12) |
| E2 · U y R calculados | Solo propiedades definidas en el IDF |
| E4 · Comparativo de materiales | La tabla por clase (B3) lo cubre |
| F4 · Superponer horarios | Lo cubren los subpaneles (F8) |
| F5 · Estadísticas de horarios | — |
| J1–J3 · Resultados de simulación | Solo se explora el IDF |
| K4 · Enlaces a una vista | — |
| K8 · Edición | Es solo un visor |

**Fuera de alcance:**
- correr EnergyPlus desde el visor;
- convertir entre versiones;
- expandir `HVACTemplate` (ExpandObjects);
- macros EP-Macro (`##include`, `.imf`), que solo se detectan y generan un aviso;
- Internet Explorer y navegadores sin WebGL.

---

## 6. Plan por fases

Cada fase termina con una publicación en https://altamarmx.github.io/idf-viewer/, así que puedes probar el avance desde el navegador.

### Fase 0 · Cimientos

- [x] 0.1 Inicializar git, `.gitignore`, `LICENSE` (MIT) y `README.md`. Crear el repositorio público `altamarmx/idf-viewer` y activar Pages con fuente "GitHub Actions".
- [x] 0.2 Proyecto Vite + React + TypeScript con Biome y Vitest; `base: '/idf-viewer/'`.
- [x] 0.3 Flujo de GitHub Actions: pruebas → compilación → publicación en Pages.
- [x] 0.4 Herramientas de Python con uv: `fetch_idds.py` (27 IDD, §2), `idd2json.py` (esquemas y documentación por versión) y sus pruebas con pytest. Generar `public/schemas/`.
- [x] 0.5 Lector IDF (A2) con pruebas: comentarios, extensibles, codificaciones y números de línea.
- [x] 0.6 Carga de esquemas y resolución de versión (A3): exacta, versión menor, más cercana o sin esquema.
- [x] 0.7 Web Worker con barra de progreso (A4).
- [x] 0.8 Estructura de la interfaz (§3.5): carga de archivos (A1), tema claro y oscuro (K1) y textos en inglés (K3).
- [x] 0.9 Carpeta `examples/` con los 8 ejemplos, la licencia de EnergyPlus y el plugin que genera la lista. **Aquí agregas tu IDF de prueba.**

**Notas de la fase 0:**
- Cada esquema pesa ~1.5 MB (~130 KB comprimido al descargarlo). Los objetos extensibles guardan solo el primer grupo de campos y una plantilla de nombre ("Vertex {n} X-coordinate").
- Algunos IDD antiguos traen errores que `idd2json.py` corrige: `\begin-extensible` repetido (8.0 `Output:Table:SummaryReports`), puesto en el campo equivocado (8.0 `ZoneTerminalUnitList`) o tarde (`Site:SpectrumData`), y campos sin nombre (8.0 `Schedule:Day:List`).
- Archivos de prueba de otras versiones: `1ZoneUncontrolled` de las etiquetas v8.2.0, v8.9.0 y v9.0.1 de EnergyPlus (no existe etiqueta v8.0.0 en GitHub).
- Se adelantó una prueba básica en navegador (`npm run e2e`) con Playwright; la tarea 1.9 la amplía.

**Listo cuando:**
- el sitio publicado abre cualquiera de los ejemplos y un IDF arrastrado, y muestra la versión detectada, las clases y el número de objetos;
- `HospitalLowEnergy.idf` (4.4 MB) carga sin congelar la interfaz;
- se abren IDF de las versiones 8.x, 9.x y 26.2 con sus nombres de campo correctos.

### Fase 1 · Primera versión publicada

- [x] 1.1 Índice de referencias, "usa / usado por" (B5), y referencias rotas y nombres duplicados (H1).
- [x] 1.2 Árbol de clases (B1), inspector (B2), tabla por clase (B3) y búsqueda (B4).
- [x] 1.3 Geometría en `core/`: reglas globales, origen y rotación de zonas, norte, normales, áreas y triangulación (C2).
- [x] 1.4 `make_oracles.py`: corre EnergyPlus 26.2 sobre los ejemplos y guarda áreas, volúmenes y vértices de referencia.
- [x] 1.5 Vista 3D: superficies detalladas (C1), navegación (C3), colores (C4), selección vinculada (C5) y condiciones de frontera con la paleta de OpenStudio (C12).
- [x] 1.5b Geometría simplificada (C6), adelantada desde la fase 2b porque `4ZoneWithShading_Simple_1` la usa.
- [x] 1.6 Tablero resumen (D1) y envolvente por orientación (D2).
- [x] 1.7 Panel de problemas (H2) con los hallazgos de H1.
- [x] 1.8 Galería en la pantalla de inicio (A7).
- [x] 1.9 Prueba en navegador con Playwright.

**Listo cuando:**
- los 8 ejemplos y tu IDF se ven en 3D con sus condiciones de frontera;
- las áreas y los volúmenes coinciden con EnergyPlus (tolerancia de 0.5 %);
- las referencias se pueden navegar en ambos sentidos.

**Notas de la fase 1:**
- Las referencias de EnergyPlus (`tests/oracles/`) cubren los 8 ejemplos y dos archivos de prueba en `tests/fixtures/geometry/`: norte del edificio girado, coordenadas relativas, zonas con origen y rotación, vértices en sentido horario desde la esquina inferior izquierda, y geometría simplificada con ventanas, puertas, aleros y aletas. Coinciden los vértices (±1.5 cm, mismo orden), las áreas, el azimut, la inclinación, el volumen y el área de piso de cada zona, y la tabla ventana-muro por orientación.
- Reglas de EnergyPlus confirmadas con esas referencias:
  - con coordenadas "World" se ignoran el norte del edificio y el origen de las zonas;
  - la geometría simplificada usa su propio sistema ("Rectangular Surface Coordinate System"), pero su azimut solo gira si el sistema principal es relativo;
  - `Shading:Site` nunca gira y `Shading:Building` gira con el edificio;
  - dos puntos son el mismo si están a menos de 1.27 cm (para saber si una zona está cerrada);
  - si el volumen no se puede calcular, EnergyPlus usa 10 m³;
  - el área de ventana de la tabla ventana-muro incluye el marco (`WindowProperty:FrameAndDivider`).
- Los colores de condición de frontera y de tipo de superficie se tomaron de `src/utilities/geometry/ThreeJS.cpp` de OpenStudio. "Zone" y "Space" no existen en OpenStudio y usan verdes claros.
- Única referencia rota real en los ejemplos: 4 `Refrigeration:Case` de `HospitalLowEnergy.idf` apuntan a una curva de deshielo que no existe.
- Para la tabla por clase basta TanStack Virtual (orden y filtro son propios); no se usa TanStack Table.

### Fase 2a · Horarios, cargas y ocupación

- [x] 2a.1 Evaluador de horarios (F1): todas las variantes, `Interpolate` en sus dos sintaxis (8.x y 9.0+), días festivos, horario de verano y días de diseño.
- [x] 2a.2 Referencias de EnergyPlus para horarios: valor hora por hora de cada horario, ocupantes y potencias por zona.
- [x] 2a.3 Mapa de calor (F2) y perfiles (F3).
- [x] 2a.4 Rastreo de uso (F7) y subpaneles sincronizados por zona (F8).
- [x] 2a.5 Tabla de zonas (D3) y densidades de diseño (D4).
- [x] 2a.6 Cargas internas en el tiempo (F9) y verificación de la ocupación (F10).

**Listo cuando:**
- los horarios evaluados coinciden hora por hora con EnergyPlus en todos los ejemplos;
- la ocupación y las potencias por zona coinciden con los valores de EnergyPlus.

**Notas de la fase 2a:**
- Referencias anuales (`make_oracles.py --annual`): EnergyPlus corre un año completo con un clima de la instalación (los valores comparados no dependen del clima). La copia usa un solo `RunPeriod` del 1 de enero al 31 de diciembre que conserva el día de la semana de cada fecha del archivo original. Se guardan el calendario (tipo de día y horario de verano de cada día), cada horario hora por hora, los días de diseño y, por zona, ocupantes y potencias.
- Archivo de prueba `tests/fixtures/schedules/Schedules.idf`: todas las variantes de horario, las tres interpolaciones, festivos en todos los formatos de fecha, regla de fin de semana, horario de verano, `ZoneList` y los 7 tipos de carga con distintos métodos.
- Coinciden hora por hora, todo el año, en los 8 ejemplos y en ese archivo: el calendario, cada horario, los días de diseño, y por zona los ocupantes, el calor de personas (ocupantes × actividad), la iluminación y los equipos eléctricos, de gas, agua caliente, vapor y otros. También coincide la altura de techo de cada zona.
- Reglas de EnergyPlus confirmadas:
  - con interpolación `Linear` se toma el valor de la rampa al final de cada timestep, no el promedio;
  - con `Average` (o `Yes` en 8.0–8.8) se promedian los minutos del timestep;
  - un festivo en sábado o domingo pasa al lunes si `Apply Weekend Holiday Rule` es `Yes`;
  - con horario de verano, la hora h usa el valor de la hora h + 1;
  - las superficies sin `Space Name` pertenecen al único espacio de su zona;
  - `Other Equipment` reporta el calor descontando `Fraction Lost`, y los demás equipos reportan el consumo.
- Lo que el visor no puede reproducir y por eso avisa en pantalla: horarios que cambia EMS durante la simulación (actuadores sobre `Schedule:*`), iluminación atenuada por `Daylighting:Controls`, y días de inicio, festivos u horario de verano que vienen del archivo de clima.
- Pestañas nuevas: **Schedules** (por horario y por zona) y **Loads** (tabla de zonas, cargas en el tiempo y verificación de ocupación).

**Corrección 2026-11-27 · valores dentro de la hora:** las gráficas de Loads (ocupantes y potencias) y de Schedules promediaban por hora. Con un horario OnOff que cambia a las 17:30 y Timestep 6, la gráfica de ocupantes marcaba 2.5 personas de 17:00 a 18:00, y la de potencia unía las horas con rampas.
- Ahora horarios, ocupantes y potencias se calculan y se grafican en cada timestep (60/N min), en hora estándar. Las gráficas de línea y de áreas apiladas son de escalones: cada valor se mantiene hasta el siguiente cambio, sin interpolar ni promediar. Para no cargar de más la gráfica solo se guardan los timesteps donde algo cambia; eso no pierde información.
- El mapa de calor tiene una fila por timestep. Con más de 6 timesteps por hora agrupa filas y muestra el **máximo** del grupo (lo dice en la etiqueta), nunca el promedio.
- La hora pico de ocupación ahora dice el intervalo del timestep ("Jan 8 17:30–17:40").
- Reglas confirmadas contra EnergyPlus timestep por timestep, todo el año (salida `Zone Timestep`):
  - el valor de un `Until: HH:MM` aplica al intervalo que **termina** en HH:MM; el timestep 07:20–07:30 todavía tiene el valor anterior y el de 07:30–07:40 ya tiene el nuevo;
  - con horario de verano el desplazamiento es de una hora completa (tantos timesteps como haya por hora);
  - el calor de personas de cada timestep es ocupantes × actividad de ese mismo timestep; el valor horario de EnergyPlus es el promedio de esos productos.
- Archivo de prueba nuevo `tests/fixtures/schedules/HalfHour.idf`: 5 zonas con 1 persona cada una, ocupación `OnOff` que sale a las 07:30 y regresa a las 17:30, actividad, `Schedule:Day:Interval` y `Schedule:Day:List` (30 min) con cambios fuera de la hora en punto, y Timestep 6. `make_oracles.py --annual` guarda además los valores por timestep (`timestep` en el JSON) para los archivos de `tests/fixtures/schedules/`; para los ejemplos no, porque sus referencias crecerían varias veces (la del hospital ya pesa 4 MB).
- Con 6 veces más celdas, el mapa de calor puede tardar varios cuadros en dibujarse; al cambiar de vista a la mitad, la librería de gráficas fallaba. Se corrigió en `Chart.tsx`.
- El visor no lee resultados de simulación (SQL/ESO), así que no aplica distinguir entre datos `Hourly` y `Zone Timestep` en las gráficas: todo se calcula a partir de los horarios del IDF.

### Fase 2b · Ventanas, ventilación natural e infiltración

- [x] 2b.1 Geometría simplificada (C6): hecha en la fase 1.
- [x] 2b.2 Inventario de ventanas (L1) y ventanas en 3D por operabilidad (L2).
- [x] 2b.3 Resumen del AFN (L3), ficha de apertura (L4) y diagrama de apertura (L5).
- [x] 2b.4 Reglas de apertura (L6).
- [x] 2b.5 Infiltración (L7) y ventilación sin AFN (L8).
- [x] 2b.6 Validaciones de ventilación (L12), probadas con IDF que tienen errores a propósito.

**Listo cuando:**
- los ejemplos con AFN muestran fichas completas con los valores efectivos, incluyendo `ZoneLevel`;
- las validaciones detectan los errores sembrados en los archivos de prueba;
- funciona con la sintaxis AFN de 8.x y de 9.0+.

**Notas de la fase 2b** (cerrada el 2026-11-27; las reglas se comprobaron con EnergyPlus 26.2, ver "Cierre" al final):
- 2b.2: pestaña nueva **Windows** con el inventario de ventanas y puertas: tipo, zona, superficie anfitriona, orientación, ancho × alto, antepecho y dintel (medidos desde el punto más bajo del muro), área sin marco, área de marco, multiplicadores, área total, construcción, U/SHGC/VT de `WindowMaterial:SimpleGlazingSystem`, marco, control de sombreado y su papel en el AFN (componente, factor de apertura, Cd y modo de control). Se filtra por tipo, zona, orientación y papel en el AFN; el botón "3D" lleva a la ventana en la vista 3D.
- En 3D hay tres modos nuevos de color cuando el archivo tiene AFN: papel en el AFN (abertura detallada, simple u horizontal; grieta o área de fuga; extractor; flujo especificado; ventana fija), factor de apertura máximo y Cd.
- Reglas usadas (de la documentación de EnergyPlus; lo que se pudo comprobar está en "Cierre"):
  - el Cd de un `DetailedOpening` se interpola linealmente entre sus juegos de factor de apertura; el visor lo muestra en el factor de apertura de la superficie;
  - con `ZoneLevel` (valor por omisión en la superficie) manda el modo de `AirflowNetwork:MultiZone:Zone`, cuyo valor por omisión es `NoVent`;
  - en superficies interzona solo se declara un lado del par en `AirflowNetwork:MultiZone:Surface` y el otro lado comparte el componente;
  - antes de 9.0 cada ventana nombra su `WindowProperty:ShadingControl`; desde 9.0 `WindowShadingControl` lista las ventanas.
- Comprobado contra EnergyPlus: el área total de ventanas por orientación coincide con la tabla ventana-muro en los 8 ejemplos.
- Archivos de prueba nuevos: `tests/fixtures/windows/Windows.idf` (26.2) y `Windows-8.9.idf`.
- 2b.3: la pestaña se llama ahora **Ventilation** y tiene dos secciones. "Windows and doors" es el inventario. "Airflow network" tiene:
  - el resumen del AFN: control, origen de los Cp, zonas con su modo de ventilación, superficies, componentes, nodos externos y condiciones de referencia de grietas;
  - la ficha de cada superficie, con superficie AFN, control de ventilación, componente y nodo externo con su tabla de Cp. Cada valor indica si viene de la superficie o de la zona, si es el valor por omisión del IDD y si el modo de control lo usa;
  - en un `DetailedOpening`, la tabla de juegos de factor de apertura, el dibujo del área abierta en cada juego y en el factor máximo, y la gráfica de Cd y de Cd × área abierta contra el factor de apertura.
- Reglas usadas en 2b.3 (de la documentación de EnergyPlus; ver "Cierre"):
  - con `ZoneLevel` se toman de `AirflowNetwork:MultiZone:Zone` el modo, el horario de setpoint, el factor mínimo, los límites de ΔT y Δh, el horario de disponibilidad y el control por ocupantes; el factor de apertura sigue siendo el de la superficie;
  - en un par interzona, la zona que manda es la del lado declarado en el AFN;
  - qué valores usa cada modo: `Temperature` usa setpoint, factor mínimo y ΔT; `Enthalpy` usa setpoint, factor mínimo y Δh; `Constant` y los adaptativos solo la disponibilidad; `NoVent` ninguno;
  - un horario de disponibilidad en blanco significa siempre disponible;
  - área abierta de un `DetailedOpening` no pivotado = ancho × alto × factor de ancho × factor de alto (interpolados); de `SimpleOpening` y `HorizontalOpening` = factor de apertura × área;
  - una abertura no rectangular usa un rectángulo equivalente de la misma área: `PolygonHeight` (alto del polígono), `BaseSurfaceAspectRatio` o `UserDefinedAspectRatio`;
  - el tipo de edificio, el eje largo y la relación de anchos solo se usan cuando EnergyPlus calcula los Cp (`SurfaceAverageCalculation`).
- 2b.4: la ficha de cada abertura operable dice, en orden, qué condiciones deben cumplirse para que abra según su modo de control. También dice cuántas horas del año está disponible (su horario evaluado con el evaluador de la fase 2a) y, con `Temperature` o `Enthalpy`, grafica el factor de apertura contra ΔT o Δh entre los dos límites. La gráfica de juegos de factor de apertura (L5) ahora explica cada línea, llama "área efectiva" a Cd × área abierta y dice qué porcentaje del área efectiva queda a media apertura.
- Reglas usadas en 2b.4 (de la documentación de EnergyPlus; ver "Cierre"):
  - `Temperature`: abre si hay disponibilidad, si la zona está más caliente que el exterior y si está por arriba del setpoint; con ΔT ≤ límite inferior abre al factor máximo, con ΔT ≥ límite superior al factor máximo × factor mínimo, y entre ambos cambia en línea recta. `Enthalpy` es igual con Δh y la entalpía. Los modos "Adjacent" comparan con la zona vecina;
  - `Constant`: abre al factor máximo siempre que haya disponibilidad;
  - `ASHRAE55Adaptive` y `CEN15251Adaptive`: abren al factor máximo cuando la temperatura operativa supera la temperatura de confort adaptativo y la zona está más caliente que el exterior;
  - `NoVent`: siempre cerrada;
  - ~~si el límite superior no es mayor que el inferior, EnergyPlus marca error de entrada~~: **corregido al cerrar la fase**, EnergyPlus avisa y usa 100 °C (ΔT) o 300000 J/kg (Δh).
- 2b.5: tercera sección de la pestaña Ventilation, **Infiltration and ventilation**:
  - tabla de zonas con volumen, área exterior, área de ventanas, infiltración de diseño (m³/s y ACH), ventilación (ACH), área de aberturas por viento y tiro térmico, y su relación con el AFN (grietas y áreas de fuga);
  - infiltración por objeto: método, caudal de diseño, ACH, caudal por m² de piso y de área exterior, horario y modelo de coeficientes (constante, DOE-2, BLAST o propio). `EffectiveLeakageArea` y `FlowCoefficient` se muestran con su fórmula, porque dependen del clima;
  - `ZoneVentilation:DesignFlowRate` con sus límites (solo los que no están en su valor por omisión), `ZoneVentilation:WindandStackOpenArea` con su área comparada con las ventanas de la zona, `ZoneMixing`, `ZoneCrossMixing`, `ZoneAirBalance:OutdoorAir` y `ZoneThermalChimney`.
- La asignación de objetos a zonas (`Zone`, `ZoneList`, `Space`, `SpaceList`) se movió a un módulo común (`src/core/model/targets.ts`) que usan cargas e infiltración; las cargas siguen coincidiendo con EnergyPlus.
- Reglas usadas en 2b.5 (**confirmadas** con las tablas "Airflow Stats Nominal" de EnergyPlus):
  - `Flow/ExteriorArea` usa el área bruta de muros, techos y pisos con frontera `Outdoors`; `Flow/ExteriorWallArea`, solo los muros;
  - `AirChanges/Hour` = ACH × volumen / 3600; un `Space` usa la parte del volumen de su zona proporcional a su área de piso;
  - un objeto asignado a una `ZoneList` aplica su caudal completo a cada zona;
  - coeficientes de referencia: constante (1, 0, 0, 0), DOE-2 (0, 0, 0.224, 0), BLAST (0.606, 0.03636, 0.1177, 0);
  - `WindandStackOpenArea` con `autocalculate`: Cw = 0.55 − 0.25 × ángulo / 180°, Cd = 0.40 + 0.0045·|ΔT|.
- Archivos de prueba nuevos: `tests/fixtures/ventilation/Flows.idf` (26.2) y `Flows-8.9.idf`. `make_oracles.py` guarda ahora las tablas "Airflow Stats Nominal" del `.eio` (caudal de diseño, ACH y coeficientes por objeto y zona), y la prueba que las compara está lista.
- 2b.6: el panel de problemas tiene la categoría **Ventilation**:
  - errores: zona con superficies AFN sin `AirflowNetwork:MultiZone:Zone`; superficie exterior sin nodo externo cuando los Cp son `Input`; `DetailedOpening` cuyos factores de apertura no empiezan en 0, no terminan en 1 o no van en aumento; Cd fuera de (0, 1]; factores de ancho, alto o altura de inicio fuera de [0, 1]; límite superior de ΔT o Δh no mayor que el inferior;
  - advertencias: `ZoneInfiltration`, `ZoneVentilation`, `ZoneMixing` o `ZoneCrossMixing` en una zona del AFN; altura de inicio + factor de alto mayor que 1;
  - notas: superficies AFN que no tienen efecto porque el AFN está apagado, aberturas no rectangulares (rectángulo equivalente) y aberturas cuyo factor fija un programa EMS;
  - las referencias AFN rotas (superficie, componente o nodo que no existen) ya las marcaba la revisión general de referencias (H1).
- Archivo de prueba con errores a propósito: `tests/fixtures/ventilation/AfnErrors.idf`. Ningún ejemplo ni archivo de prueba correcto produce problemas de ventilación.
- Corrección: los números distintos de cero menores que 0.01 se muestran con dos cifras significativas (antes, un Cd de 0.001 aparecía como 0).
- **Cierre (2026-11-27), con EnergyPlus 26.2:**
  - Se regeneraron las referencias de los 8 ejemplos y de los archivos de prueba. Las 3 pruebas que se saltaban ahora comparan y pasan: tabla "Exterior Fenestration" (ventana por ventana), caudales de diseño y perfil de viento del sitio.
  - **Marcos:** EnergyPlus solo aplica `WindowProperty:FrameAndDivider` a `FenestrationSurface:Detailed`. En los objetos simplificados `Window` y `GlazedDoor` lo ignora **sin avisar** (área de marco 0). El visor ya no les suma marco, lo marca "(ignored)" en el inventario y da un aviso en el panel de problemas (Geometry).
  - **Caudales (2b.5) confirmados:** caudal de diseño, ACH, caudal por m² de piso y de área exterior y coeficientes A–D (constante, DOE-2 y BLAST) coinciden objeto por objeto. Un objeto asignado a una zona con varios `Space` se reparte en EnergyPlus entre los espacios en proporción a su área de piso (se reporta como "<espacio> <objeto>"); la suma es el caudal de la zona que muestra el visor. `ZoneInfiltration:EffectiveLeakageArea`, `FlowCoefficient` y `ZoneVentilation:WindandStackOpenArea` no tienen caudal nominal: EnergyPlus reporta 0 y el visor muestra la fórmula.
  - **Validaciones nuevas (L12), cada una vista en EnergyPlus:**
    - error: `HorizontalOpening` en una superficie al exterior ("must be located between two thermal zones");
    - error: `SimpleOpening` a menos de 10° de la horizontal; con `DetailedOpening` es solo aviso (EnergyPlus dice que el flujo queda en un solo sentido);
    - error: una abertura (`DetailedOpening`, `SimpleOpening`, `HorizontalOpening`) en algo que no es ventana, puerta, puerta de vidrio o frontera de aire (`Construction:AirBoundary`), por ejemplo un muro o un plafón;
    - error: zona del AFN con menos de dos superficies en la red (cada lado de una superficie interzona cuenta para su zona);
    - error: `AirflowNetwork:MultiZone:Component:ZoneExhaustFan` sin un `Fan:ZoneExhaust` del mismo nombre;
    - estas reglas solo se revisan si el AFN está activo, igual que EnergyPlus. Ningún ejemplo las dispara.
  - **Límites de ΔT y Δh invertidos:** no es error. EnergyPlus avisa y cambia el límite superior a 100 °C (ΔT) o 300000 J/kg (Δh), tanto en la superficie como en `AirflowNetwork:MultiZone:Zone`. El visor ahora lo marca como aviso y la gráfica de la regla usa el valor corregido.
  - **Reglas de apertura (2b.3, 2b.4) confirmadas** con un año a paso de tiempo de una variante de `Windows.idf` (no se guarda como referencia):
    - `Temperature`: abre si hay disponibilidad, si la zona está más caliente que el exterior y si está arriba del setpoint; el factor es el máximo hasta el límite inferior de ΔT, el máximo × factor mínimo desde el superior, y en línea recta entre ambos. Coincide en el 98 % de los subpasos del año, incluidos unos 7 000 con apertura modulada; las diferencias están junto a los umbrales o equivalen a un desfase de unos 0.7 °C (EnergyPlus decide con la temperatura de la zona del subpaso anterior);
    - `ZoneLevel` toma de `AirflowNetwork:MultiZone:Zone` el modo, el setpoint, el factor mínimo, los límites y la disponibilidad, y conserva el factor de apertura de la superficie;
    - `Constant` con disponibilidad en blanco: abierta al factor máximo los 35 040 pasos del año (en blanco = siempre disponible);
    - un `AirflowNetwork:MultiZone:Surface` cubre los dos lados de un par interzona (EnergyPlus cuenta la escotilla de `Network.idf` como superficie de las dos zonas).
    - Ojo al leer resultados de EnergyPlus: las variables del AFN se calculan en cada subpaso de HVAC y la salida "Timestep" es su promedio, así que una ventana que abre o cierra a mitad del paso aparece con factores intermedios (0.4 = promedio de 0.8 y 0).
  - Sin comprobar contra EnergyPlus (no hay salida que los muestre): la interpolación del Cd y del área abierta de un `DetailedOpening` entre sus juegos, el rectángulo equivalente de aberturas no rectangulares, qué zona manda en un par interzona y los modos `Enthalpy` y adaptativos. Siguen como dice la documentación.
  - **Disponibilidad en el año (2026-11-27, después del cierre):** el plan pedía graficar la apertura del modo `Constant` y no se había hecho. Ahora la ficha de cada abertura operable con horario de disponibilidad tiene una gráfica anual por timestep, en escalones: en `Constant` es el factor de apertura que usa EnergyPlus (el máximo mientras el horario es mayor que cero, 0 si no); en los otros modos es lo más que puede abrir, y la simulación decide el resto. El conteo de disponibilidad pasó de horas (que usaban el promedio de cada hora) a timesteps. Confirmado con un año a paso de tiempo de `tests/fixtures/schedules/Venting.idf` (referencia `Venting.annual.json`, salida "AFN Surface Venting Window or Door Opening Factor"):
    - cualquier valor del horario mayor que cero habilita la apertura completa: con 0.5 abre al factor máximo, no a la mitad;
    - en `Constant` la serie del visor coincide con EnergyPlus en los 35 040 timesteps del año, con cambios fuera de la hora (07:30, 17:45, 10:15, 21:30) y horario de verano;
    - en `Temperature`, EnergyPlus nunca abre fuera de la disponibilidad ni más allá del factor máximo.
  - **Aperturas en el 3D (2026-11-27):** botón "Openings" en la vista 3D (solo si hay aberturas operables). Dibuja, delante del vidrio, la parte abierta de cada abertura operable del AFN: en verde las de control `Constant` (abren eso cuando están disponibles) y en naranja las demás (pueden abrir hasta eso; cuánto depende de la simulación). Dos modos: a su factor de apertura máximo, o en una fecha y hora (día, hora, y botón para reproducir el día paso a paso), donde las que su horario de disponibilidad (o `NoVent`) tiene cerradas no se dibujan. Al elegir una ventana, el recuadro de la superficie dice su área abierta al máximo. Cómo se dibuja cada tipo, según el código de EnergyPlus (`AirflowNetwork/src/Elements.cpp`):
    - `DetailedOpening` no pivotado: ancho × factor de ancho y alto × factor de alto, a partir de alto × factor de altura de inicio desde abajo, interpolados entre los juegos. EnergyPlus no usa en qué lugar del ancho queda la abertura; el visor la dibuja desde el borde izquierdo visto desde afuera, como en la ficha;
    - `DetailedOpening` pivotado horizontalmente: la hoja gira factor × 90° sobre un eje horizontal a la altura de pivote (m desde abajo); arriba del eje sale, abajo entra;
    - `SimpleOpening`: ancho × factor de apertura, alto completo (EnergyPlus multiplica solo el ancho);
    - `HorizontalOpening`: EnergyPlus usa área × factor (con un término por la pendiente); el visor lo dibuja como franja de ancho × factor;
    - una ventana no rectangular se dibuja con el rectángulo equivalente centrado en ella;
    - con control `Constant`, "abierta" en el 3D coincide con EnergyPlus en los 35 040 timesteps de `Venting.idf`; con `Temperature`, EnergyPlus solo abre cuando el 3D dice "puede abrir".
  - Archivos de prueba: el tragaluz de `Windows.idf` y `Wind.idf` pasó a área de fuga (EnergyPlus no permite ahí ninguna abertura operable); la abertura horizontal ahora es una escotilla entre la Zona 1 y el plenum de `Network.idf`, donde SB12 pasó a grieta. `AfnErrors.idf` conserva el tragaluz con `HorizontalOpening` como un error sembrado más.

### Fase 2c · Construcciones, validación y complementos

- [x] 2c.1 Corte de capas (E1) y uso de cada construcción (E3).
- [x] 2c.2 Capas y cortes 3D (C7), diagnóstico visual de geometría (C8) y elementos adicionales (C9).
- [x] 2c.3 Validación contra el IDD (H3), objetos sin uso (H4) y problemas de geometría (H5).
- [x] 2c.4 Vista de texto sincronizada (B6).
- [x] 2c.5 Lectura de epJSON (A5) y apertura desde una URL (A6).
- [x] 2c.6 Ubicación y días de diseño (D5) y salidas solicitadas (D6).

**Listo cuando:** todos los features de esta fase funcionan con los ejemplos y con archivos de las versiones 8.x y 9.x.

**Notas de la fase 2c** (cerrada el 2026-11-27):
- 2c.1 (2026-11-23): pestaña nueva **Constructions**, entre Table y Ventilation.
  - Lista de construcciones con número de capas, superficies y área, y etiquetas "window", "missing layer" y "not used" (ninguna superficie ni otro objeto la usa). Filtro por nombre. Si el inspector muestra una construcción, la pestaña la selecciona.
  - Corte de capas de exterior (izquierda) a interior (derecha), con espesores a escala. Las capas que solo tienen resistencia térmica (`Material:NoMass`, `Material:AirGap`, `Material:InfraredTransparent`) tienen ancho fijo y van rayadas; las muy delgadas se dibujan más anchas para que se vean, y la nota lo dice. La fuente de calor interna se marca con una línea punteada después de su capa.
  - Una ficha por capa con todos los campos del material tal como están en el IDF; si un campo está en blanco se muestra el valor por omisión del IDD con la etiqueta "default". No se calculan U, R ni capacidad térmica (E2 quedó fuera, §5).
  - Construcciones sin capas (`Construction:CfactorUndergroundWall`, `Construction:FfactorGroundFloor`, `Construction:AirBoundary`, etc.): se muestran sus campos.
  - Uso: superficies, zonas y área (área × multiplicador de la ventana, sin multiplicadores de zona), por tipo de superficie; tabla de superficies; otros objetos que la nombran (`InternalMass`, `WindowShadingControl`…), y botón "Show in 3D" que resalta sus superficies (el 3D ya lo hacía al seleccionar una construcción).
  - Núcleo: `src/core/constructions/constructions.ts` (`constructionList`), `session.constructions()` y `constructions()` en el worker. Pruebas en `tests/constructions.test.ts` (con `tests/fixtures/constructions/`, ver su README) y `e2e/smoke.spec.ts`.
- Reglas usadas en 2c.1:
  - Las capas son los campos "Outside Layer" y "Layer N", en ese orden, de exterior a interior; así se llaman en `Construction`, `Construction:InternalSource` (hasta 9.x) y `Construction:WindowEquivalentLayer`.
  - En 22.1+ la fuente de calor interna es `ConstructionProperty:InternalHeatSource`, que apunta a su construcción; antes era `Construction:InternalSource`. En ambos, "Source Present After Layer Number" cuenta desde el exterior.
  - Espesor de la capa: el campo "Thickness" de `Material`, `Material:RoofVegetation`, vidrios, gases, `WindowMaterial:Shade` y `WindowMaterial:ComplexShade`. Persianas y mallas no tienen un espesor de capa y se dibujan con ancho fijo.
- 2c.3, parte H3 y H4 (2026-11-23): nuevas categorías en el panel de problemas.
  - **Field** (errores): campo obligatorio en blanco y sin valor por omisión; número que no es número; "autosize"/"autocalculate" donde el campo no admite ninguno; entero con decimales; valor fuera del mínimo o máximo del IDD; opción que no existe (con la lista de opciones). Advertencia si un objeto tiene más campos de los que define su clase. Cada aviso lleva la línea del campo.
  - **Object** (errores): más de un objeto de una clase única (`Timestep`, `SimulationControl`…) y objetos obligatorios que faltan (`Building`, `GlobalGeometryRules`). Advertencia si la clase es obsoleta.
  - **Unused** (notas, no cuentan en el número de la pestaña): materiales, construcciones, horarios y curvas (`Curve:*`, `Table:Lookup` y las tablas de 8.x) que ningún otro objeto nombra. Cuentan como uso los nombres en sensores y actuadores EMS y en `Output:Variable`; una `MaterialProperty:*` sola no cuenta como uso de su material. Solo se revisa un nivel: los materiales de una construcción sin uso no se marcan.
  - Si no hay IDD de la versión del archivo (se usa el más cercano), no se revisan los campos y se dice con una nota.
  - Núcleo: `src/core/validation/idd.ts` (`iddProblems`, `unusedProblems`), que `openFile` agrega a los problemas. Tarda unos 33 ms con `HospitalLowEnergy.idf`.
  - Archivo de prueba `tests/fixtures/validation/Validation.idf` (ver su README) y pruebas en `tests/validation.test.ts` y `e2e/smoke.spec.ts`. La prueba e2e del hospital ahora cuenta 30 problemas: las 4 referencias rotas de siempre y 26 objetos sin uso.
  - Se corrigió `tests/fixtures/ventilation/Wind-8.9.idf`: tenía "Angle" como "Input Unit Type for X", que no existe en 8.9 (la validación nueva lo encontró).
- Reglas usadas en H3 (comprobadas con los archivos que EnergyPlus lee sin errores: los 8 ejemplos y los archivos de prueba en 8.x, 9.x y 26.2, que salen sin errores de campo ni de objeto):
  - EnergyPlus acepta "autosize" y "autocalculate" indistintamente donde el campo admite alguno de los dos (`PlantLoop` "Plant Loop Volume" es autocalculable y los ejemplos escriben "autosize"; en `AirTerminal:SingleDuct:VAV:Reheat` es al revés).
  - Un campo obligatorio en blanco que tiene valor por omisión no es error (el IDD de 8.0 tiene 279 campos así).
  - Los tipos de día de `Schedule:Week:Compact` aceptan "For:" y varios tipos en un campo, así que no se comparan contra la lista de opciones.
- 2c.4 (2026-11-23): pestaña nueva **Text**, entre Table y Constructions.
  - El IDF tal como está escrito, con CodeMirror 6 (solo lectura): números de línea, colores para nombres de clase, números, comentarios `!` y notas `!-`, y búsqueda con Ctrl/⌘+F.
  - Sincronizada con el inspector: al elegir un objeto en cualquier pestaña, el texto salta a su primera línea y resalta todas sus líneas; un clic en una línea de un objeto lo abre en el inspector (un clic entre objetos, en comentarios, no hace nada; arrastrar para seleccionar texto tampoco).
  - El worker guarda el texto decodificado y la primera y última línea de cada objeto (`session.textView()`).
  - Con `HospitalLowEnergy.idf` (4.4 MB) la pestaña abre en menos de un segundo y salta a un objeto de la línea 32,900 en unos 10 ms.
  - Dependencias nuevas, con versión exacta: `@codemirror/state`, `view`, `language`, `search` y `@lezer/highlight`. La pestaña se carga solo cuando se abre.
  - Pruebas: `tests/text.test.ts` (líneas de cada objeto) y `e2e/smoke.spec.ts`.
- 2c.6 (2026-11-23): la pestaña Summary ahora tiene tres secciones: **Overview** (lo que ya había), **Site and design days** y **Outputs**.
  - Site and design days: `Site:Location` con sus campos y un mapa del mundo dibujado en el visor (equirectangular, Natural Earth 1:110m, en `src/features/summary/worldLand.ts`; se carga solo al abrir la sección). Tabla de `SizingPeriod:DesignDay` (fecha, tipo de día, temperatura máxima, rango, humedad con el valor que corresponde a su tipo, presión, viento y modelo solar con su claridad o sus taub/taud). Fichas de `SizingPeriod:WeatherFileDays`/`WeatherFileConditionType` y de cada `RunPeriod` con todos sus campos. Tabla de `RunPeriodControl:SpecialDays` y fechas de `RunPeriodControl:DaylightSavingTime`.
  - Aviso del visor (no de EnergyPlus) si la zona horaria y la longitud difieren en más de 2 horas: casi siempre es un signo equivocado (oeste y sur son negativos).
  - Outputs: conteo de variables y medidores por frecuencia, en el orden del IDD, que sirve de filtro; tablas de `Output:Variable` (variable, clave, frecuencia, horario) y de medidores (`Output:Meter` y sus variantes); `Output:Table:SummaryReports`; fichas de `Output:Table:Monthly` con cada variable y su agregación; y las demás solicitudes y ajustes del grupo "Output Reporting" (SQLite, estilo de tablas, archivos de salida, dibujos…) con sus campos. Una frecuencia en blanco muestra el valor por omisión del IDD con la etiqueta "default".
  - Nombres de campo de 8.x: el medidor se llama "Name" hasta 8.x y "Key Name" desde 9.0.
  - Núcleo: `src/core/site.ts` (`siteView`) y `src/core/outputs.ts` (`outputsView`). Pruebas en `tests/site-outputs.test.ts` y `e2e/smoke.spec.ts`.
- 2c.2, parte C7 y C9 (2026-11-23): botón **Layers and cuts** en la vista 3D.
  - Mostrar u ocultar sombreados, ventanas y puertas, puntos de iluminación natural, cada nivel de piso y cada zona (con "all" y "none"). Se combina con el mostrar u ocultar de la leyenda.
  - Opacidad de las superficies opacas (15 % a 100 %), corte horizontal a una altura elegida (oculta todo lo que está arriba) y "Separate floors", que sube cada nivel su número de orden × la separación elegida. "Reset layers" regresa todo. El botón se marca cuando alguna capa está activa.
  - Nivel de una zona: la altura más baja de sus pisos (o de sus superficies), redondeada a 0.1 m, igual que en el diagrama de la red. Las ventanas y los sombreados de zona siguen a su zona; los sombreados de sitio y de edificio no tienen nivel y no se mueven.
  - C9: puntos de referencia de iluminación natural, como cuadros naranjas visibles a través de las superficies. Color nuevo "Space" cuando el archivo tiene `Space` (9.6+).
  - Núcleo: `daylightingPoints` en `buildGeometry` y en `geometryView()`, y `level` en cada superficie. Pruebas en `tests/daylighting.test.ts` y `e2e/smoke.spec.ts`.
- Ampliación de C7 (2026-11-24, pedida por el usuario para revisar condiciones de frontera entre superficies):
  - **Separar zonas (vista explotada):** "Separate: zones / floors". Con zones, cada zona se aleja del centro del modelo en las tres direcciones, el porcentaje elegido de la distancia entre ese centro y el centro de la zona (área ponderada de sus muros, pisos y techos). Ventanas, puertas y sombreados de zona se mueven con su zona; los sombreados de sitio y de edificio no. Así las dos caras de un muro entre zonas se separan y se ve el color de condición de frontera de cada una. Floors es la separación por niveles que ya había.
  - La cámara conserva la dirección desde la que mira y se aleja para que todo quepa al separar las partes; los botones Iso/Top/N/E/S/W encuadran el modelo separado.
  - **Pares interzona:** líneas del centro de cada superficie con frontera "Surface" al centro de la superficie que nombra: verde si se nombran mutuamente (una línea por par), naranja si la otra nombra a otra superficie, roja (corta, hacia afuera) si la otra no existe. Se omiten las superficies que se nombran a sí mismas y las ventanas o puertas sin objeto propio. La leyenda cuenta cada tipo. En `5ZoneAirCooledWithSpaces` los 18 pares cierran.
  - **Tipos de superficie** (muros, pisos, techos, plafones, ventanas, puertas, sombreados) en el panel, independientes del modo de color; solo aparecen los tipos que tiene el archivo. Reemplazan a las casillas "Shading" y "Windows and doors".
  - Cálculos en `src/features/viewer3d/explode.ts` (`explodeOffsets`, `pairLines`), probados en `tests/explode.test.ts` con un archivo hecho a mano que tiene un par correcto, dos que nombran a otra superficie, uno sin la otra cara y una partición que se nombra a sí misma.
- 2c.5, parte A6 (2026-11-24): abrir un IDF desde una dirección web.
  - `?url=` en la dirección del visor abre ese archivo al cargar la página, por ejemplo `https://altamarmx.github.io/idf-viewer/?url=https://github.com/NREL/EnergyPlus/blob/develop/testfiles/1ZoneUncontrolled.idf`. La dirección del archivo puede ir tal cual o codificada; todo lo que sigue a `url=` cuenta como la dirección, así que funciona aunque tenga `&`.
  - En la página de inicio, "Or open from a URL": un campo para pegar la dirección.
  - Los enlaces de GitHub (`github.com/…/blob/…` y `…/raw/…`) se convierten en su archivo de `raw.githubusercontent.com`, y los de Gist (`gist.github.com/usuario/id`) en `gist.githubusercontent.com/…/raw`, que es el primer archivo del gist. Las páginas de `github.com` no dejan que otro sitio las lea; `raw.githubusercontent.com` y `gist.githubusercontent.com` sí.
  - Al abrir un archivo desde una dirección, la barra del navegador queda con `?url=…`: recargar la página lo vuelve a abrir y el enlace se puede compartir. Los ejemplos de la galería también (`?url=examples/HospitalLowEnergy.idf`). Abrir un archivo local, pegar texto o volver al inicio quita el `?url=`.
  - Avisos claros cuando falla: el servidor no permite que otros sitios lean el archivo (CORS) o no hay conexión (para la página son el mismo error), el servidor responde con un error (404 not found…), la dirección devolvió una página web y no un IDF, o la dirección es `http://` y el sitio publicado es `https://` (el navegador no lo permite). Si falla, la dirección se queda en el campo para corregirla.
  - Privacidad: el navegador descarga el archivo directamente del servidor donde está, sin pasar por ningún servidor del visor. GitHub Pages sí recibe la dirección del archivo (no su contenido), porque va dentro de la dirección de la página.
  - Comprobado con archivos reales: el enlace de GitHub de `1ZoneUncontrolled.idf` de EnergyPlus abre; GitLab no permite que otros sitios lean sus archivos y da el aviso de CORS. La rama de desarrollo de EnergyPlus ya está en la versión 27.1; el visor la abre con el esquema de 26.2 y lo avisa.
  - Código: `src/features/gallery/remote.ts`. Pruebas en `tests/remote.test.ts` y tres en `e2e/smoke.spec.ts`. Playwright no aplica CORS a las respuestas que simula, así que la prueba del error simula una descarga fallida.
- C8 y H5 (2026-11-27): **diagnóstico de geometría**, con las mismas reglas y tolerancias que EnergyPlus 26.2.
  - Panel de problemas, categoría Geometry; en el 3D, modo de color "Geometry problems" (error, aviso, sin problema), capa "Normals (outward side)" con una flecha hacia el lado exterior de cada superficie, y los mensajes de la superficie seleccionada en su recuadro.
  - Núcleo: `src/core/geometry/checks.ts` (`geometryChecks`, `zonePolygons`); `buildGeometry` los deja en `geometry.issues`.
  - **Comprobado:** `make_oracles.py` guarda los avisos de geometría del `.err` (con `Output:Diagnostics, DisplayExtraWarnings`) y `tests/geometry-checks.test.ts` exige que el visor encuentre exactamente los mismos, ni uno más ni uno menos, en los 8 ejemplos y en los archivos de prueba. Los ejemplos no tienen ninguno, salvo una zona abierta en `ClockwiseLowerLeft.idf`. Archivo de prueba nuevo `tests/fixtures/geometry/Defects.idf`, con un defecto por zona.
- Reglas de EnergyPlus confirmadas en C8 (con barridos de valores para encontrar cada umbral):
  - Vértices a menos de 1 cm del siguiente: EnergyPlus quita uno (aviso). Después quita los que están en línea recta con sus vecinos (aviso). Si quedan menos de 3, la superficie es "degenerada" (error severo).
  - Área menor a 0.001 m²: aviso "Very small surface area" (también en ventanas).
  - Superficie no plana: distancia de los vértices al plano de Newell que pasa por su promedio (para una esquina movida d en un cuadro, d/4). Más de 0.1 mm: aviso; más de 10 mm: error severo.
  - Techos y plafones: inclinación mayor a 80° "mal orientado"; mayor a 90° "volteado" (EnergyPlus invierte los vértices). Pisos: menor a 158° "mal orientado"; menor a 90° "volteado". Los muros no se revisan.
  - Pares interzona: áreas que difieren más del 2 % (es relativo: igual en 9 y en 100 m²). Solo en muros: orientación a más de 1° de opuesta, e inclinaciones que no suman 180° ± 1°. Los pares horizontales (piso y plafón) no se revisan en orientación ni inclinación.
  - Ventana o puerta que se sale de su superficie base: aviso "Base surface does not surround subsurface". Una ventana fuera del plano de su muro (10 cm) **no** la reporta EnergyPlus; el visor sí, como revisión propia, si pasa de 1 cm.
  - Zona que no cierra (cada arista debe estar en exactamente dos superficies): aviso, aunque el volumen esté escrito en el objeto Zone. Para decidirlo, EnergyPlus agrega la cara del otro lado de las superficies con frontera "Zone" que apuntan a la zona (así cierran las zonas del edificio de departamentos) e ignora los pares interzona con los dos lados en la misma zona (muros entre espacios de una zona, como en la Zona 3 de `5ZoneAirCooledWithSpaces`).
  - Volumen de una zona que no cierra: área de piso × altura de plafón (promedio de techos menos promedio de pisos), no la altura total. Antes de calcular el volumen, EnergyPlus invierte techos y pisos volteados. El visor ahora hace las dos cosas.
  - Sin comprobar: si EnergyPlus revisa también las superficies de sombreado (el visor no las revisa).
- Reglas usadas en C9 (**confirmadas** el 2026-11-27: los 51 puntos de `HospitalLowEnergy`, la oficina pequeña y `RotatedRelative.idf` coinciden con los que EnergyPlus dibuja en su DXF, a 1 cm):
  - `Daylighting:ReferencePoint` (8.6+, con "Zone or Space Name" desde 9.6) y, antes de 8.6, los dos puntos que traía `Daylighting:Controls`. Un punto en un `Space` se dibuja en la zona de ese espacio.
  - Con "Daylighting Reference Point Coordinate System" Relative (el valor por omisión) el punto se transforma como los vértices de su zona: rotación y origen de la zona y luego el norte del edificio. Con World se usa tal cual.
  - Z en blanco usa el valor por omisión del IDD (0.8 m).
  - `make_oracles.py` lee la posición de cada punto del DXF que escribe EnergyPlus (un círculo con el nombre del punto en un comentario). `RotatedRelative.idf` tiene ahora dos puntos en su zona girada (−20°, origen (30, 0, 0.5), norte del edificio 30°), uno con Z en blanco: EnergyPlus lo pone a 0.5 + 0.8 m.
- 2c.5, parte A5 (2026-11-27): **lectura de epJSON**. Se abre igual que un IDF (elegir, arrastrar, pegar el texto o `?url=`) y se convierte al mismo modelo interno, así que todas las pestañas funcionan igual. El encabezado dice "epJSON", la pestaña Text muestra el JSON con sus colores y sigue al inspector, y los problemas apuntan a la línea del objeto o del campo en el JSON. La galería tiene `1ZoneUncontrolled.epJSON`.
  - Núcleo: `src/core/parser/epjson.ts`, un lector de JSON propio que guarda la línea de cada clave y los números tal como están escritos ("0.0" sigue siendo "0.0"). `openFile` lee primero la versión (`Version` → `version_identifier`), carga el esquema de esa versión y con él pone cada campo en su lugar del IDD.
  - Abrir `HospitalLowEnergy` en epJSON (4.4 MB) tarda lo mismo que el IDF, unos 80 ms en las pruebas.
  - Avisos: un campo que no existe en la clase (con su línea) y un JSON roto ("not valid JSON… (line N)"). Una clase que no está en el esquema, o un archivo sin versión, conserva sus campos en el orden del archivo.
- Reglas de epJSON **confirmadas** con EnergyPlus 26.2:
  - Nombre de cada campo: el del IDD en minúsculas, con cada grupo de otros caracteres cambiado por "_" (un paréntesis al final deja "_" al final: "(taub)" → "taub_"). En los campos extensibles se quita el número ("Vertex 1 X-coordinate" → "vertex_x_coordinate") y van en un arreglo de grupos (`vertices`, `data`, `extensions`…; el visor no necesita el nombre del arreglo). Coincide con `Energy+.schema.epJSON` en todas las clases (la prueba lo revisa cuando EnergyPlus está instalado).
  - La clave de cada objeto es su campo Name; en las clases sin Name la clave no se usa. Excepciones: en `ZoneHVAC:TerminalUnit:VariableRefrigerantFlow` y `AirConditioner:VariableRefrigerantFlow` la clave es el primer campo aunque no se llame Name.
  - `MaterialProperty:GlazingSpectralData` y `Site:SpectrumData` escriben sus primeros grupos como campos sueltos (`wavelength_1`… o `wavelength_1`, `spectrum_2`) y el arreglo sigue después de ellos.
  - `GroundHeatTransfer:*:XFACE`/`YFACE`/`ZFACE` no tienen campos en epJSON (son del preprocesador de suelo).
  - EnergyPlus ordena clases, objetos y campos alfabéticamente. Tanto el visor como EnergyPlus usan ese orden, así que no cambia nada que dependa del orden.
  - Comprobado con 20 archivos (los 8 ejemplos y 12 de prueba) convertidos con `ConvertInputFormat`: mismos objetos que su IDF, y en los 6 que se guardan (`tests/fixtures/epjson/` y la galería) también la misma geometría, horarios, ocupantes y problemas. La única diferencia la pone el convertidor: escribe "Autosize" en algunos campos que decían "AUTOCALCULATE", que EnergyPlus toma igual.
  - Limitación: solo hay convertidor de 26.2 en esta computadora, así que no se probó un epJSON de 9.x o 22.x. La regla de nombres es la misma en todas las versiones que tienen epJSON (EnergyPlus genera el esquema epJSON del IDD con el mismo programa desde la 9.0).

### Fase 3 · Extras de ventilación

- [x] 3.1 Gráfica polar de Cp (L9), con la sintaxis de 8.x y de 9.0+.
- [x] 3.2 Red de flujo entre zonas (L11).

**Notas de la fase 3** (cerrada el 2026-11-27 junto con la 2b):
- 3.1: sección nueva **Wind** en Ventilation.
  - Tabla de nodos externos con altura, viento local entre viento del clima, de dónde salen los Cp, tipo de ángulo, simetría y superficies que usan cada nodo. Al hacer clic en un nodo se ve su gráfica polar; "Compare all nodes" los encima.
  - Gráfica polar: Cp contra dirección del viento, con los valores de entrada como puntos, el círculo Cp = 0 punteado y, en ángulo absoluto, una línea hacia donde mira cada fachada. La misma gráfica aparece en la ficha de cada abertura.
  - Aviso cuando una superficie mira lejos (más de 45°) de la dirección donde su nodo tiene el Cp más alto. En la casa de ejemplo, el techo este usa el nodo de la fachada sur.
  - Perfil de viento del sitio: exponente y capa límite del terreno o de `Site:HeightVariation`, datos de `Site:WeatherStation`, y gráfica del viento local contra la altura con los nodos marcados.
  - Con `SurfaceAverageCalculation` (como en tu archivo) dice que EnergyPlus calcula los Cp y que el visor todavía no reproduce ese cálculo (L10, a futuro).
- Sintaxis cubiertas: 8.0–8.7 (el nodo nombra un `WindPressureCoefficientValues`; el arreglo de direcciones también está en `AirflowNetwork:SimulationControl`), 8.8+ (valores, curva o tabla, con simetría y ángulo relativo), `Table:OneIndependentVariable` (hasta 9.1) y `Table:Lookup` (9.2+). Curvas dibujadas: `Curve:Linear`, `Quadratic`, `Cubic`, `Quartic` y `Exponent`; otras se nombran pero no se dibujan. Tablas que leen un archivo externo no se dibujan.
- `make_oracles.py` ahora también guarda las tablas "Environment:Site Atmospheric Variation" y "Environment:Weather Station" del `.eio`; la prueba "site wind profile matches EnergyPlus" las compara cuando existan.
- Reglas usadas en 3.1 (**confirmadas** el 2026-11-27 con EnergyPlus 26.2; ver abajo):
  - Viento local: V(z) = V<sub>clima</sub> · (δ<sub>est</sub>/z<sub>est</sub>)^α<sub>est</sub> · (z/δ)^α; cero en z ≤ 0. Estación por omisión: 10 m, α 0.14, δ 270 m.
  - Terreno: Country 0.14/270 m, Suburbs 0.22/370 m, City 0.33/460 m, Ocean 0.10/210 m, Urban 0.22/370 m.
  - `Site:HeightVariation` reemplaza solo los campos que escribe; un campo en blanco antes del último escrito toma el valor por omisión del IDD (0.22 y 370 m). **Se confirma con el `.eio` de `Wind.idf`.**
  - `WindPressureCoefficientValues`: interpolación lineal entre direcciones y, después de la última, de regreso a la primera en 360°.
  - Simétrico: de 180° a 360° se usa el valor de 360° − ángulo. Relativo: el ángulo se mide desde la normal de la fachada.
  - Ángulo absoluto: dirección de donde viene el viento, en sentido horario desde el norte, igual que en el archivo de clima.
- Cómo se confirmaron:
  - El perfil del sitio (exponente, capa límite, altura y coeficientes de la estación) coincide con las tablas del `.eio` en los 8 ejemplos y en `Wind.idf`, incluido `Site:HeightVariation` que solo da el exponente.
  - Cada curva, tabla o lista de Cp evaluada en las direcciones de EnergyPlus coincide con la que reporta el `.eio` ("AirflowNetwork Model:Wind Pressure Coefficients"), incluidos los límites de salida de la curva y la extrapolación constante de la tabla. EnergyPlus lista la fuente sin la simetría del nodo.
  - Simetría, ángulo relativo e interpolación: con un año de `Wind.idf` a paso de tiempo, el Cp que usó EnergyPlus (presión de viento del nodo ÷ ½ ρ V², con V el viento local a la altura del nodo) coincide **exactamente** con las reglas del visor en los 4 nodos de fachada, en 32 000 pasos. Sin la simetría el error sería de 0.12 a 0.17. La interpolación es directa sobre las direcciones dadas (no remuestrea a 30°, aunque el `.eio` las liste cada 30°).
  - Con `SurfaceAverageCalculation`, el `.eio` trae los Cp que EnergyPlus calcula para cada fachada (`!WPCTABLE1`…); quedan en la referencia de `Windows.idf` para cuando se haga L10.
- 3.2: sección nueva **Network** en Ventilation (entre "Airflow network" e "Infiltration and ventilation"). Funciona también sin AirflowNetwork: entonces muestra solo `ZoneMixing` y `ZoneCrossMixing`.
  - Diagrama (gráfica `graph` de ECharts) con las zonas en su posición en planta, norte arriba, y cada nivel de piso en una columna aparte ("Level 0.0 m", "Level 3.0 m"…). Los nodos exteriores van alrededor, hacia donde miran sus superficies; los de techo, arriba. Zonas sin geometría: en círculo. Zoom y arrastre; las etiquetas que se enciman se ocultan.
  - Una conexión por par de nodos y tipo de componente, con los colores de AirflowNetwork del 3D. Flecha en extractores (`exhaustfan`) y en `ZoneMixing` (de la zona fuente a la que recibe); doble flecha en `ZoneCrossMixing`; las mezclas van en línea punteada. El grosor crece con el número de superficies.
  - Clic en una zona o en un nodo exterior → inspector. Clic en una conexión → la tabla "Connections" muestra solo esa (From, To, tipo, superficies u objetos, Cd y flujo de diseño). Cada superficie abre su ficha AirflowNetwork.
  - Avisos: zona con `AirflowNetwork:MultiZone:Zone` sin superficies en la red, nodo exterior que nadie usa (como `EFacade` en la casa), superficie interzona cuya otra zona no existe o no está en la red, superficie de la red con frontera que no es exterior ni interzona, y la lista de zonas que quedan fuera.
  - Núcleo: `src/core/airflow/network.ts` (`flowNetwork`), `session.network()` y `network()` en el worker. Acomodo: `src/features/ventilation/networkLayout.ts`.
  - Archivo de prueba `tests/fixtures/ventilation/Network.idf` (ver su README) y pruebas en `tests/network.test.ts` y `e2e/smoke.spec.ts`.
- Reglas usadas en 3.2 (de la documentación de EnergyPlus; EnergyPlus no reporta la red en un formato que se compare todavía):
  - El otro lado de una superficie de la red sale de su frontera: `Outdoors` → su nodo exterior (Cp `Input`) o la fachada a la que mira (`SurfaceAverageCalculation`); `Surface` → la zona de la superficie pareja (para una ventana o puerta sin pareja propia, la de su muro base); `Zone` → esa zona.
  - Un solo `AirflowNetwork:MultiZone:Surface` cubre los dos lados de un par interzona.
  - Fachada: la de la superficie con su azimut e inclinación (techo si la inclinación es menor de 60°, piso si es mayor de 120°), igual que en la tabla de ventanas. Con North Axis de 30° el frente de `5ZoneAirCooledWithSpaces` mira a 210° y sigue siendo sur.
  - Nivel de una zona: la altura más baja de sus pisos, redondeada a 0.1 m. Posición: centro de sus pisos ponderado por área.

### Fase 4 · Instalable

- [ ] 4.1 PWA con vite-plugin-pwa: manifiesto, íconos, funcionamiento sin conexión y apertura de `.idf` con doble clic (K5). Hay que decidir si al instalar se descargan todos los esquemas o solo los de las versiones que se vayan abriendo.

### Fase 5 · Sol y sombras

Se adelantó a la fase 4 a petición del usuario (2026-11-28).

- [x] 5.1 Posición del sol con las fórmulas de EnergyPlus, sombras proyectadas en el 3D y trayectoria solar (C10).
- [ ] 5.2 Comparar la altura y el acimut del sol con los que reporta EnergyPlus (`make_oracles.py --annual tests/fixtures/sun/Tower.idf` en la computadora con EnergyPlus).

**Avance de la fase 5 (se completa al cerrar la fase):**
- 5.1 (2026-11-28): botón **Sun and shadows** en la vista 3D.
  - Casillas Shadows, Ground y Sun path. Al abrir el panel por primera vez se encienden las sombras y la trayectoria.
  - Fecha con un deslizador y botones para el 21 de marzo, junio, septiembre y diciembre; hora en pasos de 10 minutos; "Play the day" recorre el día de la salida a la puesta del sol. Al abrir el panel empieza en la fecha de hoy a las 12:00.
  - La hora es la estándar local, como en EnergyPlus; si ese día tiene horario de verano (`RunPeriodControl:DaylightSavingTime`), se muestra también la hora del reloj.
  - Muestra la altura y el acimut del sol (en sentido horario desde el norte), la salida y la puesta del sol, y `Site:Location` con un enlace al inspector.
  - **Sombras:** la luz del sol con *shadow mapping* de three.js, como SketchUp. Todas las superficies opacas hacen sombra y la reciben; las ventanas la reciben pero no la hacen, porque son vidrio. Los sombreados delgados hacen sombra por las dos caras. Lo que se oculta con las capas o la leyenda no hace sombra. La vista del sol se ajusta al modelo y a su sombra en el suelo, para que los bordes salgan nítidos. Con el sol bajo el horizonte todo queda en sombra.
  - **Suelo:** un cuadrado que recibe las sombras, de 2.5 veces la diagonal del modelo de lado (mínimo 30 m), a z = 0 si el modelo llega ahí (un sótano queda debajo) o bajo el punto más bajo del modelo. En lugar de la cuadrícula.
  - **Trayectoria solar:** domo con radio de 1.3 veces la mitad de la diagonal del modelo, centrado en el suelo. Tiene los arcos del día 21 de cada mes, una línea por hora (la figura de ocho que traza el sol a esa hora durante el año), el arco del día elegido, el sol, el horizonte con marcas cada 10° y los puntos cardinales. Las horas se escriben sobre el arco del equinoccio, donde quedan a 15° entre sí; las horas que solo existen en verano, sobre el arco del solsticio de verano.
  - Notas del panel: `Building` con `MinimalShadowing`; `ShadowCalculation` con `Scheduled` o `Imported`; con `Periodic`, qué días promedia EnergyPlus para la fecha elegida y cuántos grados más alto o más bajo queda su sol al mediodía; con `Timestep`, que usa el sol de cada día; y cuándo usa EnergyPlus la ubicación del archivo de clima.
  - Sin `Site:Location` no se puede colocar el sol y el panel lo dice.
  - La barra del 3D y el panel abierto quedan en una columna: si la barra ocupa dos filas, el panel baja (antes la tapaba).
  - Con `HospitalLowEnergy.idf`, un cuadro con sombras tarda unos 6 ms.
  - Código: `src/core/solar/sun.ts` (sol), `src/core/solar/settings.ts` (`sunView`: ubicación, `Building`, `ShadowCalculation` y periodo de simulación), `src/features/viewer3d/sunPath.ts` (trayectoria), `SunPanel.tsx` y `scene.ts` (`setSun`, `setSunPath`).
  - Pruebas: `tests/sun.test.ts` y, en `e2e/smoke.spec.ts`, "sun and shadows". La prueba en navegador coloca el sol en tres fechas y horas y lee el brillo de la imagen en puntos del suelo. Por ejemplo: a las 12:00 del 21 de marzo, la sombra de la torre de 12 m debe medir 12 / tan(50.2°) = 10 m hacia el norte; los puntos sobre la sombra deben verse oscuros y los de más allá de su punta y a sus lados, claros. Se comprobó que la prueba falla si se invierte el este y el oeste del sol.
  - Archivo de prueba `tests/fixtures/sun/Tower.idf` (ver su README).
- Corrección del 2026-11-28 (la encontró el usuario con su archivo: la fachada sur no recibía el sol):
  - Los triángulos con que se dibuja cada superficie quedaban al revés cuando la superficie mira hacia un lado negativo (sur, oeste o abajo): al proyectar el polígono al plano donde es más grande, la proyección lo refleja. Para el 3D esas caras miraban hacia adentro, así que nunca recibían el sol. Sin sol no se notaba, porque la luz de cielo no depende de la dirección; las sombras proyectadas sí estaban bien.
  - Ahora `triangulate` (`src/core/geometry/polygon.ts`) voltea cada triángulo que no gira en el sentido de la normal de su superficie. Prueba nueva en `tests/geometry.test.ts` con 6 archivos (la torre, la casa, la geometría simplificada, el edificio girado 30° y los dos archivos de reglas de vértices); sin la corrección falla en los 6.
  - La prueba en navegador también revisa los muros: desde el suroeste, el muro sur debe verse 1.3 veces más claro al mediodía que a las 17:00, y el oeste al revés.
  - Más contraste entre sol y sombra: luz de cielo 1.0 (antes 1.35) y sol 2.6 (antes 1.9). Un muro de frente al sol se ve claramente más claro que uno en sombra.
- Reglas usadas en 5.1 (del código fuente de EnergyPlus 26.2, `WeatherManager.cc` y `SolarShading.cc`; la posición del sol, **pendiente de confirmar** con EnergyPlus en la 5.2):
  - Declinación y ecuación del tiempo: series de Fourier de `CalculateDailySolarCoefficients` (SUN3), con el día del año (1 = 1 de enero; en año bisiesto cuenta el 29 de febrero) como ángulo 2π·día/366. Vienen de BLAST y TARP, con datos de Threlkeld (1970).
  - Ángulo horario: 15 × (12 − (hora + ecuación del tiempo)) + (15 × zona horaria − longitud), en hora estándar. El horario de verano no mueve el sol.
  - EnergyPlus reporta el sol al final de cada timestep (a la mitad de la hora si hay un timestep por hora).
  - Sin refracción: la salida y la puesta del sol son cuando el centro del sol cruza el horizonte.
  - Comparado con el algoritmo SPA del NREL en su caso de prueba (Golden, Colorado, 17 de octubre de 2003, 12:30:30): la fórmula de EnergyPlus pone el sol 0.33° más alto (su declinación está desfasada como un día) y el acimut difiere 0.02°. En un muro de 3 m eso mueve la sombra unos 4 cm.
  - **Sombras en la simulación:** con `ShadowCalculation` "Periodic" (el valor por omisión, cada 20 días), EnergyPlus calcula las sombras de cada periodo con el promedio de la declinación y de la ecuación del tiempo de sus días. Los periodos empiezan el primer día del periodo de simulación, y el último se corta al final. Con un periodo que empieza el 1 de enero, el 21 de marzo usa el sol promedio del 2 al 21 de marzo: al mediodía queda 3.7° más bajo que el real. El visor dibuja el sol real de la fecha y lo explica en la nota.
  - **Ubicación:** en los periodos con archivo de clima, EnergyPlus usa la ubicación del clima si difiere de `Site:Location` en más de 1° de latitud o longitud, en la zona horaria o en más de 10 % de la elevación, salvo que `Site:Location` tenga "Keep Site Location Information" = Yes (26.2).
  - `ShadowCalculation` de 8.0 a 9.2: "Calculation Method" (AverageOverDaysInFrequency o TimestepFrequency) y "Calculation Frequency"; desde 8.9, "External Shading Calculation Method" (ScheduledShading o ImportedShading). Desde 9.3: "Shading Calculation Method" y "Shading Calculation Update Frequency Method". Una frecuencia de 0 o menos es 20; arriba de 31 EnergyPlus solo avisa.
  - `MinimalShadowing`: EnergyPlus no calcula sombras exteriores, salvo las del remetimiento de ventanas y puertas.
- `make_oracles.py --annual` ahora también corre `tests/fixtures/sun/` y guarda en `timestep.site` la altura y el acimut del sol en cada timestep. La prueba "solar position against EnergyPlus" los compara (con tolerancia de 0.01°) cuando exista `tests/oracles/Tower.annual.json`.

### Fase 6 · Grafo de dependencias

Se adelantó a la fase 4 a petición del usuario (2026-11-28). No necesita EnergyPlus.

- [x] 6.1 Pestaña Dependencies: el objeto al centro, lo que lo usa a la izquierda y lo que usa a la derecha, por niveles (B9).

**Notas de la fase 6 (cerrada el 2026-11-28):**
- Pestaña **Dependencies**, entre Text y Constructions. Sigue al objeto elegido en cualquier pestaña, en la búsqueda o en el inspector; el inspector tiene además un enlace "dependencies" que abre la pestaña.
- Columnas por nivel: el objeto al centro; a la izquierda lo que lo usa (nivel −1), lo que usa a esos (−2)…; a la derecha lo que usa (1), lo que usan esos (2)… "Used by" y "Uses" van de 1 a 3 niveles; al abrir, 2 y 2. Cada objeto aparece una vez por lado, en el primer nivel donde se alcanza. Una pareja interzona aparece a los dos lados, porque cada superficie nombra a la otra.
- Las flechas van del objeto que nombra al nombrado; al pasar el ratón muestran los campos que hacen la referencia (por ejemplo "Construction Name"). Solo se dibujan entre niveles vecinos; otras referencias entre cajas se ven al poner una de ellas al centro.
- Cajas con el color de la familia de su grupo del IDD (geometría azul, construcciones café, horarios morado, cargas internas rojo, ventilación y AFN verde azulado, iluminación natural amarillo, sitio y simulación verde, salidas gris, curvas oliva, EMS azul grisáceo, HVAC rosa), con su leyenda. Los objetos sin nombre (`Output:Variable`, por ejemplo) muestran sus dos primeros valores: "* · Zone Mean Air Temperature".
- Un clic en una caja la pone al centro y la abre en el inspector; "Back" regresa al centro anterior.
- Más de 10 objetos de una clase en un mismo nivel se juntan en una caja ("13 × Output:Variable") que no se sigue hacia afuera hasta que se abre con un clic.
- Referencias rotas del lado derecho: caja roja "Not found: …" con la lista de nombres donde se buscó. Los materiales, construcciones, horarios y curvas que nada usa (la misma regla del panel de problemas, H4) llevan la marca "not used".
- Zoom de 40 % a 100 %. Se dibujan como mucho 400 cajas y lo dice si se corta.
- Las referencias son las del IDD de la versión del archivo (`\reference` y `\object-list`), las mismas del inspector (B5). Lo que el IDD no declara como referencia no aparece (por ejemplo, nombres dentro de programas EMS).
- Con `HospitalLowEnergy.idf`, el horario `ALWAYS_ON` (475 usuarios) con 3 niveles por lado tarda 18 ms y queda en 50 cajas.
- Se propuso dibujarlo con ECharts; se hizo con cajas HTML y flechas SVG, porque así cada caja es un botón (se navega con teclado y se prueba fácil) y no hace falta cargar la librería de gráficas.
- El mapa de clases (qué clases apuntan a cuáles en todo el archivo) quedó fuera: en archivos grandes es una maraña difícil de leer. Se puede retomar si hace falta.
- Código: `src/core/model/dependencies.ts` (`dependencyGraph`), `session.dependencies()` y `dependencies()` en el worker; `src/features/dependencies/DependenciesTab.tsx`. Pruebas en `tests/dependencies.test.ts` (niveles, profundidad, grupos, pareja interzona, referencia rota y objeto sin uso) y dos en `e2e/smoke.spec.ts`.

### A futuro

En este orden: archivos recientes (K6), y luego, según interés, L10, D7 y HVAC (G1–G4).

## 7. Riesgos y cómo se cubren

| Riesgo | Cómo se cubre |
|---|---|
| Casos raros de los horarios (interpolación, años bisiestos, festivos, horario de verano) | Comparación hora por hora contra EnergyPlus (2a.2) |
| Geometría con reglas poco comunes (coordenadas relativas, rotaciones, vértice inicial distinto) | Comparación de vértices y áreas contra EnergyPlus (1.4) |
| Cambios de nombre de clases y campos entre versiones | Archivos de prueba de 8.x, 9.x y 22+; casos conocidos en §2 |
| Las referencias de EnergyPlus solo existen para 26.2 | Para versiones antiguas se prueban la lectura, los nombres de campo y la consistencia de la geometría, no los valores calculados |
| Rendimiento con archivos grandes | `HospitalLowEnergy.idf` como prueba fija, worker, geometría agrupada y tablas que solo dibujan lo visible |
| Colores exactos de OpenStudio | Se toman de su código fuente; si alguno no se encuentra, se usa un color cercano y se documenta |

## 8. Ideas nuevas

> Si se te ocurre algo más, agrégalo aquí y lo integro a una fase.

- …

## 9. Dónde vamos (2026-11-28)

**Fase 6 (grafo de dependencias, B9) terminada y publicada** el 2026-11-28: pestaña Dependencies.

**Fase 5 (sol y sombras, C10), adelantada a la 4:** la 5.1 está hecha (2026-11-28): sol con las fórmulas de EnergyPlus, sombras proyectadas como en SketchUp y trayectoria solar, en el botón "Sun and shadows" del 3D. Falta la **5.2, en la computadora con EnergyPlus**: correr `uv run tools/make_oracles.py --annual tests/fixtures/sun/Tower.idf`, revisar que la prueba "solar position against EnergyPlus" pase (hoy se salta), pasar las reglas de la 5.1 a "Notas de la fase 5" y cerrar la fase.

**Publicado** en https://altamarmx.github.io/idf-viewer/: fases 0, 1, 2a, 2b, 2c, 3 y 6 terminadas; la 5 a falta de la 5.2. Pestañas: Summary, 3D, Table, Text, Dependencies, Constructions, Ventilation, Schedules, Loads y Problems. Lo último (2026-11-27): lectura de epJSON (A5), con la que se cerró la fase 2c; aperturas de ventanas en el 3D, al máximo o en una fecha y hora, y gráfica anual de cuándo puede abrir cada ventana del AFN (notas de la fase 2b), diagnóstico de geometría (C8/H5), cierre de las fases 2b y 3, y horarios y cargas por timestep, graficados en escalones (corrección en las notas de la fase 2a). Antes (2026-11-24): vista explotada por zonas y pares interzona en el 3D, y apertura desde una URL (A6).

**Fases 2b y 3 cerradas el 2026-11-27** con EnergyPlus 26.2 (ver sus notas): referencias regeneradas, las 3 pruebas que se saltaban ahora comparan, reglas confirmadas o corregidas, y cinco validaciones nuevas del AFN que EnergyPlus exige.

Lo que sigue:

1. **Cerrar la fase 5** (5.2, en la computadora con EnergyPlus 26.2; ver arriba).
2. **Fase 4 (instalable):** no necesita EnergyPlus. Antes de empezar hay que decidir si al instalar se descargan los esquemas de las 27 versiones (unos MB más, una sola vez) o solo los de las versiones que se vayan abriendo.

**Pendiente menor:** la rama de desarrollo de EnergyPlus ya está en la versión 27.1. Hoy el visor la abre con el esquema de 26.2 y lo avisa. Cuando salga la 27.1 oficial, instalarla y correr `tools/fetch_idds.py` y `tools/idd2json.py`.

**Tu IDF de prueba (`examples/1ra_Airflow.idf`) es privado:** está en `.git/info/exclude` y no se sube al repositorio, que es público. Por la misma razón no se generan sus referencias de EnergyPlus (`tests/oracles/1ra_Airflow*.json`), porque tendrían datos de tu edificio. Como no está en el repositorio, en la otra computadora hay que copiarlo a mano a `examples/` y, **antes de cualquier commit**, agregar estas dos líneas a `.git/info/exclude`:

```
examples/1ra_Airflow.idf
tests/oracles/1ra_Airflow*
```

### Cómo seguir en otra computadora

1. Instala git, Node.js 22 o más nuevo (GitHub usa la 24) y [uv](https://docs.astral.sh/uv/).
2. Descarga el proyecto:
   ```sh
   git clone https://github.com/AltamarMx/idf-viewer.git
   cd idf-viewer
   npm ci      # librerías del visor
   uv sync     # Python para las herramientas de desarrollo
   ```
3. Revisa que todo pasa, igual que en GitHub:
   ```sh
   npm run lint && npm run typecheck && npm test && uv run pytest
   PW_CHANNEL=chrome npm run e2e   # pruebas en navegador con tu Chrome
   ```
   Sin Chrome instalado: `npx playwright install chromium` y luego `npm run e2e`.
4. `npm run dev` abre el visor en tu computadora.

No hace falta descargar nada de EnergyPlus para trabajar: los esquemas (`public/schemas/`) y las referencias (`tests/oracles/`) ya están en el repositorio. **EnergyPlus 26.2** solo se necesita para regenerar referencias (`tools/make_oracles.py`) o esquemas (`tools/fetch_idds.py` y `tools/idd2json.py`). Los scripts lo buscan en `/Applications/EnergyPlus-*`; en otra ubicación se indica con `--energyplus`.

La conversación con Claude y sus notas se quedan en la computadora anterior. Lo necesario para continuar está en este archivo y en `CLAUDE.md`, que Claude Code lee al abrir la carpeta. Para retomar, abre Claude Code en la carpeta del proyecto y pregunta en qué vamos.
