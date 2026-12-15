# Pelotheta Θ (Fútbol): funciones completas e identidad visual

## 0. Cómo leer este documento

Este documento describe la página web Pelotheta Θ (https://pelotheta-futbol.vercel.app). Está escrito para una inteligencia artificial que no puede ver la página: todo lo visual está explicado con palabras, medidas y colores hexadecimales. Sirve como única fuente para generar resumen de audio, presentación, video, mapa mental, informe, tarjetas didácticas, cuestionario, infografía y cómic.

Estructura:

1. Qué es el producto.
2. Recorrido y elementos comunes.
3. Las diez interfaces, función por función.
4. Páginas secundarias.
5. Métricas propias y modelos, con fórmulas.
6. Datos, niveles de confianza y tecnología.
7. Identidad visual completa.
8. Voz y textos de la marca.
9. Guía para cada formato a generar.
10. Glosario.
11. Preguntas y respuestas verificables.
12. Anexos: lista completa de gráficos, situaciones, estadísticas, vistas y conclusiones.

Reglas para quien genere contenido a partir de este documento:

- Nombre exacto: **Pelotheta Θ**. Une «pelota» con la letra griega theta (Θ).
- No inventar cifras, clubes, usuarios, premios ni clientes. Los números de ejemplo están marcados como ejemplo.
- No es un sitio de apuestas: no muestra cuotas ni recomienda apostar.
- No decir que usa inteligencia artificial generativa: usa estadística y aprendizaje automático clásico (regresión, K-means, Poisson).
- Cuando falta un dato se dice «n/d» (no disponible). Nunca se reemplaza por 0.
- Usar español rioplatense, con voseo («elegí», «mirá», «compará»).

## 1. Qué es Pelotheta Θ

### 1.1 En una frase

Sistema de análisis de datos de fútbol: junta datos de partidos y jugadores, calcula estadísticas y métricas propias, y las muestra en diez interfaces conectadas.

### 1.2 En un párrafo

Pelotheta Θ es una sala de estadísticas con calidad de transmisión deportiva, construida desde cero con datos gratuitos. Un pipeline en Python baja los datos de varias fuentes, los limpia, los cruza, los valida, calcula veinticuatro métricas propias y entrena tres modelos. La web los muestra en tablas, gráficos, comparaciones, fichas, predicciones e informes de ojeador. Cada número dice de dónde sale, qué significa y cómo se calcula.

### 1.3 Origen y alcance

- Proyecto de portfolio, sin fines comerciales, hecho en Argentina.
- Empezó con Boca Juniors 2026. Hoy funciona con los clubes con datos cargados de los diez países de la Conmebol.
- La interfaz es una sola para todos los clubes: al cambiar de club cambian los datos, no el diseño.
- Hay selector de temporada, con historial que llega hasta 1985 según el club y la liga. Las temporadas viejas tienen menos datos.

### 1.4 Para quién es

- **Reclutadores** de puestos de análisis de datos, sobre todo deportivos: ver un producto completo, de la fuente a la pantalla.
- **Analistas**: comparar, buscar reemplazos, detectar necesidades.
- **Hinchas curiosos**: entender a su equipo más allá del resultado.

### 1.5 Qué problema resuelve

Los datos de fútbol están repartidos entre sitios, con nombres distintos para el mismo jugador, sin explicación de las fórmulas y sin aviso cuando falta algo. Pelotheta Θ los junta, los unifica, explica cada cifra y muestra los huecos.

### 1.6 Principios

1. Cada número se gana la confianza: fuente, nivel y fórmula a la vista.
2. El hueco se muestra: «n/d» con el motivo, nunca un cero falso.
3. Claridad de transmisión: lo importante se lee de un vistazo.
4. El movimiento comunica un estado; no es adorno.
5. Todo se puede explicar en una entrevista: modelos simples, honestos y medidos.

### 1.7 Números del producto

| Qué | Cuánto |
|---|---|
| Interfaces | 10 |
| Países | 10 |
| Gráficos del catálogo | 106, en 17 categorías |
| Tarjetas de situaciones | 132, en 11 categorías |
| Estadísticas del catálogo | 344 (160 de jugador, 184 de equipo) |
| Vistas armadas de estadísticas | 25 |
| Reglas de conclusiones automáticas | 105 |
| Métricas propias | 24, en 6 familias |
| Modelos entrenados | 3: valor de mercado, alternativas y predictor |

No todos los clubes tienen datos para todo el catálogo. Ejemplo visto en la página publicada: Boca Juniors 2026 muestra 103 de los 106 gráficos con datos.

## 2. Recorrido y elementos comunes

### 2.1 Recorrido de quien entra

1. Entra a la portada animada, que cuenta qué es el sistema.
2. Toca «Empezar» o «Elegir equipo».
3. Elige país, categoría, equipo y temporada.
4. Ve el símbolo Θ animado con «Cargando (club)…».
5. Llega a las interfaces del club y se mueve por las pestañas.
6. Entra al detalle: de un equipo a un partido, de una tabla a un jugador, de una celda a la estadística desglosada.
7. Descarga imágenes, tablas o Excel, o comparte el enlace.

### 2.2 Portada

Es una pieza animada que avanza con el desplazamiento. Tiene cursor propio en computadora: un punto y un anillo que crece y muestra palabras como «Entrar» o «Ir».

1. **Apertura.** La palabra PELOTHETA, con el logo Θ como última letra, ocupa todo el ancho. Las letras suben una por una desde una máscara. Detrás, media cancha con remates reales: cada punto es un remate, más grande cuanto mayor es su xG (probabilidad de gol), y los goles brillan en verde neón. Al bajar, los puntos viajan y forman la letra Θ. Texto: «Sistema de análisis de datos de fútbol.»
2. **Tres verbos gigantes.** SCRAPEA, CALCULA y MUESTRA cruzan la pantalla en direcciones opuestas, con una copia en contorno verde. Resumen: juntar, calcular y mostrar.
3. **«De la cancha a la pantalla.»** Una pelota recorre cuatro pasos: 01 Cinco fuentes; 02 Un pipeline en Python; 03 Veinticuatro métricas propias; 04 Postgres con API pública.
4. **Muro de métricas.** Las 24 métricas propias como una tabla de símbolos, separadas en «Del equipo» y «De cada jugador».
5. **Pizarra táctica.** Diez pasos sobre una cancha, uno por interfaz:
   - Equipo: «El partido entero, de arriba.»
   - Jugadores: «Cada punto es un jugador.»
   - Comparar: «Dos jugadores, frente a frente.»
   - Alternativas: «Si se va, ¿quién se le parece?»
   - Valor: «¿Cuánto vale de verdad?»
   - Situaciones: «¿Y si se queda con uno menos?»
   - Predictor: «El próximo partido, en porcentajes.»
   - Gráficos: «Cada jugada termina en un gráfico.»
   - Ojeador: «¿A quién vamos a buscar?»
   - Actualizar: «Vuelta al círculo central.»
6. **Mapa de puntos de América del Sur.** «Diez países. Elegí país, categoría y equipo.» Botón «Empezar».
7. **Pie** con interfaces, sistema y fuentes.

### 2.3 Selector de equipo

Cuatro pantallas seguidas: país, categoría, equipo y temporada. Arriba hay una ruta para volver y cuatro puntos que marcan el avance. Las opciones son fichas. Las que no tienen datos se ven deshabilitadas con «Sin datos todavía». Las temporadas dicen «En curso» o «Temporada cerrada».

Países y categorías: Argentina (Primera División, Primera Nacional, Primera B, Torneo Federal A), Brasil (Série A, Série B), Uruguay, Chile, Colombia (Primera A), Paraguay, Ecuador (Serie A), Perú (Liga 1), Bolivia y Venezuela (Liga FUTVE).

### 2.4 Encabezado

Siempre visible, translúcido. Al bajar se achica de 64 a 52 píxeles.

- Izquierda: escudo o monograma del club y su nombre. Lleva a «Cambiar de equipo».
- Centro: las diez pestañas con ícono. Una línea verde se desliza hasta la pestaña activa.
- Derecha: temporada, logo y nombre de Pelotheta Θ, cambio entre modo claro y oscuro, y menú en pantallas chicas.

En temporadas cerradas no aparecen Valor, Alternativas, Predictor, Ojeador ni Actualizar, porque solo tienen sentido con la temporada en curso.

### 2.5 Funciones que se repiten

- **Enlaces que guardan el estado.** Filtros, jugador y vista quedan en la dirección: copiarla reproduce la pantalla. El club y la temporada se recuerdan en el navegador.
- **Panel de lectura.** Al tocar una estadística se explica qué es, cómo se lee, su fórmula, unidad y nivel.
- **Orden de tablas.** Primer clic: explica la columna. Segundo: menor a mayor. Tercero: mayor a menor. Después vuelve al orden original. Los «n/d» van siempre al final.
- **Doble clic, Enter o tecla D** en una celda: abre la estadística desglosada. **Flechas**: mover la selección. **Esc**: cerrar.
- **Totales o cada 90 minutos.**
- **Muestra pequeña.** Aviso cuando hay pocos datos: menos de 900 minutos de un jugador en la temporada, menos de 5 partidos en una situación, menos de 3 en una ventana de tiempo.
- **Descargas.** Cada gráfico: imagen PNG y datos CSV, y «Ver como tabla». Equipo, Jugadores y Comparar: «Descargar Excel», general o por competición.
- **Estados vacíos.** Si falta un dato, la tarjeta queda en su lugar con «Sin datos» y el motivo.
- **Accesibilidad.** Meta WCAG 2.2 AA: uso con teclado, enlace «Saltar al contenido», foco visible, contraste, y nunca un significado dado solo por color.

## 3. Las diez interfaces

### 3.1 Gráficos

**Pregunta que responde:** ¿cómo viene el equipo, visto en imágenes?

- 106 gráficos en 17 categorías: Forma y resultados; Goles; xG y remates; Posesión y circulación; Defensa; Pelota parada; Jugadores; Plantel y carga; Competición; Disciplina; Métricas propias; Situaciones; Modelos y calendario; Evolución y proyección; Táctica; Jugadores avanzados; Tendencias.
- Filtros por competición y por localía (local, visitante o las dos). Cambian los gráficos de equipo; los de jugadores usan toda la temporada.
- Barra de categorías fija para saltar entre secciones.
- Cada sección abre con números destacados y animados, por ejemplo partidos, puntos por partido, porcentaje de victorias y diferencia de gol.
- Cada tarjeta: número de gráfico, título, gráfico con detalle al pasar el mouse, fuente, fecha, cobertura, «Ver como tabla», «Descargar PNG», «Descargar los datos» y acceso al origen o a la estadística desglosada.
- La lista completa está en el Anexo A.

### 3.2 Equipo

**Pregunta:** ¿qué hizo el equipo en cada partido y contra cada rival?

- Tabla maestra con una fila por partido y las estadísticas del equipo en columnas.
- Selector de categoría de estadísticas.
- Vistas: por partido, por rival, por mes, por competición y acumulada. La acumulada es un tablero de tarjetas con una mini línea de evolución.
- Búsqueda de rival y opción de promedio por partido.
- Filas finales: total, promedio por partido, promedio de la liga y el club contra la liga, en percentil.
- Panel de contexto: partido elegido y estadística elegida, con valor, promedio de temporada, últimos 5, puesto en la liga y marcas de mejor y peor.
- Doble clic en un partido: página del partido. Doble clic en una celda: desglosada.
- **Posiciones:** tabla anual, torneo en curso con zonas de clasificación y promedios, según lo que tenga cada liga. La fila del club va resaltada.
- **Probabilidad:** pruebas de hipótesis e intervalos. Por ejemplo: si los goles a favor y en contra siguen una Poisson, si el resultado es independiente de jugar de local, y dónde está la media verdadera. Necesita al menos 8 partidos de liga.
- Descarga a Excel.

### 3.3 Jugadores

**Pregunta:** ¿cómo rinde cada jugador del plantel?

- Tabla maestra con una fila por jugador.
- Vistas por categoría y vista «Personalizado», donde se tildan las estadísticas a mostrar.
- Filtros: competición, posición (arquero, defensor, mediocampista, delantero), minutos mínimos y nombre. Los arqueros van en tabla aparte.
- Opciones: cada 90 minutos y barras de percentil dentro de las celdas.
- Panel del jugador: número, posición, edad, altura, peso, pie hábil, nacionalidad, partidos, minutos, calificación, NR, EWA, ELA, Mejoría y Potencial.
- Panel de la estadística: explicación, fórmula, puesto y percentil, con «Mejor del plantel» o «Peor del plantel».
- Doble clic en el nombre: ficha. Doble clic en una celda: desglosada.

**Ficha del jugador:**

- Datos deportivos y resumen de temporada.
- Mercado y alternativas: valor, valor esperado, diferencia, contrato y hasta tres jugadores parecidos con su porcentaje.
- Conclusiones en lenguaje común: «A favor», «A mejorar» y «Rasgo de estilo».
- Todas sus estadísticas: total, cada 90, percentil, puesto y percentil en la liga.
- Todos sus partidos: rival, resultado, titular o suplente, minutos, calificación, goles y asistencias.
- Accesos a «Comparar» y «Ver en la tabla».

### 3.4 Situaciones

**Pregunta:** cuando pasa algo en un partido, ¿qué le pasa al equipo?

- 132 tarjetas en 11 categorías: Marcador y remontadas; Resultados y goles; Tiros y ataque; Posesión y circulación; Defensa; Pelota parada; Disciplina y árbitros; Local, visitante y contexto; Forma y rachas; Jugadores y plantel; Tiempo y ritmo.
- Ejemplos de preguntas: qué pasa si convierte primero, si empieza perdiendo, si juega de visitante o con cierto árbitro.
- Cada fila destaca una métrica: puntos por partido, porcentaje de victorias, goles a favor, goles en contra, diferencia de gol o vallas invictas.
- Una flecha compara contra el promedio de toda la temporada: verde si es mejor, rojo si es peor. La diferencia entre porcentajes va en puntos porcentuales (pp).
- Debajo: partidos, ganados-empatados-perdidos, puntos, goles y valla invicta.
- «Ver los partidos» lista en qué encuentros pasó.
- Búsqueda; filtros por categoría, nivel, solo con datos y ocultar muestra pequeña; orden por categoría, destacados o tamaño de muestra.
- Guía desplegable «Cómo leer las tarjetas».
- **Vista Conclusiones:** frases automáticas sobre el equipo o cada jugador, en verde (a favor), rojo (a mejorar) o neutro (rasgo de estilo), siempre con ícono y con la base del cálculo. El equipo se compara con la liga, las copas con la liga y cada jugador con su plantel. Se recalculan en cada actualización.
- Lista completa en el Anexo B y reglas de conclusiones en el Anexo E.

### 3.5 Comparar

**Pregunta:** ¿es mejor o peor que quién, y en qué?

- Se elige un jugador con un buscador y con qué compararlo: media del equipo, de arqueros, defensores, mediocampistas o delanteros, de su posición exacta, de su línea en la liga, u otro jugador del plantel o de la liga.
- Con otro jugador se pueden sumar medias. El jugador nunca entra en la media contra la que se lo compara.
- Controles: período (temporada, últimos 5, últimos 10, último mes), competición, totales o cada 90, minutos mínimos, promedio simple o ponderado por minutos, estadísticas de su posición o todas.
- **Resumen:** en cuántas estadísticas es mejor, peor o igual; las 5 mayores fortalezas y las 5 mayores debilidades; radar de percentil medio por categoría.
- **Cada categoría:** radares, un gráfico a elección (barras divergentes, barras lado a lado o punto sobre el rango del grupo) y tabla con diferencias.
- **Desglose:** una estadística partido a partido, promedio móvil de 5, distribución, por competición, local y visitante, resultado, titular o suplente, minutos, mes y rival.
- En las barras divergentes, la derecha siempre es «mejor»: si en una estadística menos es mejor, el eje se da vuelta y se avisa.
- Pruebas estadísticas de dos muestras cuando se compara con otro jugador.
- Descarga de PNG y Excel.

### 3.6 Valor

**Pregunta:** ¿cuánto vale un jugador y cuánto debería valer?

- Compara el valor de mercado publicado con el que espera una regresión entrenada con los jugadores de la liga.
- Variables: edad, posición, años de contrato, si es extranjero y tamaño del club. Donde hay datos, corrige por rendimiento.
- Tabla del plantel: posición, edad, contrato, valor real, esperado, diferencia, rendimiento y lectura («Más caro de lo esperado», «Más barato de lo esperado», «En línea con lo esperado»).
- Gráfico de valor real contra esperado: arriba de la diagonal, el mercado lo paga más; abajo, sale barato.
- «¿Paga el mercado el rendimiento?»: correlación entre rendir y valer.
- «Qué mueve el precio en la liga»: efecto de cada característica, si es significativo y su intervalo de confianza.
- Error a la vista: error típico, error promedio y cuánto explica el modelo, con validación cruzada. La página aclara que el error es alto porque hay cosas que ningún dato público mide, como lesiones, ofertas o representantes.
- **Pantalla de un jugador:** cómo se arma el número paso a paso desde el jugador promedio de la liga, historial de valor, edad contra valor en la liga, comparables, lugar en el plantel y rendimiento.
- Es una estimación estadística, no una tasación.

### 3.7 Alternativas

**Pregunta:** si un jugador se va, ¿quién se le parece?

- Se elige un jugador y aparecen tres listas, de mayor a menor parecido: un jugador de otro club, una dupla que juntos lo cubren y cuestan menos, o un compañero del plantel.
- El parecido va de 0 a 100 % y mide cercanía en estadísticas cada 90 minutos llevadas a la misma escala. Son 17 en el caso original; en otros clubes, las que traiga el perfil público.
- K-means agrupa en perfiles de juego. El nombre de cada perfil sale de sus dos rasgos más fuertes. Los arqueros no entran.
- Mapa de perfiles, elección de la cantidad de grupos por silueta y mapa de correlaciones.
- **Detalle de una alternativa («Sale X, entra Y»):** parecido, ahorro, edad, posición, club y minutos; radar de perfil; qué se gana y qué se pierde; dónde está la diferencia; y gráfico estilo Moneyball de precio contra parecido, donde lo ideal es arriba a la izquierda: muy parecido y barato.

### 3.8 Predictor

**Pregunta:** ¿qué puede pasar en el próximo partido?

- Arranca con el próximo rival de liga si se conoce. Se puede elegir país, liga y equipo, o la media de una liga, un país o toda la zona.
- Sede: local, visitante o cancha neutral.
- Muestra goles esperados de cada uno, probabilidad de ganar, empatar y perder, marcador más probable, puntos esperados y valor de los planteles.
- Compara la cuenta exacta con una simulación.
- Matriz de marcadores posibles y distribución de goles de cada equipo.
- **«¿Acierta? Backtest sin mirar el futuro»:** cada partido se predice solo con los anteriores. Muestra Brier, log-loss, línea de base, calibración y la lista de aciertos y fallos.
- Fuerza de ataque y defensa de cada club.
- «Qué estadísticas usa»: combinaciones probadas y la elegida por menor error.
- Aclaración fija: son probabilidades, no cuotas de apuestas.

### 3.9 Ojeador

**Pregunta:** ¿qué le falta al plantel y a quién ir a buscar?

- **Matriz de profundidad y edades:** puestos contra franjas (hasta 21, 22 a 25, 26 a 29, 30 a 33, 34 o más). Más violeta, más minutos jugados.
- **Lo que le falta al plantel:** nota de necesidad de 0 a 10 por puesto, según profundidad, nivel de titulares, edad y contratos por vencer.
- Mapa de calor de percentiles de cada jugador del puesto.
- **Informes de jugadores de otros clubes** en tres categorías: por necesidad, oportunidades de mercado y jóvenes promesas (hasta 21 años).
- Cada informe: nota de 0 a 10, veredicto, barras de nivel actual y potencial, puntos a favor y en contra.
- Veredictos: **Fichar** (7,5 o más), **Seguir de cerca** (desde 6 y menos de 7,5) y **Opción de reserva** (menos de 6).
- Gráfico de burbujas: más arriba, más nivel; más a la derecha, más caro; más grande, más potencial.
- **Informe completo:** su precio contra la mediana de su puesto y edad, en qué es bueno y en qué no, y todas sus estadísticas contra la liga y contra los titulares propios.
- **Estadística del mercado:** resumen por puesto, diagramas de caja, intervalos del 95 %, ANOVA, chi cuadrado, regresión múltiple, t de Welch, F y z, con nivel 0,05.
- Semáforo de percentiles: verde 70 o más, violeta intermedio, rojo 30 o menos.

### 3.10 Actualizar

**Pregunta:** ¿qué tan nuevos son los datos?

- Botón que vuelve a correr el proceso completo: baja partidos, recalcula métricas, entrena modelos y refresca la página.
- Muestra la última actualización y el estado: en curso, terminada o fallida, con el paso que falló.
- Espera obligatoria de una hora entre actualizaciones.
- También hay una actualización automática mensual.

## 4. Páginas secundarias

### 4.1 Estadística desglosada

Una sola estadística de un jugador o del equipo: explicación, fórmula, fuente y puesto; ventanas (último partido; últimos 3, 5 y 10; últimos 7, 14, 30, 60 y 90 días; mes; temporada); cortes por competición, localía y resultado; gráfico partido a partido, promedio móvil, distribución y comparación con la referencia; último partido; lista de partidos filtrable; rendimiento por rival; y estadísticas relacionadas.

### 4.2 Página de un partido

Resultado, fecha, estadio, árbitro, técnicos, formaciones y clima; goles con minuto y asistencia; cara a cara en diez estadísticas (posesión, xG, remates, remates al arco, ocasiones claras, pases, córners, faltas, amarillas, rojas); momentum; mapa de remates con tamaño según xG; incidencias; jugadores con veinte estadísticas; equipo contra su promedio de temporada; tabla; otros cruces con el rival; bajas; situaciones donde aparece el partido; qué daba el modelo antes de jugarse; y botones de partido anterior y siguiente. Cada bloque depende de lo que publique la fuente.

### 4.3 Análisis estadísticos

Repartidos por las interfaces: distribuciones binomial, Poisson, geométrica, normal y beta; intervalos de confianza; pruebas t, z y F; tabla de contingencia; ANOVA; correlación; regresión simple y múltiple; residuos; teorema central del límite; aproximación normal a la Poisson; e inferencia clásica contra bayesiana. Cada prueba dice su hipótesis, el estadístico, el valor p y la decisión con nivel 0,05.

Ejemplos de títulos: «¿Cuántos goles hace en el próximo partido?», «¿Jugar de local cambia algo?», «¿La calificación depende del puesto?», «¿Convierte en el próximo partido?», «¿Fue un partido raro?».

### 4.4 Estado

Frescura de los datos (objetivo: 35 días como máximo), última corrida del pipeline, cobertura del catálogo, controles de calidad por tabla y última carga de cada fuente.

### 4.5 Soporte

Explica cada código de error, sus causas y qué hacer:

| Código | Significado |
|---|---|
| PEL-DB-001 | La base de datos no responde |
| PEL-NF-404 | No existe esa página o ese dato |
| PEL-SRC-003 | Una fuente de datos falló; siguen publicados los datos anteriores |
| PEL-DATA-010 | Dato fuera de rango: se aparta y queda como n/d |
| PEL-UPD-001 | El botón Actualizar no está habilitado |
| PEL-UPD-002 | No se pudo consultar la actualización |
| PEL-UPD-003 | La última actualización falló |
| PEL-ARC-001 | El archivo abierto no responde |

### 4.6 API pública

Documentación de una API de solo lectura (OpenAPI 3.1), con ejemplos en curl y TypeScript: hasta 1000 filas por pedido y 3 segundos por consulta. Los demás clubes están en un archivo abierto en formato Parquet, publicado en Hugging Face.

### 4.7 Privacidad

Solo datos deportivos públicos. No hay cuentas, formularios, analítica ni cookies de terceros. Muestra la edad, no la fecha de nacimiento. Se puede pedir corrección o baja.

## 5. Métricas propias y modelos

### 5.1 Las 24 métricas

| Familia | Símbolo | Nombre | Qué dice |
|---|---|---|---|
| Fuerza | Elo | Elo propio | Nivel del equipo. Arranca en 1500 y cambia tras cada partido según el rival |
| Fuerza | Pp | Probabilidad previa | Chance de ganar, empatar y perder antes de jugar (estimada) |
| Fuerza | So | Sorpresa | Resultado obtenido menos el esperado por el Elo |
| Fuerza | Br | Brier | Error de las probabilidades; más bajo es mejor |
| Rendimiento esperado | xPts | Puntos esperados | Puntos que corresponden a las ocasiones de los dos equipos (estimada) |
| Rendimiento esperado | ΔPts | Puntos − xPts | Suerte o eficacia por encima del juego |
| Rendimiento esperado | Pit | Pitagórico | Puntos que corresponden a sus goles a favor y en contra |
| Rendimiento esperado | P⅓ | Puntos por tercio | Puntos según el rival sea de la parte alta, media o baja de la tabla |
| Estado de forma | Ra | Rachas | Máximo de partidos seguidos con un mismo tipo de resultado |
| Estado de forma | Fo | Forma | Puntos de los últimos 5 partidos |
| Estado de forma | Co | Consistencia | Cuánto varía de un partido a otro (desvío estándar) |
| Once | Ro | Rotación | Titulares nuevos frente al partido anterior |
| Once | Es | Estabilidad del once | Qué parte del once se repite (índice de Jaccard) |
| Once | Cg | Concentración de goles | Si los goles dependen de pocos (índice de Herfindahl) |
| Jugador en cancha | NR | Diferencia de gol en cancha | Goles a favor menos en contra del equipo, cada 90, con él jugando |
| Jugador en cancha | NRr | NR relativo | Su NR menos el de sus reemplazos del mismo puesto |
| Jugador en cancha | EWA | Victorias que suma | Aporte estimado en victorias frente a un reemplazo |
| Jugador en cancha | ELA | Derrotas que suma | Aporte estimado en derrotas frente a un reemplazo; negativo es bueno |
| Jugador en cancha | NRx | NR con xG | Igual que NR, con goles esperados |
| Mejoría y Potencial | IR | Índice de rendimiento | 0 a 100 frente a los jugadores de su posición; 50 es el promedio |
| Mejoría y Potencial | Mα | Mejoría α | Últimos 5 partidos contra el resto de su temporada; 0 a 100, 50 es sin cambio |
| Mejoría y Potencial | Mβ | Mejoría β | Puntos de índice entre sus últimas 10 apariciones y las 10 anteriores |
| Mejoría y Potencial | Pα | Potencial α | Percentil que puede alcanzar en su pico de edad, con margen de ± 8 |
| Mejoría y Potencial | Pβ | Potencial β | 0 a 100; combina nivel actual, tendencia y edad |

Avisos que hay que respetar:

- NR, EWA y ELA son resultados del equipo con el jugador en cancha, no producción individual.
- La Mejoría describe lo que pasó; no anticipa lo que viene.
- El Potencial toma como pico de edad 27 años, o 29 en arqueros. Es una proyección, no una certeza.

### 5.2 Fórmulas clave

- Esperanza de Elo: E = 1 / (1 + 10^((Elo rival − Elo propio − V) / 400)). Elo nuevo = Elo + K × (resultado − E). En la calibración de la liga argentina 2026, K es 30 y la ventaja de local V es 50.
- Puntos esperados: xPts = 3 × P(ganar) + 1 × P(empatar).
- Pitagórico: puntos = 3 × partidos × GF^x / (GF^x + GC^x), con x calibrado cerca de 1,3 en la liga argentina 2026.
- Diferencia de valor: (real − esperado) / esperado.
- Valor cada 90: total × 90 / minutos jugados.
- NR: goles a favor en cancha menos goles en contra en cancha, cada 90.
- Potencial β: 60 % nivel, 25 % tendencia y 15 % edad.

### 5.3 Los tres modelos

| Modelo | Técnica | Entrada | Salida | Cómo se controla |
|---|---|---|---|---|
| Valor | Regresión lineal múltiple | Edad, posición, contrato, nacionalidad, club y rendimiento | Valor esperado | Validación cruzada |
| Alternativas | K-means y distancia | Estadísticas cada 90 | Parecidos y perfiles | Silueta |
| Predictor | Poisson | Goles recientes, valor de planteles y localía | Probabilidades y marcadores | Backtest, Brier y calibración |

## 6. Datos y tecnología

### 6.1 Camino del dato

Fuentes públicas → scraping con pausas y respeto de robots.txt → limpieza y unificación de nombres → controles de calidad → métricas y modelos → base de datos y archivo abierto → web, API, Excel y Power BI.

### 6.2 Fuentes

Promiedos (estadísticas de Opta), StrikerAPI (remates con posición y xG), ScoutingStats, Statshub, Bzzoiro, Wikipedia, Comunidad FUTVE (Venezuela), API-Football (parte del historial), transfermarkt-datasets (valores de mercado, licencia CC0) y Open-Meteo (clima). La portada habla de «cinco fuentes» porque nombra las cinco principales del caso original; el sistema ampliado usa más.

### 6.3 Niveles de confianza

- **Nivel A:** viene directo de la fuente.
- **Nivel B:** lo calcula el sistema.
- **Nivel C:** no está disponible; se muestra n/d con el motivo.
- **Estimada (\*):** usa un supuesto, y se avisa.

### 6.4 Tecnología

Python 3.13, Supabase (Postgres con seguridad por filas), Parquet en Hugging Face, GitHub Actions, Next.js 16, React 19, TypeScript estricto, Tailwind CSS 4, Motion para animaciones, íconos Phosphor, Vercel, scikit-learn, Jupyter y Power BI. Tiene pruebas automáticas, control de accesibilidad y controles de seguridad.

## 7. Identidad visual

### 7.1 Idea general

Una transmisión deportiva nocturna cruzada con una pizarra táctica. Precisa, sobria y con contraste alto. Fondo casi negro o casi blanco, verde de césped como protagonista, tipografía gruesa y números grandes. Nada de aspecto de casa de apuestas, panel administrativo genérico ni tablero de juguete.

### 7.2 Logo

- Lienzo cuadrado de 64 × 64.
- Círculo blanco con un anillo negro grueso (#111111).
- En el centro, una barra horizontal negra, corta y de puntas redondeadas, que no toca el anillo.
- Cuatro paneles negros junto al borde, arriba, abajo, izquierda y derecha, como los de una pelota.
- Triple lectura: la letra griega **Θ**, una **pelota** y el **círculo central** de la cancha con la línea del medio.
- En la portada se dibuja en verde de marca y cierra la palabra «PELOTHETA».
- Nombre al lado: «Pelotheta Θ» en Montserrat muy gruesa.
- No deformar, inclinar, agregar sombras ni cambiar la barra por otra forma.

### 7.3 Colores de marca

| Uso | Hex |
|---|---|
| Verde principal | #64CC4F |
| Verde medio | #4FAE3C |
| Verde oscuro (texto y enlaces en claro) | #328336 |
| Verde profundo (fondos de monograma) | #1F5A22 |
| Verde neón (brillos, goles) | #8BD450 |
| Verde neón suave | #D4EFA6 |
| Verde casi blanco | #EEF8E3 |
| Texto sobre verde | #222222 |
| Violeta secundario, modo claro | #734F9A |
| Violeta secundario, modo oscuro | #965FD4 |

El violeta es secundario: aparece junto al verde, nunca solo como protagonista. El texto sobre verde principal es casi negro, no blanco.

### 7.4 Modo claro y modo oscuro

| Elemento | Claro | Oscuro |
|---|---|---|
| Fondo | #FBFBFD | #222222 |
| Superficie de tarjeta | #FFFFFF | #2B2B2B |
| Superficie secundaria | #F1F3F1 | #333533 |
| Encabezado de tabla | #EEF8E3 | #2D412E |
| Texto | #222222 | #F4F5F4 |
| Texto secundario | #555B55 | #B4B8B4 |
| Enlaces | #328336 | #8BD450 |
| Bordes | #DFE3DF | #3D3F3D |
| Fila al pasar el mouse | #F4F9EE | #313631 |
| Fila seleccionada | #E6F4D6 | #2D412E |
| Mejor | #328336 | #64CC4F |
| Peor | #A30310 | #FE897D |
| Aviso | #8A5A00 | #F2B33D |

### 7.5 Colores de los gráficos

Estos son los colores de las series. En Comparar, cada entidad conserva siempre el suyo.

| Entidad | Claro | Oscuro |
|---|---|---|
| Jugador o equipo principal (verde) | #328336 | #43AD2C |
| Otro jugador o rival (violeta) | #734F9A | #965FD4 |
| Negativo o resaltado (rojo) | #A30310 | #BB0916 |
| Media del equipo o resto (azul) | #2A78D6 | #3987E5 |
| Media de la posición (amarillo) | #EDA100 | #C98500 |
| Arqueros (rosa) | #E87BA4 | #D55181 |
| Defensores (naranja) | #C2560C | #D9741C |
| Mediocampistas (verde azulado) | #0F9B8E | #1AA99B |
| Delanteros (oliva) | #7A6A00 | #A09016 |

Orden de prioridad: verde, violeta, rojo solo para lo negativo, azul, amarillo y el resto. Un resultado nunca se entiende solo por color: lleva texto, letra, flecha o ícono.

### 7.6 Tipografía

- **Montserrat**, pesos 400 a 800. Títulos en 800, con letras apretadas.
- **Noto Sans** solo para letras griegas.
- Cifras tabulares: todas ocupan el mismo ancho y se alinean en columnas.
- Título de página: 28 píxeles, peso 800, con subrayado verde que se dibuja al entrar.
- Portada: palabras gigantes en mayúsculas, de borde a borde.
- Formato argentino: coma decimal y fechas día/mes.

### 7.7 Formas y componentes

- Tarjetas: esquinas de 12 píxeles, borde fino de 1 píxel, sombra suave.
- Filtros: píldoras de 32 píxeles de alto; la activa tiene fondo verde y texto casi negro.
- Botones principales: píldora de 48 píxeles.
- Monograma del club: cuadrado de 36 píxeles, esquinas de 8, fondo #1F5A22 y letras #D4EFA6.
- Íconos Phosphor, de línea; rellenos cuando están activos.
- Contenido hasta 1440 píxeles de ancho. En celular, una columna y menú desplegable.
- Textura sutil de líneas de cancha en paneles.

Ícono de cada interfaz: Gráficos, línea ascendente; Equipo, escudo; Jugadores, lista de personas; Situaciones, cuatro cuadrados; Comparar, flechas a izquierda y derecha; Valor, monedas; Alternativas, tres personas; Predictor, mira; Ojeador, binoculares; Actualizar, flechas en círculo.

### 7.8 Estilo de gráficos

Planos, sin 3D ni degradados decorativos. Líneas de 2 píxeles; barras de hasta 24 píxeles con punta redondeada; puntos de 8 píxeles con borde del color del fondo; grilla muy tenue; un solo eje vertical; leyenda desde dos series. Tipos presentes: líneas, barras, barras divergentes, radar, dispersión, burbujas, mapa de calor, caja, histograma, matriz de marcadores y mapa de remates.

### 7.9 Movimiento

- Curvas de salida rápidas y suaves, sin rebote: 180, 260 y 520 milisegundos.
- Números que cuentan hasta su valor, filas que entran en cascada, barras que crecen desde cero.
- La línea verde del menú se desliza entre pestañas.
- El cambio de modo claro a oscuro se abre como un círculo desde el botón.
- Carga: el símbolo Θ animado.
- En las interfaces se respeta la preferencia de movimiento reducido. La portada es una pieza animada y mantiene su movimiento.

### 7.10 Repertorio de imágenes

Cancha vista desde arriba, círculo central, media cancha con puntos de remates, pizarra táctica, mapa de puntos de América del Sur, pelota que recorre un camino, números gigantes, la letra Θ formada por puntos.

### 7.11 Qué evitar

Emojis; billetes, fichas o cuotas de apuestas; degradados violetas; robots o cerebros digitales; fotos de archivo de ejecutivos; escudos o jugadores reales inventados o deformados; rojo como color decorativo; tableros llenos de adornos.

### 7.12 Indicación visual breve, lista para reutilizar

> Estilo de transmisión deportiva nocturna y pizarra táctica. Fondo #222222, tarjetas #2B2B2B con borde #3D3F3D y esquinas de 12 px. Verde protagonista #64CC4F, brillos #8BD450, violeta secundario #965FD4, texto #F4F5F4. Tipografía Montserrat extra gruesa, números enormes. Líneas finas de cancha, puntos de remates, símbolo Θ que es a la vez letra, pelota y círculo central. Plano, preciso, sin emojis, sin 3D, sin estética de apuestas.

### 7.13 Reglas de estilo para toda pieza derivada

Valen para documentos, presentaciones, infografías, videos, mapas y cómics hechos a partir de este documento.

- Tipografía Montserrat en todo. Nunca Inter, Geist ni Space Grotesk.
- Nunca emojis. Donde iría un emoji, va un ícono de la familia Phosphor. Nunca íconos Lucide.
- Nunca listas con tildes de verificación como viñeta, ni sellos de «validado» o «aprobado» que la página no tiene.
- Fondo casi negro (#222222) o casi blanco (#FBFBFD); nunca blanco puro.
- El violeta va siempre acompañado de verde; nunca violeta solo sobre negro o sobre blanco.
- Sin degradados fuertes, arcoíris, tonos pastel básicos, colores neón chillones, esferas difusas de fondo, grillas de puntos decorativas, vidrio esmerilado, chispas ni rayas de color a la izquierda de las tarjetas.
- Sin grillas tipo bento, sin tres tarjetas iguales en fila como recurso automático y sin ventanas de terminal.
- Sin guiones largos en los textos.
- Sin la fórmula «no es X, es Y».
- Sin testimonios, clientes, premios ni cifras inventadas.
- Mostrar el producto real: usar capturas de la página antes que ilustraciones genéricas.
- Movimiento presente y cuidado en piezas animadas: transiciones suaves, sin rebotes.
- Estilos que combinan con la marca: editorial deportivo, pizarra táctica, Bauhaus y constructivismo (formas geométricas, diagonales), minimalismo utilitario, tipografía modular de gran tamaño, mapa de calor, Ligne Claire o Graphic Noir para el cómic.

### 7.14 Errores frecuentes a evitar al resumir

- Llamarlo «plataforma integral», «revolucionario» o similar: la página dice «Sistema de análisis de datos de fútbol».
- Decir que los veredictos del Ojeador están «validados»: son notas automáticas de 0 a 10 con su fórmula a la vista.
- Pintar el nivel C como un nivel de calidad: es dato no disponible.
- Inventar pantallas, botones o personas. Si una pieza necesita una pantalla, describir la real de la sección 3.
- Dejar restos de código o fórmulas en formato LaTeX: escribir «→» o «hacia».
- Dibujar diagramas con caracteres de texto: usar una tabla o una lista.

## 8. Voz y textos

- Preciso, seguro y directo, como un buen comentarista que sabe de números.
- Español rioplatense, frases cortas, sin exageraciones ni promesas.
- Primero la conclusión, después el dato, después de dónde sale.
- Términos técnicos con explicación al lado.

Frases de la página: «Sistema de análisis de datos de fútbol.»; «De la cancha a la pantalla.»; «Cada jugada termina en un gráfico.»; «Diez países. Elegí país, categoría y equipo.»; y los tres verbos: SCRAPEA, CALCULA, MUESTRA.

## 9. Guía por formato

Esta sección es una propuesta de este documento para orientar cada formato; no describe funciones de la página.

### 9.1 Resumen de audio

Dos voces: una curiosa, de hincha; otra analítica. Orden: problema de los datos dispersos; qué es Pelotheta Θ; recorrido por las diez preguntas; una métrica explicada fácil (xPts o Elo); por qué mostrar «n/d» genera confianza; cierre con «Vuelta al círculo central». No leer tablas ni códigos de color.

### 9.2 Presentación

Doce diapositivas: 1 portada con Θ; 2 el problema; 3 la solución en una frase; 4 camino del dato; 5 mapa de las diez interfaces; 6 Gráficos, Equipo y Jugadores; 7 Situaciones y Comparar; 8 Valor y Alternativas; 9 Predictor y Ojeador; 10 métricas propias; 11 confianza y límites; 12 tecnología y cierre. Una idea por diapositiva, fondo oscuro y un número gigante cuando corresponda.

### 9.3 Resumen de video

Arco: puntos de remates sobre media cancha → forman la Θ → SCRAPEA, CALCULA, MUESTRA → la pelota recorre el camino del dato → diez pantallas, diez preguntas → mapa de América del Sur → logo. Ritmo rápido, cortes limpios, sin rebotes.

### 9.4 Mapa mental

Centro: Pelotheta Θ. Ramas: Producto; Interfaces (diez); Páginas secundarias; Métricas propias (seis familias); Modelos (tres); Datos (fuentes, niveles, camino); Identidad visual (logo, color, tipografía, movimiento); Público; Límites.

Agrupación didáctica sugerida: **Mirar** (Gráficos, Equipo, Jugadores), **Entender** (Situaciones, Comparar), **Decidir** (Valor, Alternativas, Predictor, Ojeador) y **Mantener** (Actualizar). No es un menú de la página.

### 9.5 Informe

Resumen ejecutivo, problema, usuarios, funciones, métricas, modelos con su control de error, identidad, límites. Distinguir siempre lo que viene de la fuente de lo que calcula el sistema.

### 9.6 Tarjetas didácticas

Frente: pregunta corta o término. Dorso: una o dos frases. Temas: las diez preguntas de las interfaces, las 24 métricas, los niveles A, B y C, los tres modelos, el glosario y el triple sentido del logo.

### 9.7 Cuestionario

Mezclar opción múltiple y verdadero o falso. Usar las respuestas de la sección 11. Distractores útiles: confundir Valor con Alternativas, n/d con cero, probabilidad con cuota, percentil con porcentaje.

### 9.8 Infografía

Vertical y oscura. Arriba, logo y frase; después, tres verbos; camino del dato; diez interfaces con ícono y pregunta; franja de números (10 países, 106 gráficos, 132 situaciones, 24 métricas, 3 modelos); pie con niveles A, B y C.

### 9.9 Cómic

Personajes ficticios: una analista, un hincha escéptico y Theta, una pelota con la marca Θ que hace de guía. Son una propuesta para el cómic, no mascotas oficiales. Historia: el club pierde a su delantero; el hincha opina sin datos; Theta los lleva a Jugadores, Comparar, Alternativas, Valor, Ojeador y Predictor; aparece un «n/d» y aprenden a no inventar; deciden con fundamentos. Línea gruesa, alto contraste, negro, verde y violeta, tramas de puntos como remates. Sin clubes ni jugadores reales.

## 10. Glosario

- **Backtest:** probar un modelo con partidos pasados, sin darle información del futuro.
- **Brier:** error de una probabilidad; 0 es perfecto.
- **Cada 90:** valor llevado a un partido completo, para comparar a quienes jugaron distinto tiempo.
- **Calibración:** si lo que se predijo con 60 % pasa cerca de 6 de cada 10 veces.
- **Desvío:** medida de cuánto se aleja un valor de la media.
- **Elo:** puntaje de fuerza que sube o baja según rival y resultado.
- **K-means:** método que arma grupos de elementos parecidos.
- **Momentum:** qué equipo dominaba en cada momento del partido.
- **Muestra pequeña:** pocos datos; leer con cuidado.
- **n/d:** no disponible.
- **npxG:** goles esperados sin penales.
- **Percentil:** porcentaje del grupo al que supera. Percentil 80: supera al 80 %.
- **Pipeline:** proceso automático que baja, limpia, calcula y carga los datos.
- **Poisson:** distribución que describe cuántas veces pasa algo, como los goles de un partido.
- **pp:** puntos porcentuales; de 50 % a 60 % son +10 pp.
- **R²:** parte de las diferencias que explica un modelo.
- **Scraping:** lectura automática de datos publicados en páginas web.
- **Silueta:** qué tan separados quedan los grupos; va de −1 a 1.
- **Valla invicta:** partido sin goles en contra.
- **Valor p:** qué tan raro sería el resultado si no hubiera efecto; menos de 0,05 se toma como significativo.
- **xA:** asistencias esperadas.
- **xG:** goles esperados; probabilidad de que un remate termine en gol.
- **xPts:** puntos esperados.

## 11. Preguntas y respuestas

1. **¿Qué es Pelotheta Θ?** Un sistema de análisis de datos de fútbol.
2. **¿Qué representa el logo?** La letra theta, una pelota y el círculo central de la cancha.
3. **¿Cuántas interfaces tiene?** Diez.
4. **¿Cuántos países cubre el selector?** Diez, los de la Conmebol.
5. **¿Qué pasa si falta un dato?** Se muestra n/d con el motivo, nunca un cero.
6. **¿Qué diferencia hay entre nivel A y nivel B?** A viene de la fuente; B lo calcula el sistema.
7. **¿Qué interfaz uso si se va un jugador?** Alternativas.
8. **¿Cuál me dice qué puesto reforzar?** Ojeador.
9. **¿Cuál me dice si un jugador está caro?** Valor.
10. **¿Con qué nota el Ojeador dice «Fichar»?** Con 7,5 o más.
11. **¿Qué técnica usa Alternativas?** K-means y cercanía entre estadísticas cada 90.
12. **¿Qué técnica usa el Predictor?** Un modelo de Poisson.
13. **¿El Predictor muestra cuotas?** No, solo probabilidades.
14. **¿Cómo se sabe si acierta?** Con un backtest, Brier, log-loss y calibración.
15. **¿Qué significa una flecha verde en Situaciones?** Que en esos partidos le fue mejor que en el promedio de su temporada.
16. **¿Un ELA negativo es malo?** No, es bueno: resta derrotas.
17. **¿Qué es 50 en el índice de rendimiento?** El promedio de los jugadores de su posición.
18. **¿Qué color es el jugador principal en Comparar?** Verde. El otro jugador es violeta.
19. **¿Por qué no alcanza con el color?** Porque no todos lo distinguen: siempre hay texto, flecha o ícono.
20. **¿Qué se puede descargar?** PNG y CSV de los gráficos, y Excel de Equipo, Jugadores y Comparar.
21. **¿Cada cuánto se puede actualizar a mano?** Como mucho una vez por hora; también hay una corrida mensual automática.
22. **¿Qué interfaces no aparecen en temporadas cerradas?** Valor, Alternativas, Predictor, Ojeador y Actualizar.
23. **¿La web guarda datos de quien visita?** No hay cuentas, analítica ni cookies de terceros.
24. **¿Cambia el diseño según el club?** No, cambian los datos.

## 12. Anexos

Listas completas del catálogo. Que algo figure acá significa que la función existe; cada club o temporada puede no tener el dato.

### Anexo A. Los 106 gráficos

**Forma y resultados** (8)

- Forma del equipo (tipo: línea)
- Puntos acumulados contra el promedio de la liga (tipo: línea)
- Evolución de la tabla (tipo: evolución de puestos)
- Resultados de local y de visitante (tipo: barras apiladas)
- Rachas (tipo: franja)
- Mapa de calor de marcadores (tipo: mapa de calor)
- Diferencia de gol acumulada (tipo: línea)
- Puntos reales frente a pitagóricos (tipo: barras)

**Goles** (8)

- Goles por tramo de minutos (tipo: barras agrupadas)
- Goles a favor y en contra por partido (tipo: barras divergentes)
- Goles por tipo (tipo: anillo)
- Goles recibidos por tipo (tipo: anillo)
- Minutos con ventaja empate y desventaja (tipo: barras apiladas)
- Primer gol y resultado final (tipo: barras apiladas)
- Puntos ganados desde atrás y perdidos desde ventaja (tipo: barras)
- Goleadores del plantel (tipo: ranking)

**xG y remates** (7)

- XG a favor y en contra por partido (tipo: línea)
- Goles menos xG acumulado (tipo: línea)
- Mapa de tiros (tipo: mapa de remates)
- Tiros y tiros al arco por partido (tipo: barras agrupadas)
- Precisión de tiro en el tiempo (tipo: línea)
- Calidad de la ocasión frente a cantidad de tiros (tipo: dispersión)
- Distribución del xG por partido (tipo: histograma)

**Posesión y circulación** (6)

- Posesión frente a resultado (tipo: dispersión)
- Precisión de pase en el tiempo (tipo: línea)
- Pases progresivos y al último tercio (tipo: línea)
- PPDA por partido (tipo: línea)
- Pérdidas y recuperaciones (tipo: línea)
- Centros y goles de cabeza (tipo: barras)

**Defensa** (5)

- Vallas invictas en el tiempo (tipo: línea)
- Entradas e intercepciones por partido (tipo: línea)
- Duelos aéreos ganados por jugador (tipo: ranking)
- Presiones intentadas y exitosas (tipo: barras)
- Tiros recibidos frente a goles recibidos (tipo: dispersión)

**Pelota parada** (4)

- Córners a favor y en contra (tipo: barras agrupadas)
- Goles de pelota parada por tipo (tipo: barras)
- Penales a favor y en contra (tipo: barras agrupadas)
- XG de pelota parada generado y concedido (tipo: línea)

**Jugadores** (10)

- Dispersión configurable (tipo: dispersión)
- Ranking por estadística (tipo: ranking)
- Distribución de una estadística (tipo: histograma)
- Evolución de un jugador por fecha (tipo: línea)
- Minutos por partido de un jugador (tipo: barras apiladas)
- Mapa de calor del plantel (tipo: mapa de calor)
- Goles y asistencias por jugador (tipo: barras apiladas)
- Calificación media por partido (tipo: línea)
- Goles frente a xG por jugador (tipo: dispersión)
- Pirámide de edades y minutos (tipo: barras)

**Plantel y carga** (4)

- Carga de minutos de 7 14 y 28 días (tipo: barras agrupadas)
- Días de descanso frente a resultado (tipo: dispersión)
- Rotación del once por fecha (tipo: barras)
- Minutos por posición (tipo: barras apiladas)

**Competición** (6)

- El equipo frente a la liga (tipo: barras)
- Evolución del Elo (tipo: línea)
- Calidad del calendario (tipo: barras)
- Ataque frente a defensa de la liga (tipo: dispersión)
- Goleadores de la liga (tipo: ranking)
- Árbitros: tarjetas por partido (tipo: ranking)

**Disciplina** (3)

- Tarjetas por partido (tipo: barras agrupadas)
- Faltas frente a resultado (tipo: dispersión)
- Tarjetas por jugador (tipo: barras apiladas)

**Métricas propias** (3)

- NR EWA y ELA por jugador (tipo: barras divergentes)
- Net Rating del equipo por partido (tipo: barras divergentes)
- Matriz de correlación (tipo: mapa de calor)

**Situaciones** (3)

- Resultado según el marcador al descanso (tipo: barras apiladas)
- Puntos según el marcador en los minutos 60 75 y 85 (tipo: mapa de calor)
- Matriz de transición de resultados (tipo: mapa de calor)

**Modelos y calendario** (13)

- Probabilidad previa frente al resultado (tipo: barras apiladas)
- Calibración del Elo (tipo: línea)
- Ventaja de localía: el equipo y la liga (tipo: barras)
- Calendario de la temporada (tipo: calendario)
- Línea de tiempo de la temporada (tipo: franja)
- Estabilidad del once (tipo: línea)
- Minutos por tramo de edad (tipo: barras)
- Rachas de jugadores (tipo: ranking)
- Temporada actual frente a la anterior (tipo: línea)
- Clima del partido y puntos (tipo: dispersión)
- Valor de mercado real contra esperado (tipo: dispersión)
- Probabilidad previa de ganar y resultado (tipo: línea)
- Valor del plantel de cada club de la liga (tipo: barras)

**Evolución y proyección** (8)

- Mejoría α frente a Potencial α (tipo: dispersión)
- Potencial α por edad con su rango y el margen esperado (tipo: dispersión)
- Mejoría α y β partido a partido de un jugador (tipo: línea)
- Índice de rendimiento por componentes (tipo: radar)
- Desglose del Potencial (tipo: barras apiladas)
- Ranking del plantel por Potencial β con cobertura (tipo: ranking)
- Acuerdo entre variantes α y β (tipo: dispersión)
- Índice de rendimiento frente a Potencial β (tipo: dispersión)

**Táctica** (12)

- Formaciones del equipo (tipo: barras)
- Rendimiento contra cada formación rival (tipo: barras)
- Momentum promedio por minuto (tipo: línea)
- PPDA con promedio móvil (tipo: línea)
- Perfil de estilo frente a los rivales (tipo: radar)
- XG de jugada y de pelota parada (tipo: barras apiladas)
- Calidad de definición y goles evitados (tipo: barras divergentes)
- Ocasiones claras creadas y concedidas (tipo: barras agrupadas)
- Tiros dentro y fuera del área (tipo: barras apiladas)
- Verticalidad frente a posesión (tipo: dispersión)
- Duelos ganados por partido (tipo: línea)
- XPts propio frente al de la fuente (tipo: dispersión)

**Jugadores avanzados** (4)

- Percentiles de un jugador (tipo: barras)
- Calificación partido a partido con promedio móvil (tipo: línea)
- Pases clave frente a remates cada 90 (tipo: dispersión)
- Acciones defensivas cada 90 (tipo: ranking)

**Tendencias** (2)

- XG de local y de visitante (tipo: barras agrupadas)
- Ambos marcan más de 2 goles y vallas invictas (tipo: barras agrupadas)

### Anexo B. Las 132 situaciones

Formato: situación; cómo se divide; qué se mide.

**Marcador y remontadas** (15)

- Minuto del primer gol del equipo; tramos de 15 minutos; Resultado del partido
- Minuto del primer gol del rival; tramos de 15 minutos; Puntos rescatados
- Ganando al descanso; +1, +2, +3 o más; Resultado del partido
- Perdiendo al descanso; −1, −2, −3 o más; Resultado del partido
- Empatando al descanso; 0-0 o con goles; Resultado del partido
- Ganando en el minuto 60; +1, +2 o más; Resultado del partido
- Ganando en el minuto 75; +1, +2 o más; Resultado del partido
- Ganando en el minuto 85; +1 o más; Resultado del partido
- Perdiendo en el minuto 60; −1, −2 o más; Resultado del partido
- Perdiendo en el minuto 75; −1, −2 o más; Resultado del partido
- Empatando en el final; 75 y 85; Resultado del partido
- Gol en los últimos 10 minutos; a favor o en contra; Resultado del partido
- Gol en los primeros 10 minutos; a favor o en contra; Resultado del partido
- Gol en tiempo agregado; a favor o en contra; Resultado del partido
- Quién marca primero; el equipo, el rival o sin goles; Resultado del partido

**Resultados y goles** (12)

- Goleadas; a favor o en contra; Resultado del partido
- Partidos decididos por un gol; ganados o perdidos; Resultado del partido
- Marcadores más repetidos; un marcador por fila; Resultado del partido
- Partidos con muchos goles; 3 o más, 2 o menos; Resultado del partido
- Ambos equipos marcan; sí o no; Resultado del partido
- Valla invicta; sí o no; Resultado del partido
- Después de no marcar; sin marcar o marcando; Resultado del partido siguiente
- Cuando marca 2 o más; Resultado del partido
- Cuando marca exactamente 1; Resultado del partido
- Gol en contra temprano; sí o no; Resultado del partido
- Reacción tras recibir; respondió o no; Resultado del partido
- Recibir justo después de marcar; recibió o no; Resultado del partido

**Tiros y ataque** (14)

- Muchos remates; 10, 15 o 20 o más; Resultado del partido
- Remates al arco; 4, 6 u 8 o más; Resultado del partido
- Más remates que el rival; Resultado del partido
- Menos remates que el rival; Resultado del partido
- Diferencia de remates al arco; de +3 a −3; Resultado del partido
- XG alto a favor; 1,5 o 2 o más; Resultado del partido
- XG alto en contra; 1 o 1,5 o más; Resultado del partido
- Injusticias y robos; Resultado del partido
- Después de convertir de más o de menos; ≥ 1 o ≤ −1; Resultado del partido siguiente
- Efectividad de remate; cuatro rangos; Resultado del partido
- Precisión de remate; 40 % o más, menos; Resultado del partido
- Remates bloqueados; 3 o 5 o más; Resultado del partido
- Remates desde dentro del área; tres rangos; Resultado del partido
- Pases clave; 6 o 10 o más; Resultado del partido

**Posesión y circulación** (10)

- Posesión alta o baja; 60 % o más, 40 % o menos; Resultado del partido
- Precisión de pase; 85 % o más, 75 % o menos; Resultado del partido
- Pases al último tercio; Resultado del partido
- Pases progresivos; Resultado del partido
- Pérdidas de balón; 130 o 150 o más; Resultado del partido
- Recuperaciones en campo rival; Resultado del partido
- Presión alta o baja; menor a 8, mayor a 12; Resultado del partido
- Field Tilt; Resultado del partido
- Centros y goles de cabeza; 20 o 30 centros, gol de cabeza; Resultado del partido
- Posesión sin peligro; Resultado del partido

**Defensa** (10)

- Remates recibidos; 8 o menos, 15 o más; Resultado del partido
- Remates al arco recibidos; 3 o menos, 6 o más; Resultado del partido
- XG concedido; 0,8 o menos, 2 o más; Resultado del partido
- Recibir más de lo esperado; Resultado del partido
- Atajadas del arquero; 4 o 6 o más; Resultado del partido
- Entradas e intercepciones; 20 entradas, 10 intercepciones; Resultado del partido
- Equipo encerrado; 25 o 35 o más; Resultado del partido
- Duelos aéreos ganados; Resultado del partido
- Presiones exitosas; Resultado del partido
- Cuándo recibe goles; tramos de 15 minutos; Resultado del partido

**Pelota parada** (10)

- Muchos córners a favor; 5, 8 o 10 o más; Resultado del partido
- Muchos córners en contra; 5 u 8 o más; Resultado del partido
- Goles de córner; a favor o en contra; Resultado del partido
- Penal a favor; convertido o fallado; Resultado del partido
- Penal en contra; Resultado del partido
- Penal fallado a favor; Resultado del partido
- Goles de tiro libre y pelota parada; a favor o en contra; Resultado del partido
- Remates de pelota parada; Resultado del partido
- Offsides del rival; 3 o 5 o más; Resultado del partido
- Faltas recibidas; 15 o 20 o más; Resultado del partido

**Disciplina y árbitros** (10)

- Expulsión del rival; por minuto; Resultado del partido
- Expulsión del equipo; por minuto; Resultado del partido
- Amarillas del equipo; 3 o 5 o más; Resultado del partido
- Faltas cometidas; 15 o 20 o más; Resultado del partido
- Partidos con penal; a favor o en contra; Resultado del partido
- Resultado por árbitro; uno por fila (2 o más partidos); Resultado del partido
- Árbitros que sacan muchas tarjetas; tres rangos; Resultado del partido
- Sin titulares por suspensión; Resultado del partido
- Jugadores al borde de la suspensión; Resultado del partido
- Amarillas del rival; 3 o 5 o más; Resultado del partido

**Local, visitante y contexto** (15)

- Local y visitante; Resultado del partido
- Localía por competición; Resultado del partido
- Días de descanso; 3 o menos, 4 a 6, 7 o más; Resultado del partido
- Después de copa o alargue; Resultado del partido siguiente
- Semanas con doble partido; Resultado del partido
- Día de la semana; lunes a domingo; Resultado del partido
- Franja horaria; tarde o noche; Resultado del partido
- Mes del año; Resultado del partido
- Comienzo y final del torneo; Resultado del partido
- Clásicos y grandes; Resultado del partido
- Rival por nivel (Elo); 4 cuartiles; Resultado del partido
- Rival por puesto en la tabla; tres tercios; Resultado del partido (estimada)
- Rival que recibe pocos o muchos goles; tres tercios; Resultado del partido
- Historial contra cada rival; uno por fila (2 o más partidos); Resultado del partido
- Rivales que más puntos le sacaron; uno por fila; Resultado del partido

**Forma y rachas** (10)

- Después de ganar, empatar o perder; Resultado del partido siguiente
- Después de una goleada; a favor o en contra; Resultado del partido siguiente
- Después de una racha ganadora; Resultado del partido siguiente
- Después de una racha sin ganar; Resultado del partido siguiente
- Forma reciente; 0 a 5, 6 a 9, 10 a 15; Resultado del partido
- Racha sin recibir goles; Resultado del partido siguiente
- Racha sin marcar; Resultado del partido siguiente
- Rachas más largas; victorias, invicto, sin ganar; Resultado del partido
- Después de quedar afuera de una copa; Resultado del partido siguiente (estimada)
- Después de una expulsión; Resultado del partido siguiente

**Jugadores y plantel** (20)

- Con cada titular; uno por fila (5 o más titularidades); Resultado del partido
- Cuando marca; uno por fila; Resultado del partido
- Cuando asiste; uno por fila; Resultado del partido
- Cuando recibe tarjeta; uno por fila; Resultado del partido
- Cuando sale temprano; uno por fila; Resultado del partido
- Cuando entra desde el banco; uno por fila; Resultado del partido
- Gol de un suplente; Resultado del partido
- Goleadores distintos; 0, 1, 2, 3 o más; Resultado del partido
- Arquero titular; uno por fila; Resultado del partido
- Dupla de centrales; Resultado del partido
- Edad del once; tres rangos; Resultado del partido (estimada)
- Rotación del once; 0-1, 2-3, 4 o más; Resultado del partido
- Formación; una por fila; Resultado del partido
- Tres partidos en una semana; Resultado del partido
- Minuto del primer cambio; antes del 55, 55 a 70, después; Resultado del partido
- Cómo iba en el primer cambio; ganando, empatando, perdiendo; Resultado del partido
- Gol después de un cambio; Resultado del partido
- Cuando marca o asiste; uno por fila; Resultado del partido
- Sin cada jugador clave; uno por fila; Resultado del partido
- Titulares con tres partidos completos; 0-3, 4-6, 7 o más; Resultado del partido

**Tiempo y ritmo** (6)

- Tiempo arriba o abajo; Resultado del partido
- Cuándo marca goles; tramos de 15 minutos; Resultado del partido
- Primer y segundo tiempo; Resultado del partido
- Del descanso al final; ganando, empatando, perdiendo; Resultado del partido
- Remontadas y ventajas perdidas; Resultado del partido
- Minuto de la remontada; tres tramos; Resultado del partido

### Anexo C. Las 344 estadísticas

Formato: nombre (abreviatura), nivel: descripción.

**De jugador: Participación** (22)

- Partidos jugados (PJ), nivel B: Partidos oficiales en los que estuvo en cancha, como titular o entrando desde el banco.
- Titularidades (Tit.), nivel B: Partidos que empezó desde el arranque.
- Partidos en el banco (Banco), nivel B: Partidos en los que empezó en el banco de suplentes, haya entrado o no.
- Entradas desde el banco (Ingr.), nivel B: Veces que entró a la cancha desde el banco de suplentes.
- Minutos jugados (Min.), nivel B: Minutos en cancha sin contar el descuento: de la entrada a la salida por cambio, expulsión o final.
- Minutos por partido (Min/PJ), nivel B: Promedio de minutos que jugó en cada partido en el que estuvo en cancha.
- Porcentaje de minutos (%Min), nivel B: Parte de los minutos posibles del equipo en la ventana elegida que estuvo en cancha.
- Partidos completos (Compl.), nivel B: Partidos que jugó enteros, del arranque al final.
- Veces sustituido (Sust.), nivel B: Veces que lo reemplazaron después de empezar como titular.
- Partidos como capitán (Cap.), nivel A: Partidos en los que llevó la cinta de capitán.
- Goles de penal (G.pen), nivel B: Penales convertidos en el tiempo de juego, sin la tanda.
- Penales lanzados (Pen.), nivel B: Penales que pateó en el tiempo de juego, convertidos o no.
- Penales fallados (Pen.F), nivel B: Penales que pateó y no convirtió: atajados, desviados o al palo.
- Efectividad en penales (%Pen), nivel B: Porcentaje de penales convertidos sobre los que pateó.
- Goles en contra (AG), nivel B: Goles que metió en su propio arco.
- Goles anulados por el VAR (VAR), nivel B: Goles que le anularon después de la revisión del VAR.
- Edad (Edad), nivel B: Edad en años, con decimales, a la fecha del último partido cargado.
- Altura (Alt.), nivel A: Altura en centímetros según la ficha del plantel.
- Peso (Peso), nivel A: Peso en kilos según su artículo de Wikipedia. Falta en algunos jugadores.
- Pie hábil (Pie), nivel A: Pie con el que patea habitualmente: derecho o izquierdo.
- Nacionalidad (Nac.), nivel A: País que figura en la ficha del plantel.
- Posición (Pos.), nivel A: Grupo de posición en el plantel: arquero, defensor, mediocampista o delantero.

**De jugador: Resumen** (4)

- Calificación media (Calif.), nivel A: Nota por partido que publica la fuente, de 0 a 10, promediada sobre los partidos con nota.
- Goles (Goles), nivel B: Goles convertidos, de jugada o de penal. La tanda de penales no cuenta.
- Asistencias (Asist.), nivel B: Último pase antes de un gol del equipo, según el registro de la fuente.
- Goles más asistencias (G+A), nivel B: Participación directa en goles: los que hizo más los que asistió.

**De jugador: Ataque** (25)

- Goles sin penal (nPG), nivel B: Goles sin contar los de penal: mide la definición en jugada.
- Goles de cabeza (G.cab), nivel A: Goles convertidos de cabeza. Solo partidos de liga.
- Goles desde fuera del área (G.afu), nivel A: Goles convertidos con remates desde fuera del área. Solo partidos de liga.
- Remates (Rem.), nivel A: Remates totales: al arco, afuera y bloqueados.
- Remates al arco (R.arco), nivel A: Remates que iban al arco: los que fueron gol y los que atajó el arquero.
- Remates desviados o bloqueados (R.desv), nivel B: Remates que no fueron al arco, incluidos los que bloqueó un rival.
- Remates bloqueados (R.bloq), nivel A: Remates suyos que un rival bloqueó antes de que llegaran al arco.
- Precisión de remate (%Arco), nivel B: Porcentaje de sus remates que fueron al arco.
- Goles por remate (G/Rem), nivel B: Goles por cada remate: eficacia de la definición.
- Goles por remate al arco (G/RA), nivel B: Goles por cada remate que fue al arco.
- Remates de cabeza (R.cab), nivel A: Remates de cabeza. Solo partidos de liga.
- Remates desde fuera del área (R.afu), nivel A: Remates desde fuera del área. Solo partidos de liga.
- Goles esperados (xG), nivel A: Suma de la probabilidad de gol de cada remate según el modelo de la fuente.
- Goles esperados sin penales (npxG), nivel B: XG sin los penales. Estimado: resta 0,76 por cada penal pateado, el valor convencional de un penal.
- xG por remate (xG/Rem), nivel B: Calidad media de sus ocasiones: el xG de cada remate en promedio.
- xG al arco (xGOT), nivel A: XG de sus remates al arco medido después del remate: premia colocarla lejos del arquero.
- Ocasiones claras falladas (OC.F), nivel A: Ocasiones claras de gol que tuvo y no convirtió.
- Remates al palo (Palo), nivel A: Remates que dieron en un palo o en el travesaño.
- Fueras de juego (Off), nivel A: Veces que quedó en posición adelantada. Solo partidos de liga.
- Faltas recibidas (F.rec), nivel A: Faltas que le cometieron. Solo partidos de liga.
- Penales provocados (Pen.P), nivel A: Penales a favor que se cobraron por una falta sobre él. Solo partidos de liga.
- Regates exitosos (Reg), nivel A: Regates en los que superó al rival con la pelota.
- Regates intentados (Reg.I), nivel A: Regates que intentó, le salieran bien o no.
- Efectividad en regates (%Reg), nivel B: Porcentaje de regates que le salieron bien.
- Toques (Toq.), nivel A: Veces que tocó la pelota: mide cuánto participa del juego.

**De jugador: Rendimiento vs esperado** (4)

- Goles menos xG (G−xG), nivel B: Goles por encima o por debajo de lo esperado por la calidad de sus remates.
- Goles sin penal menos npxG (nPG−npxG), nivel B: Goles sin penal por encima o por debajo de lo esperado sin contar penales.
- npxG más xA (npxG+xA), nivel B: Aporte esperado total al ataque: sus ocasiones sin penales más las que generó para otros.
- Asistencias menos xA (A−xA), nivel B: Asistencias por encima o por debajo de lo esperado por la calidad de sus pases.

**De jugador: Creación** (30)

- Pases intentados (Pases), nivel A: Pases que intentó, completados o no.
- Pases completados (P.comp), nivel A: Pases que llegaron a un compañero.
- Precisión de pase (%Pase), nivel B: Porcentaje de sus pases que llegaron a destino.
- Pases clave (P.clave), nivel A: Pases que terminaron en un remate de un compañero.
- Ocasiones claras creadas (OC.C), nivel A: Pases que dejaron a un compañero ante una ocasión clara de gol.
- Ocasiones creadas (Ocas.), nivel A: Acciones que generaron un remate de un compañero. Solo partidos de liga con relato completo.
- Asistencias esperadas (xA), nivel A: Probabilidad de que sus pases terminen en gol, sin importar cómo definió el compañero.
- Pases largos (P.larg), nivel A: Pases largos que intentó.
- Pases largos completados (PL.comp), nivel A: Pases largos que llegaron a un compañero.
- Precisión de pase largo (%PL), nivel B: Porcentaje de pases largos que llegaron a destino.
- Centros (Cent.), nivel A: Centros que intentó hacia el área.
- Centros completados (C.comp), nivel A: Centros que encontraron a un compañero.
- Precisión de centro (%Cent), nivel B: Porcentaje de centros que encontraron a un compañero.
- Pases en campo rival (P.riv), nivel A: Pases que intentó en el campo del rival.
- Pases completados en campo rival (PR.comp), nivel A: Pases que completó en el campo del rival.
- Precisión en campo rival (%PR), nivel B: Precisión de pase en el campo del rival, donde hay menos espacio.
- Pérdidas de posesión (Pérd.), nivel A: Veces que perdió la pelota por un pase errado, un mal control o un quite.
- Desposesiones (Despos.), nivel A: Veces que un rival le sacó la pelota mientras la llevaba.
- Malos controles (M.ctrl), nivel A: Controles fallidos que le hicieron perder la pelota.
- Conducciones (Cond.), nivel A: Veces que avanzó llevando la pelota.
- Conducciones progresivas (C.prog), nivel A: Conducciones que acercaron la pelota de forma clara al arco rival.
- Metros en conducción (D.cond), nivel A: Metros que recorrió con la pelota en sus conducciones.
- Metros de progresión (Prog.), nivel A: Metros que hizo avanzar la pelota hacia el arco rival, con pases y conducciones.
- Asistencias de centro (A.cent), nivel A: Asistencias que fueron un centro. Solo partidos de liga.
- Asistencias con pase filtrado (A.filt), nivel A: Asistencias que fueron un pase filtrado entre defensores. Solo partidos de liga.
- Asistencias de cabeza (A.cab), nivel A: Asistencias de cabeza. Solo partidos de liga.
- Asistencias con pase común (A.pase), nivel A: Asistencias con un pase que no fue centro ni filtrado. Solo partidos de liga.
- Pases progresivos (P.prog), nivel C: Pases que avanzan la pelota de forma clara hacia el arco rival. Ninguna fuente permitida los publica.
- Pases al último tercio (P.3/3), nivel C: Pases que llegan al último tercio de la cancha. Ninguna fuente permitida los publica.
- Pases clave de juego abierto (PC.JA), nivel C: Pases clave sin contar la pelota parada. Ninguna fuente gratuita separa el tipo de jugada.

**De jugador: Defensa** (25)

- Entradas (Ent.), nivel A: Entradas que registra la fuente principal del partido.
- Entradas intentadas (Ent.I), nivel A: Entradas que intentó, las ganara o no.
- Entradas ganadas (Ent.G), nivel A: Entradas en las que se quedó con la pelota o se la sacó al rival.
- Efectividad en entradas (%Ent), nivel B: Porcentaje de entradas ganadas sobre las que intentó.
- Intercepciones (Int.), nivel A: Pases del rival que cortó leyendo la jugada.
- Despejes (Desp.), nivel A: Pelotas que alejó de su área sin buscar a un compañero.
- Despejes sobre la línea (D.lín), nivel A: Pelotas que sacó sobre la línea del arco.
- Bloqueos (Bloq.), nivel A: Remates o pases del rival que bloqueó con el cuerpo.
- Acciones defensivas (A.def), nivel B: Entradas más intercepciones: las acciones con las que recuperó o cortó la pelota.
- Recuperaciones (Recup.), nivel A: Pelotas sueltas o del rival que recuperó para su equipo.
- Duelos ganados (Duel.G), nivel A: Disputas uno contra uno que ganó, por abajo o por arriba.
- Duelos perdidos (Duel.P), nivel A: Disputas uno contra uno que perdió.
- Duelos disputados (Duel.), nivel B: Duelos que disputó, ganados o perdidos.
- Duelos ganados (%) (%Duel), nivel B: Porcentaje de duelos que ganó.
- Duelos aéreos ganados (Aér.G), nivel A: Duelos por arriba que ganó.
- Duelos aéreos perdidos (Aér.P), nivel A: Duelos por arriba que perdió.
- Duelos aéreos disputados (Aér.), nivel B: Duelos por arriba que disputó, ganados o perdidos.
- Duelos aéreos ganados (%) (%Aér), nivel B: Porcentaje de duelos aéreos que ganó.
- Veces regateado (Reg.s), nivel A: Veces que un rival lo superó con un regate.
- Entradas de último hombre (E.últ), nivel A: Entradas como último defensor antes del arquero.
- Errores que terminan en remate (Err.R), nivel A: Errores propios que terminaron en un remate del rival.
- Errores que terminan en gol (Err.G), nivel A: Errores propios que terminaron en un gol del rival.
- Presiones (Pres.), nivel C: Presiones sobre un rival con la pelota. Ninguna fuente gratuita permitida las publica.
- Presiones exitosas (Pres.E), nivel C: Presiones que terminan en una recuperación en pocos segundos. Sin fuente gratuita.
- Presiones exitosas (%) (%Pres), nivel C: Porcentaje de presiones que terminan en recuperación. Sin fuente gratuita.

**De jugador: Disciplina** (6)

- Faltas cometidas (F.com), nivel A: Faltas que cometió. Solo partidos de liga.
- Tarjetas amarillas (Amar.), nivel B: Amonestaciones. La segunda amarilla de un mismo partido cuenta como expulsión.
- Expulsiones (Rojas), nivel B: Rojas directas y dobles amarillas.
- Penales cometidos (Pen.C), nivel A: Penales en contra que se cobraron por una falta suya. Solo partidos de liga.
- Manos sancionadas (Manos), nivel A: Manos que le cobraron. Solo partidos de liga.
- Partidos por suspensión (Susp.), nivel A: Partidos que se perdió por estar suspendido, por roja o por acumulación de amarillas.

**De jugador: Porteros** (16)

- Goles recibidos (GC), nivel B: Goles que recibió el equipo mientras el jugador estaba en cancha. Clave para arqueros.
- Vallas invictas (VI), nivel B: Partidos que jugó completos sin que el equipo recibiera goles.
- Atajadas (Ataj.), nivel A: Remates al arco que atajó.
- Remates al arco recibidos (RA.rec), nivel A: Remates al arco del rival mientras estaba en el arco.
- Porcentaje de atajadas (%Ataj), nivel B: Porcentaje de remates al arco que atajó.
- xG al arco recibido (xGOT.r), nivel A: Peligro de los remates al arco que recibió, según el xG medido después del remate.
- Goles evitados (G.evit), nivel B: Goles que evitó frente a lo esperado por los remates al arco que recibió.
- Penales enfrentados (Pen.E), nivel A: Penales en contra que le patearon. Solo partidos de liga.
- Penales atajados (Pen.A), nivel A: Penales que atajó. Solo partidos de liga.
- Centros atrapados (C.atr), nivel A: Centros que cortó atrapando la pelota en el aire.
- Despejes de puños (Puños), nivel A: Pelotas que despejó con los puños.
- Salidas (Salid.), nivel A: Veces que salió de su área para anticipar al rival.
- Salidas exitosas (S.ex), nivel A: Salidas que terminaron bien para su equipo.
- Salidas exitosas (%) (%Sal), nivel B: Porcentaje de salidas que terminaron bien.
- Atajadas de remates en el área (At.área), nivel A: Atajadas de remates hechos desde dentro del área.
- Racha de vallas invictas (Rch.VI), nivel B: Arqueros: mayor cantidad de partidos seguidos sin recibir goles.

**De jugador: Físico y carga** (5)

- Carga de 7 días (C.7d), nivel B: Minutos que jugó en los 7 días anteriores a su último partido, incluido ese partido.
- Carga de 14 días (C.14d), nivel B: Minutos que jugó en los 14 días anteriores a su último partido, incluido ese partido.
- Carga de 28 días (C.28d), nivel B: Minutos que jugó en los 28 días anteriores a su último partido, incluido ese partido.
- Distancia recorrida (Dist.), nivel C: Kilómetros recorridos. Ninguna fuente gratuita publica datos de seguimiento de los jugadores.
- Sprints (Sprints), nivel C: Carreras a máxima velocidad. Ninguna fuente gratuita publica datos de seguimiento.

**De jugador: Métricas propias** (17)

- Goles del equipo con él en cancha (GF.on), nivel B: Goles que hizo el equipo mientras el jugador estaba en cancha.
- Goles en contra con él en cancha (GA.on), nivel B: Goles que recibió el equipo mientras el jugador estaba en cancha.
- Goles a favor cada 90 en cancha (GF/90.on), nivel B: Goles del equipo cada 90 minutos con el jugador en cancha.
- Goles en contra cada 90 en cancha (GA/90.on), nivel B: Goles en contra cada 90 minutos con el jugador en cancha.
- Net Rating (NR), nivel B: Diferencia de gol del equipo cada 90 minutos con el jugador en cancha. Es resultado del equipo, no producción individual.
- Net Rating relativo (NR.rel), nivel B: NR del jugador menos el de los suplentes de su posición: lo que suma frente al reemplazo.
- Net Rating con xG (NR.xG), nivel B: NR con goles esperados en lugar de goles: tiene menos ruido que el NR común. Solo partidos de liga.
- Expected Wins Added (EWA), nivel B: Victorias esperadas que aporta frente al reemplazo por los goles a favor con él en cancha. Estimado.
- Expected Losses Added (ELA), nivel B: Derrotas esperadas que suma frente al reemplazo por los goles en contra. Negativo es bueno. Estimado.
- Participación en goles (%PartG), nivel B: Porcentaje de los goles del equipo con él en cancha en los que hizo el gol o la asistencia.
- Dependencia del goleador (%Dep), nivel B: Porcentaje de todos los goles del equipo en la ventana elegida que marcó o asistió.
- G+A entrando desde el banco (G+A.s), nivel B: Goles más asistencias en los partidos en que entró desde el banco.
- Minutos entrando desde el banco (Min.s), nivel B: Minutos que jugó en los partidos en que entró desde el banco.
- Eficiencia como suplente (G+A/90.s), nivel B: Goles más asistencias cada 90 minutos cuando entró desde el banco.
- Racha goleadora (Rch.G), nivel B: Mayor cantidad de partidos seguidos en los que convirtió.
- Racha de asistencias (Rch.A), nivel B: Mayor cantidad de partidos seguidos con al menos una asistencia.
- Consistencia de la calificación (σCalif), nivel B: Desvío estándar de su nota por partido: cuanto más bajo, más parejo rinde.

**De jugador: Evolución y proyección** (6)

- Índice de rendimiento (Índ.), nivel B: Rendimiento global de 0 a 100 frente a los jugadores de su posición. Estimado.
- Cobertura del índice (Cob.), nivel B: Parte de los pesos del índice que tienen datos. Con menos de 0,6 el índice queda n/d.
- Mejoría α (Mej.α), nivel B: Cuánto cambió su rendimiento reciente frente al resto de su temporada, en sus propias estadísticas. 50 = sin cambio.
- Mejoría β (Mej.β), nivel B: Puntos que subió o bajó su índice de rendimiento entre sus últimas 10 apariciones y las 10 anteriores.
- Potencial α (Pot.α), nivel B: Percentil que puede alcanzar en su pico de edad según su nivel y su tendencia. Proyección con rango de 8 puntos.
- Potencial β (Pot.β), nivel B: Índice de 0 a 100 que combina nivel actual, tendencia y edad para ordenar el plantel.

**De equipo: Resultados** (16)

- Partidos jugados (PJ), nivel B: Partidos oficiales jugados en la ventana elegida.
- Partidos ganados (PG), nivel B: Partidos ganados. Una definición por penales cuenta como empate.
- Partidos empatados (PE), nivel B: Partidos empatados, incluidos los que se definieron por penales.
- Partidos perdidos (PP), nivel B: Partidos perdidos.
- Porcentaje de victorias (%PG), nivel B: Porcentaje de partidos ganados.
- Porcentaje de empates (%PE), nivel B: Porcentaje de partidos empatados.
- Porcentaje de derrotas (%PP), nivel B: Porcentaje de partidos perdidos.
- Puntos (Pts), nivel B: Puntos con el sistema de liga: 3 por victoria y 1 por empate.
- Puntos por partido (Pts/PJ), nivel B: Puntos promedio por partido jugado.
- Goles a favor (GF), nivel B: Goles convertidos, sin contar la tanda de penales.
- Goles en contra (GC), nivel B: Goles recibidos, sin contar la tanda de penales.
- Diferencia de gol (DG), nivel B: Goles a favor menos goles en contra.
- Vallas invictas (VI), nivel B: Partidos en los que no recibió goles.
- Vallas invictas (%) (%VI), nivel B: Porcentaje de partidos sin recibir goles.
- Partidos sin marcar (SM), nivel B: Partidos en los que no convirtió.
- Partidos sin marcar (%) (%SM), nivel B: Porcentaje de partidos en los que no convirtió.

**De equipo: Goles** (18)

- Goles a favor en el primer tiempo (GF.1T), nivel B: Goles convertidos antes del descanso.
- Goles en contra en el primer tiempo (GC.1T), nivel B: Goles recibidos antes del descanso.
- Goles de cabeza (G.cab), nivel A: Goles de cabeza. Solo partidos de liga.
- Goles desde fuera del área (G.afu), nivel A: Goles con remates desde fuera del área. Solo partidos de liga.
- Goles desde el área chica (G.ach), nivel A: Goles con remates desde el área chica. Solo partidos de liga.
- Goles de contraataque (G.contra), nivel A: Goles de contraataque. Solo partidos de liga.
- Goles después de un centro (G.cent), nivel A: Goles que llegaron después de un centro. Solo partidos de liga.
- Goles de pie izquierdo (G.izq), nivel A: Goles con el pie izquierdo. Solo partidos de liga.
- Goles de pie derecho (G.der), nivel A: Goles con el pie derecho. Solo partidos de liga.
- Goles de cabeza (%) (%G.cab), nivel B: Porcentaje de los goles que fueron de cabeza. Solo partidos de liga.
- Goles desde fuera del área (%) (%G.afu), nivel B: Porcentaje de los goles que llegaron con remates desde fuera del área. Solo partidos de liga.
- Goles de pelota parada (%) (%G.PP), nivel B: Porcentaje de los goles que llegaron de pelota parada. Solo partidos de liga.
- Goles en contra del rival (AG), nivel B: Goles que los rivales metieron en su propio arco a favor del equipo.
- Goles del equipo anulados por el VAR (VAR+), nivel B: Goles del equipo que se anularon después de la revisión del VAR.
- Goles del rival anulados por el VAR (VAR−), nivel B: Goles del rival que se anularon después de la revisión del VAR.
- Goles de cabeza en contra (GC.cab), nivel A: Goles de cabeza que recibió. Solo partidos de liga.
- Goles en contra desde fuera del área (GC.afu), nivel A: Goles que recibió con remates desde fuera del área. Solo partidos de liga.
- Goles de contraataque en contra (GC.contra), nivel A: Goles que recibió de contraataque. Solo partidos de liga.

**De equipo: Balón parado** (16)

- Goles de penal (G.pen), nivel A: Goles de penal en el tiempo de juego. Solo partidos de liga.
- Goles de tiro libre (G.TL), nivel A: Goles de tiro libre directo. Solo partidos de liga.
- Goles de córner (G.córn), nivel A: Goles en jugadas de córner. Solo partidos de liga.
- Goles de pelota parada (G.PP), nivel A: Goles en jugadas de pelota parada. Solo partidos de liga.
- Goles de pelota parada en contra (GC.PP), nivel A: Goles que recibió en jugadas de pelota parada. Solo partidos de liga.
- xG de pelota parada (xG.PP), nivel A: XG generado en córners, tiros libres y penales.
- xG de pelota parada en contra (xGA.PP), nivel A: XG que generó el rival con pelota parada.
- xG de pelota parada (%) (%xG.PP), nivel B: Parte del xG del equipo que llegó de pelota parada.
- Córners a favor (Córn.), nivel A: Tiros de esquina a favor.
- Córners en contra (Córn.c), nivel A: Tiros de esquina del rival.
- Tiros libres a favor (TL), nivel A: Tiros libres a favor.
- Penales a favor (Pen.), nivel A: Penales a favor en el tiempo de juego. Solo partidos de liga.
- Penales convertidos (Pen.G), nivel A: Penales a favor que terminaron en gol. Solo partidos de liga.
- Efectividad en penales (%Pen), nivel B: Porcentaje de penales a favor convertidos.
- Penales en contra (Pen.c), nivel A: Penales en contra en el tiempo de juego. Solo partidos de liga.
- Penales convertidos en contra (Pen.Gc), nivel A: Penales en contra que terminaron en gol. Solo partidos de liga.

**De equipo: Ataque y tiros** (26)

- Remates (Rem.), nivel A: Remates totales: al arco, afuera y bloqueados.
- Remates al arco (R.arco), nivel A: Remates que iban al arco.
- Remates desviados (R.af), nivel A: Remates que se fueron afuera sin tocar a nadie.
- Remates bloqueados (R.bloq), nivel A: Remates del equipo que bloqueó un rival.
- Precisión de remate (%Arco), nivel B: Porcentaje de remates que fueron al arco.
- Remates dentro del área (R.área), nivel A: Remates desde dentro del área.
- Remates fuera del área (R.afu), nivel A: Remates desde fuera del área.
- Remates dentro del área (%) (%Área), nivel B: Porcentaje de remates desde dentro del área: más cerca del arco, mejores ocasiones.
- Goles por remate (G/Rem), nivel B: Goles por cada remate.
- Ocasiones claras (OC), nivel A: Ocasiones claras de gol que generó.
- Ocasiones claras falladas (OC.F), nivel A: Ocasiones claras que no convirtió.
- Ocasiones claras convertidas (OC.G), nivel B: Ocasiones claras que terminaron en gol.
- Conversión de ocasiones claras (%OC), nivel B: Porcentaje de ocasiones claras que terminaron en gol.
- Ataques (Atq.), nivel A: Avances con la pelota hacia el campo rival, según el conteo de la fuente.
- Ataques peligrosos (AtqP), nivel A: Ataques que llegaron a zona de peligro cerca del arco rival.
- Ataques peligrosos (%) (%AtqP), nivel B: Porcentaje de los ataques que llegaron a zona de peligro.
- Ataques peligrosos del partido (AtqP.tot), nivel B: Ataques peligrosos de los dos equipos sumados: la base del dominio.
- Dominio (Dom.), nivel B: Parte de los ataques peligrosos del partido que fueron del equipo. Aproxima el Field Tilt.
- Centros (Cent.), nivel A: Centros que intentó hacia el área.
- Centros completados (C.comp), nivel A: Centros que encontraron a un compañero.
- Precisión de centro (%Cent), nivel B: Porcentaje de centros que encontraron a un compañero.
- Regates intentados (Reg.I), nivel A: Regates que intentaron los jugadores del equipo.
- Regates exitosos (Reg), nivel A: Regates que salieron bien.
- Efectividad en regates (%Reg), nivel B: Porcentaje de regates que salieron bien.
- Pases clave (P.clave), nivel A: Pases que terminaron en un remate.
- Fueras de juego (Off), nivel A: Veces que un jugador del equipo quedó en posición adelantada.

**De equipo: Defensa** (13)

- Ocasiones claras concedidas (OC.c), nivel A: Ocasiones claras de gol que le generó el rival.
- Remates del rival (Rem.c), nivel A: Remates que hizo el rival.
- Remates al arco del rival (RA.c), nivel A: Remates del rival que fueron al arco del equipo.
- Entradas (Ent.), nivel A: Entradas de los jugadores del equipo.
- Entradas ganadas (Ent.G), nivel A: Entradas ganadas. Solo partidos de liga.
- Intercepciones (Int.), nivel A: Pases del rival que cortaron los jugadores del equipo.
- Despejes (Desp.), nivel A: Pelotas que alejó de su área. Solo partidos de liga.
- Duelos ganados (Duel.G), nivel A: Disputas uno contra uno que ganó.
- Duelos aéreos ganados (Aér.G), nivel A: Duelos por arriba ganados, suma de los jugadores del equipo.
- Acciones defensivas (A.def), nivel B: Entradas más intercepciones.
- Bloqueos (Bloq.), nivel A: Remates del rival que bloquearon los jugadores del equipo.
- Atajadas (Ataj.), nivel A: Atajadas de los arqueros del equipo.
- Presiones (Pres.), nivel C: Presiones sobre el rival con la pelota. Ninguna fuente gratuita permitida las publica.

**De equipo: Rendimiento vs esperado (xG)** (16)

- Goles esperados (xG), nivel A: Suma de la probabilidad de gol de cada remate del equipo según el modelo de la fuente.
- Goles esperados en contra (xGA), nivel A: XG de los remates del rival.
- xG sin penales (npxG), nivel A: XG sin contar los penales, según la fuente.
- xG sin penales en contra (npxGA), nivel A: XG sin penales de los remates del rival.
- Diferencia de xG (xGD), nivel B: XG a favor menos xG en contra: quién generó mejores ocasiones.
- Goles menos xG (G−xG), nivel B: Goles por encima o por debajo de lo esperado por la calidad de los remates.
- Goles en contra menos xGA (GC−xGA), nivel B: Goles recibidos por encima o por debajo de lo esperado. Negativo es bueno.
- xG por remate (xG/Rem), nivel B: Calidad media de las ocasiones: el xG de cada remate en promedio.
- xG de jugada (xG.JA), nivel A: XG generado en jugadas, sin contar la pelota parada.
- xG al arco (xGOT), nivel A: XG de los remates al arco medido después del remate.
- xG al arco en contra (xGOT.c), nivel A: XG después del remate de los tiros al arco del rival.
- Calidad de definición (Def.), nivel B: XGOT menos xG: positivo si los remates al arco fueron mejores que la ocasión que los generó.
- Goles evitados (G.evit), nivel B: Goles que evitaron los arqueros frente al xGOT de los remates del rival.
- Puntos esperados de la fuente (xPts.F), nivel A: Puntos esperados que publica la fuente. Sirven para validar los propios.
- Puntos esperados (xPts), nivel B: Puntos esperados con el xG de ambos equipos y una distribución de Poisson. Estimado: supone goles independientes.
- Puntos menos xPts (Pts−xPts), nivel B: Puntos reales menos puntos esperados por el xG.

**De equipo: Métricas propias** (5)

- Puntos pitagóricos (Pts.pit), nivel B: Puntos esperados según goles a favor y en contra con la fórmula pitagórica. Estimado.
- Net Rating del equipo (NR), nivel B: Diferencia de gol por partido.
- Net Rating con xG (NR.xG), nivel B: Diferencia de xG por partido: menos ruido que la diferencia de gol.
- Concentración de goles (HHI), nivel B: Suma de los cuadrados de la parte de goles de cada jugador. Cerca de 1 = depende de uno solo.
- Exponente pitagórico (x), nivel B: Exponente que mejor ajusta los puntos de la tabla de la liga, calibrado por mínimos cuadrados.

**De equipo: Posesión y circulación** (17)

- Posesión (Pos.), nivel A: Porcentaje del tiempo con la pelota, promedio por partido.
- Pases intentados (Pases), nivel A: Pases que intentaron los jugadores del equipo.
- Pases completados (P.comp), nivel A: Pases que llegaron a un compañero.
- Precisión de pase (%Pase), nivel B: Porcentaje de pases que llegaron a destino.
- Pases largos (P.larg), nivel A: Pases largos intentados.
- Pases largos completados (PL.comp), nivel A: Pases largos que llegaron a un compañero.
- Precisión de pase largo (%PL), nivel B: Porcentaje de pases largos que llegaron a destino.
- Verticalidad (Vert.), nivel B: Porcentaje de los pases que fueron largos: cuánto busca jugar directo.
- Pases del rival (Pases.c), nivel A: Pases que intentó el rival.
- Pérdidas de posesión (Pérd.), nivel A: Pelotas perdidas, suma de las de cada jugador del equipo. No hay dato del rival.
- Recuperaciones (Recup.), nivel A: Pelotas recuperadas, suma de las de cada jugador del equipo. No hay dato del rival.
- Conducciones (Cond.), nivel A: Avances llevando la pelota, suma de los jugadores del equipo.
- Acciones defensivas del PPDA (Acc.PPDA), nivel B: Entradas, intercepciones y faltas propias: el denominador del PPDA.
- PPDA (PPDA), nivel B: Pases que deja dar al rival por cada acción defensiva propia. Más bajo = presión más intensa. Estimado sin zonas.
- Pases progresivos (P.prog), nivel C: Pases que avanzan de forma clara hacia el arco rival. Ninguna fuente permitida los publica.
- Pases al último tercio (P.3/3), nivel C: Pases que llegan al último tercio de la cancha. Ninguna fuente permitida los publica.
- Field Tilt (FT), nivel C: Parte de los pases en el último tercio que son propios. Sin pases por zona queda n/d; ver Dominio.

**De equipo: Disciplina y árbitros** (8)

- Faltas cometidas (Falt.), nivel A: Faltas que cometió el equipo.
- Faltas recibidas (F.rec), nivel A: Faltas que le cometió el rival.
- Tarjetas amarillas (Amar.), nivel A: Amonestaciones a jugadores del equipo.
- Expulsiones (Rojas), nivel A: Expulsiones de jugadores del equipo.
- Amarillas del rival (Amar.r), nivel A: Amonestaciones a jugadores del rival.
- Expulsiones del rival (Rojas.r), nivel A: Expulsiones de jugadores del rival.
- Árbitro (Árb.), nivel A: Árbitro principal del partido.
- Amarillas por partido del árbitro (Árb.Am), nivel B: Amarillas por partido que muestra ese árbitro en los partidos de liga cargados.

**De equipo: Tramos de minutos** (12)

- Goles a favor del minuto 0 al 15 (GF 0-15), nivel B: Goles convertidos entre el inicio y el minuto 15.
- Goles a favor del minuto 16 al 30 (GF 16-30), nivel B: Goles convertidos entre los minutos 16 y 30.
- Goles a favor del minuto 31 al 45 (GF 31-45), nivel B: Goles convertidos entre el minuto 31 y el final del primer tiempo, con el descuento.
- Goles a favor del minuto 46 al 60 (GF 46-60), nivel B: Goles convertidos entre el inicio del segundo tiempo y el minuto 60.
- Goles a favor del minuto 61 al 75 (GF 61-75), nivel B: Goles convertidos entre los minutos 61 y 75.
- Goles a favor del minuto 76 al 90 (GF 76-90), nivel B: Goles convertidos entre el minuto 76 y el final, con el descuento.
- Goles en contra del minuto 0 al 15 (GC 0-15), nivel B: Goles recibidos entre el inicio y el minuto 15.
- Goles en contra del minuto 16 al 30 (GC 16-30), nivel B: Goles recibidos entre los minutos 16 y 30.
- Goles en contra del minuto 31 al 45 (GC 31-45), nivel B: Goles recibidos entre el minuto 31 y el final del primer tiempo, con el descuento.
- Goles en contra del minuto 46 al 60 (GC 46-60), nivel B: Goles recibidos entre el inicio del segundo tiempo y el minuto 60.
- Goles en contra del minuto 61 al 75 (GC 61-75), nivel B: Goles recibidos entre los minutos 61 y 75.
- Goles en contra del minuto 76 al 90 (GC 76-90), nivel B: Goles recibidos entre el minuto 76 y el final, con el descuento.

**De equipo: Local y visitante** (2)

- Estadio (Estadio), nivel A: Estadio donde se jugó el partido.
- Ventaja de localía (Loc.), nivel B: Puntos por partido de local menos puntos por partido de visitante.

**De equipo: Rivales y calendario** (15)

- Días de descanso (Desc.), nivel B: Días entre este partido y el partido oficial anterior, promedio en la ventana.
- Elo del equipo (Elo), nivel B: Elo propio del equipo antes del partido, calculado con todos los resultados de la liga.
- Elo del rival (Elo.r), nivel B: Elo propio del rival antes del partido.
- Calidad del calendario (Cal.), nivel B: Elo promedio de los rivales enfrentados en la ventana.
- Probabilidad de victoria (P(G)), nivel B: Probabilidad de ganar antes del partido según el Elo. Estimado.
- Probabilidad de empate (P(E)), nivel B: Probabilidad de empatar antes del partido según el Elo. Estimado.
- Probabilidad de derrota (P(P)), nivel B: Probabilidad de perder antes del partido según el Elo. Estimado.
- Sorpresa (Sorp.), nivel B: Resultado menos la probabilidad que daba el Elo: lejos de 0 = resultado inesperado. Estimado.
- Brier score del Elo (Brier), nivel B: Error del pronóstico del Elo en los partidos de la ventana. Más bajo = mejor calibrado.
- Puntos contra rivales del tercio alto (Pts.alto), nivel B: Puntos por partido contra rivales del tercio alto de la tabla de liga.
- Puntos contra rivales del tercio medio (Pts.med), nivel B: Puntos por partido contra rivales del tercio medio de la tabla de liga.
- Puntos contra rivales del tercio bajo (Pts.bajo), nivel B: Puntos por partido contra rivales del tercio bajo de la tabla de liga.
- Temperatura (Temp.), nivel A: Temperatura a la hora del partido en la ciudad del estadio.
- Lluvia (Lluv.), nivel A: Lluvia en la hora del partido en la ciudad del estadio.
- Bajas del rival (Bajas.r), nivel A: Jugadores del rival ausentes por lesión o suspensión.

**De equipo: Forma y rachas** (19)

- Forma reciente (Forma), nivel B: Puntos en los últimos 5 partidos de la ventana elegida.
- Racha de victorias (Rch.G), nivel B: Mayor cantidad de victorias seguidas.
- Racha invicta (Rch.Inv), nivel B: Mayor cantidad de partidos seguidos sin perder.
- Racha de derrotas (Rch.P), nivel B: Mayor cantidad de derrotas seguidas.
- Racha de vallas invictas (Rch.VI), nivel B: Mayor cantidad de partidos seguidos sin recibir goles.
- Minutos ganando (Min.+), nivel B: Minutos que el equipo estuvo arriba en el marcador.
- Minutos empatando (Min.=), nivel B: Minutos con el marcador igualado.
- Minutos perdiendo (Min.−), nivel B: Minutos que el equipo estuvo abajo en el marcador.
- Puntos remontados (Pts.rem), nivel B: Puntos que sumó en partidos en los que estuvo abajo en el marcador en algún momento.
- Puntos perdidos desde la ventaja (Pts.perd), nivel B: Puntos que dejó escapar en partidos en los que estuvo arriba en el marcador.
- Consistencia de goles a favor (σGF), nivel B: Desvío estándar de los goles a favor por partido: más bajo = rinde más parejo.
- Consistencia de goles en contra (σGC), nivel B: Desvío estándar de los goles en contra por partido.
- Rotación (Rot.), nivel B: Cambios promedio en el once inicial respecto del partido anterior.
- Estabilidad del once (Jacc.), nivel B: Titulares en común entre partidos seguidos sobre titulares distintos en total (índice de Jaccard).
- Edad del equipo (Edad), nivel B: Edad promedio de los jugadores que usó, ponderada por los minutos que jugó cada uno.
- Minutos de jugadores de hasta 21 años (%Min≤21), nivel B: Parte de los minutos del plantel que jugaron futbolistas de 21 años o menos.
- Minutos de jugadores de 22 a 26 años (%Min22-26), nivel B: Parte de los minutos del plantel que jugaron futbolistas de 22 a 26 años.
- Minutos de jugadores de 27 a 31 años (%Min27-31), nivel B: Parte de los minutos del plantel que jugaron futbolistas de 27 a 31 años.
- Minutos de jugadores de 32 años o más (%Min32+), nivel B: Parte de los minutos del plantel que jugaron futbolistas de 32 años o más.

**De equipo: Tabla de posiciones y el equipo contra la liga** (1)

- Posición en la tabla (Puesto), nivel A: Puesto en la tabla de su zona al último partido cargado del torneo.

### Anexo D. Las 25 vistas armadas

- **Resumen** (jugador): Lo básico del plantel: partidos, minutos, goles, asistencias, calificación y tarjetas.
- **Participación** (jugador): Cuánto y cómo jugó cada uno: titularidades, banco, minutos, penales y datos de la ficha.
- **Ataque** (jugador): Remates, goles por tipo, xG, regates y faltas recibidas.
- **Creación** (jugador): Pases, pases clave, xA, centros, conducciones y pérdidas.
- **Defensa** (jugador): Entradas, intercepciones, despejes, duelos y errores.
- **Disciplina** (jugador): Tarjetas, faltas, penales cometidos y suspensiones.
- **Rendimiento vs esperado** (jugador): Goles y asistencias frente a lo esperado por la calidad de las ocasiones.
- **Porteros** (jugador): Solo arqueros: goles recibidos, atajadas, goles evitados, penales y salidas.
- **Físico y carga** (jugador): Minutos acumulados y carga reciente. La distancia y los sprints no tienen fuente gratuita.
- **Métricas propias** (jugador): Resultados del equipo con el jugador en cancha: NR, EWA y ELA, participación en goles y rachas.
- **Evolución y proyección** (jugador): Índice de rendimiento, Mejoría α y β y Potencial α y β. Todas son estimaciones.
- **Resultados** (equipo): Partidos, puntos, goles, vallas invictas y partidos sin marcar.
- **Goles** (equipo): Goles por tipo, por pierna y por tiempo, a favor y en contra.
- **Ataque y tiros** (equipo): Remates, ocasiones claras, ataques peligrosos, dominio, centros y regates.
- **Rendimiento vs esperado (xG)** (equipo): XG a favor y en contra, xG al arco, goles evitados y puntos esperados.
- **Posesión y circulación** (equipo): Posesión, pases, verticalidad, pérdidas, recuperaciones y PPDA.
- **Defensa** (equipo): Remates y ocasiones del rival, entradas, intercepciones, duelos y atajadas.
- **Balón parado** (equipo): Córners, tiros libres, penales y goles y xG de pelota parada.
- **Disciplina y árbitros** (equipo): Tarjetas y faltas de los dos equipos y el árbitro de cada partido.
- **Tramos de minutos** (equipo): Goles a favor y en contra en cada tramo de 15 minutos.
- **Local y visitante** (equipo): Rendimiento según dónde se jugó el partido.
- **Rivales y calendario** (equipo): Elo propio y del rival, probabilidades previas, descanso, clima y bajas del rival.
- **Forma y rachas** (equipo): Forma reciente, rachas, minutos con ventaja, remontadas, rotación y edad del equipo.
- **Métricas propias** (equipo): NR del equipo, puntos esperados y pitagóricos y concentración de goles.
- **Tabla de posiciones y el equipo contra la liga** (equipo): Posición en la tabla, puntos y goles, Elo y localía frente al resto de la liga.

### Anexo E. Las 105 conclusiones automáticas

Según el valor, el sistema elige el texto alto, medio o bajo. Las llaves se completan con los datos: {valor}, {referencia}, {jugador}, {percentil} y {n}.

**Equipo** (29)

- Goles a favor. Alto: «Es de los equipos que más goles hacen: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Hace una cantidad de goles normal para la liga: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Le cuesta hacer goles: {valor} por partido en todas las competiciones (la liga promedia {referencia}).»
- Goles en contra. Alto: «Recibe muchos goles: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Recibe una cantidad de goles normal para la liga: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Es de las defensas que menos goles reciben: {valor} por partido en todas las competiciones (la liga promedia {referencia}).»
- Posesión. Alto: «Juega con la pelota: tiene el {valor} de posesión en todas las competiciones (la liga promedia {referencia}).» Medio: «Posesión en la zona media: {valor} en todas las competiciones (la liga promedia {referencia}).» Bajo: «Cede la pelota: tiene el {valor} de posesión en todas las competiciones (la liga promedia {referencia}).»
- Remates. Alto: «Llega mucho al arco: {valor} remates por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Remates en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Remata poco: {valor} remates por partido en todas las competiciones (la liga promedia {referencia}).»
- Remates en contra. Alto: «Le llegan mucho: recibe {valor} remates por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Remates en contra en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Le llegan poco: recibe {valor} remates por partido en todas las competiciones (la liga promedia {referencia}).»
- Calidad de las ocasiones. Alto: «Genera ocasiones de calidad: {valor} de xG por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Calidad de las ocasiones en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Genera pocas ocasiones claras: {valor} de xG por partido en todas las competiciones (la liga promedia {referencia}).»
- Ocasiones que concede. Alto: «Concede ocasiones claras: {valor} de xG en contra por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Ocasiones que concede en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Concede muy poco: {valor} de xG en contra por partido en todas las competiciones (la liga promedia {referencia}).»
- Vallas invictas. Alto: «Deja el arco en cero seguido: valla invicta en el {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).» Medio: «Vallas invictas en la zona media: {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).» Bajo: «Casi siempre le convierten: valla invicta en solo el {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).»
- Precisión de pase. Alto: «Asocia mucho: {valor} de pases correctos en todas las competiciones (la liga promedia {referencia}).» Medio: «Precisión de pase en la zona media: {valor} en todas las competiciones (la liga promedia {referencia}).» Bajo: «Juega más directo: {valor} de pases correctos en todas las competiciones (la liga promedia {referencia}).»
- Córners. Alto: «Gana muchos córners: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Córners en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Gana pocos córners: {valor} por partido en todas las competiciones (la liga promedia {referencia}).»
- Entradas. Alto: «Defiende mucho al choque: {valor} entradas por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Entradas en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Hace pocas entradas: {valor} por partido; defiende más de posición en todas las competiciones (la liga promedia {referencia}).»
- Partidos sin marcar. Alto: «Se queda en blanco seguido: no marca en el {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).» Medio: «Partidos sin marcar en la zona media: {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).» Bajo: «Casi siempre convierte: no marca solo en el {valor} de los partidos en todas las competiciones (la liga promedia {referencia}).»
- Remates al arco. Alto: «Exige mucho al arquero rival: {valor} remates al arco por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Remates al arco en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Le cuesta patear al arco: {valor} remates al arco por partido en todas las competiciones (la liga promedia {referencia}).»
- Remates al arco recibidos. Alto: «Le patean mucho al arco: {valor} remates al arco recibidos por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Remates al arco recibidos en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Le patean poco al arco: {valor} remates al arco recibidos por partido en todas las competiciones (la liga promedia {referencia}).»
- Intercepciones. Alto: «Lee bien los pases del rival: {valor} intercepciones por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Intercepciones en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Intercepta poco: {valor} por partido; recupera de otra forma en todas las competiciones (la liga promedia {referencia}).»
- Cantidad de pases. Alto: «Toca mucho la pelota: {valor} pases por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Cantidad de pases en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Da pocos pases: {valor} por partido; juega más vertical en todas las competiciones (la liga promedia {referencia}).»
- Ocasiones claras convertidas. Alto: «Aprovecha las ocasiones claras: convierte el {valor} ({n} ocasiones).» Medio: «Convierte una parte normal de sus ocasiones claras: el {valor}.» Bajo: «Desperdicia ocasiones claras: convierte solo el {valor} de {n}.»
- Precisión de remate. Alto: «Patea con precisión: el {valor} de sus remates van al arco.» Medio: «El {valor} de sus remates van al arco, lo normal.» Bajo: «Remata mucho desviado: solo el {valor} de los remates van al arco.»
- Goles de afuera del área. Alto: «Tiene gol de media distancia: el {valor} de sus goles llegan de afuera del área.» Bajo: «Casi todos sus goles son dentro del área: solo el {valor} llegan de afuera.»
- Goles de contraataque. Alto: «Lastima de contraataque: el {valor} de sus goles llegan así.» Bajo: «Casi no convierte de contraataque: el {valor} de sus goles.»
- Goles recibidos de afuera. Alto: «Le convierten mucho de afuera: el {valor} de los goles que recibe.» Bajo: «Casi no le convierten de afuera del área: el {valor} de los goles en contra.»
- Goles de contraataque recibidos. Alto: «Lo lastiman de contraataque: el {valor} de los goles que recibe llegan así.» Bajo: «Se cuida de los contraataques: el {valor} de los goles en contra llegan así.»
- Goles en el cierre. Alto: «Termina fuerte: el {valor} de sus goles llegan del minuto 76 en adelante.» Bajo: «Pocas veces define al final: el {valor} de sus goles llegan del 76 en adelante.»
- Goles recibidos en el cierre. Alto: «Se cae al final: el {valor} de los goles que recibe llegan del minuto 76 en adelante.» Bajo: «Cierra bien los partidos: solo el {valor} de los goles en contra llegan del 76 en adelante.»
- Goles en el arranque. Alto: «Sale a ganar desde el arranque: el {valor} de sus goles llegan en los primeros 15 minutos.» Bajo: «Arranca lento: solo el {valor} de sus goles llegan en los primeros 15 minutos.»
- Goles del primer tiempo. Alto: «Es de primer tiempo: el {valor} de sus goles llegan antes del descanso.» Bajo: «Es de segundo tiempo: solo el {valor} de sus goles llegan antes del descanso.»
- Puntos ganados desde atrás. Alto: «Tiene reacción: suma {valor} puntos por partido después de ir perdiendo.» Medio: «Rescata de vez en cuando: {valor} puntos por partido después de ir perdiendo.» Bajo: «Cuando va abajo casi no lo da vuelta: {valor} puntos por partido desde atrás.»
- Puntos perdidos con ventaja. Alto: «Deja escapar ventajas: pierde {valor} puntos por partido estando arriba.» Medio: «A veces se le escapa una ventaja: {valor} puntos por partido.» Bajo: «Sabe cuidar una ventaja: pierde solo {valor} puntos por partido estando arriba.»
- Ocasiones claras concedidas. Alto: «Concede muchas ocasiones claras: {valor} por partido.» Medio: «Concede una cantidad normal de ocasiones claras: {valor} por partido.» Bajo: «Casi no concede ocasiones claras: {valor} por partido.»

**Disciplina** (3)

- Faltas. Alto: «Hace muchas faltas: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Faltas en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Es de los equipos más limpios: {valor} faltas por partido en todas las competiciones (la liga promedia {referencia}).»
- Tarjetas amarillas. Alto: «Recibe muchas tarjetas: {valor} amarillas por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Tarjetas amarillas en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Recibe pocas tarjetas: {valor} amarillas por partido en todas las competiciones (la liga promedia {referencia}).»
- Expulsiones. Alto: «Se queda con uno menos seguido: {valor} rojas por partido en todas las competiciones (la liga promedia {referencia}).» Medio: «Expulsiones en la zona media: {valor} por partido en todas las competiciones (la liga promedia {referencia}).» Bajo: «Casi no tiene expulsados: {valor} rojas por partido en todas las competiciones (la liga promedia {referencia}).»

**Pelota parada** (6)

- Goles recibidos de pelota parada. Alto: «Le cuesta la pelota parada: el {valor} de los goles que recibe llegan así ({n} goles con relato).» Medio: «Recibe de pelota parada una parte normal de sus goles: el {valor}.» Bajo: «Defiende bien la pelota parada: solo el {valor} de los goles que recibe llegan así.»
- Goles de pelota parada. Alto: «La pelota parada es un arma: el {valor} de sus goles llegan así ({n} goles con relato).» Medio: «Saca de la pelota parada una parte normal de sus goles: el {valor}.» Bajo: «Casi no convierte de pelota parada: el {valor} de sus goles.»
- Goles de cabeza recibidos. Alto: «Le hacen muchos goles de cabeza: el {valor} de los que recibe.» Bajo: «Casi no le convierten de cabeza: el {valor} de los goles que recibe.»
- Goles de cabeza. Alto: «Es fuerte de cabeza: el {valor} de sus goles son de cabeza.» Bajo: «Casi no convierte de cabeza: el {valor} de sus goles.»
- Goles de córner recibidos. Alto: «Sufre los córners: el {valor} de los goles que recibe llegan de córner.» Bajo: «Defiende bien los córners: solo el {valor} de los goles en contra llegan de córner.»
- Penales convertidos. Alto: «Es efectivo desde los doce pasos: convierte el {valor} de los penales ({n}).» Medio: «Convierte una parte normal de los penales: el {valor} de {n}.» Bajo: «Falla muchos penales: convierte solo el {valor} de {n}.»

**Arqueros** (7)

- Penales atajados. Alto: «Los arqueros son buenos en los penales: atajaron el {valor} de los que enfrentaron ({n} penales).» Medio: «Los arqueros atajan una parte normal de los penales: el {valor} ({n} penales).» Bajo: «A los arqueros les cuestan los penales: atajaron el {valor} de {n}.»
- Atajadas. Alto: «Los arqueros sostienen al equipo: atajan el {valor} de los remates al arco.» Medio: «Los arqueros atajan una parte normal de los remates al arco: el {valor}.» Bajo: «A los arqueros les convierten mucho: atajan solo el {valor} de los remates al arco.»
- Goles evitados. Alto: «Los arqueros evitan goles: {valor} goles evitados cada 90 minutos frente a lo esperado por los remates.» Medio: «Los arqueros atajan lo esperado por la calidad de los remates ({valor} goles evitados cada 90).» Bajo: «Los arqueros reciben más de lo esperado: {valor} goles evitados cada 90 minutos.»
- Salidas del arquero. Alto: «Los arqueros salen bien a cortar: el {valor} de sus salidas son buenas.» Medio: «Las salidas de los arqueros salen bien el {valor} de las veces.» Bajo: «A los arqueros les cuestan las salidas: solo el {valor} son buenas.»
- Juego con los pies. Alto: «Los arqueros juegan bien con los pies: aciertan el {valor} de sus pases.» Bajo: «Los arqueros sufren con la pelota en los pies: aciertan el {valor} de sus pases.»
- Saque largo. Alto: «Los arqueros sacan largo: el {valor} de sus pases son pelotazos.» Bajo: «Los arqueros salen jugando corto: solo el {valor} de sus pases son largos.»
- Atajadas dentro del área. Alto: «A los arqueros les patean de cerca: el {valor} de sus atajadas son dentro del área.» Bajo: «A los arqueros les patean de lejos: solo el {valor} de las atajadas son dentro del área.»

**Defensores** (7)

- Faltas de los defensores. Alto: «Los defensores hacen muchas faltas: {valor} veces su parte de los minutos (juegan el {referencia} de los minutos).» Bajo: «Los defensores hacen pocas faltas para lo que juegan: {valor} veces su parte de los minutos.»
- Duelos aéreos de los defensores. Alto: «Los defensores dominan el juego aéreo: ganan el {valor} de los duelos por arriba.» Medio: «Los defensores ganan una parte normal de los duelos aéreos: el {valor}.» Bajo: «A los defensores les cuesta el juego aéreo: ganan solo el {valor} de los duelos por arriba.»
- Errores que terminan en gol. Alto: «Los defensores cometen la mayoría de los errores que terminan en gol: {valor} veces su parte de los minutos.» Bajo: «Los defensores casi no cometen errores que terminan en gol: {valor} veces su parte de los minutos.»
- Entradas de los defensores. Alto: «Los defensores ganan sus entradas: el {valor}.» Medio: «Los defensores ganan una parte normal de sus entradas: el {valor}.» Bajo: «A los defensores les cuestan las entradas: ganan solo el {valor}.»
- Salida de los defensores. Alto: «Los defensores salen limpio: aciertan el {valor} de sus pases.» Medio: «Los defensores aciertan el {valor} de sus pases.» Bajo: «Los defensores erran mucho en la salida: aciertan el {valor} de sus pases.»
- Goles de los defensores. Alto: «Los defensores aportan goles: {valor} veces su parte de los minutos.» Medio: «Los defensores aportan algún gol ({valor} veces su parte de los minutos).» Bajo: «Los defensores casi no convierten: {valor} veces su parte de los minutos.»
- Defensores regateados. Alto: «A los defensores los gambetean mucho: {valor} veces su parte de los minutos.» Bajo: «A los defensores casi no los pasan: {valor} veces su parte de los minutos.»

**Mediocampistas** (7)

- Pases clave de los mediocampistas. Alto: «Los mediocampistas generan muchas ocasiones: {valor} veces su parte de los minutos en pases clave.» Medio: «Los mediocampistas generan las ocasiones que se esperan para lo que juegan ({valor} veces su parte de los minutos).» Bajo: «Los mediocampistas generan pocas ocasiones: {valor} veces su parte de los minutos en pases clave.»
- Centros de los mediocampistas. Alto: «Los mediocampistas tiran muchos centros: {valor} veces su parte de los minutos.» Bajo: «Los mediocampistas casi no tiran centros: {valor} veces su parte de los minutos.»
- Recuperaciones de los mediocampistas. Alto: «Los mediocampistas recuperan mucho: {valor} veces su parte de los minutos.» Bajo: «Los mediocampistas recuperan poco para lo que juegan: {valor} veces su parte de los minutos.»
- Pases de los mediocampistas. Alto: «Los mediocampistas casi no erran pases: aciertan el {valor}.» Medio: «Los mediocampistas aciertan el {valor} de sus pases.» Bajo: «Los mediocampistas erran muchos pases: aciertan el {valor}.»
- Goles de los mediocampistas. Alto: «Los mediocampistas llegan al gol: {valor} veces su parte de los minutos.» Medio: «Los mediocampistas aportan algunos goles ({valor} veces su parte de los minutos).» Bajo: «Los mediocampistas casi no convierten: {valor} veces su parte de los minutos.»
- Pérdidas de los mediocampistas. Alto: «Los mediocampistas pierden mucho la pelota: {valor} veces su parte de los minutos.» Bajo: «Los mediocampistas cuidan la pelota: {valor} veces su parte de los minutos en pérdidas.»
- Duelos de los mediocampistas. Alto: «Los mediocampistas ganan la pelea en el medio: el {valor} de los duelos.» Medio: «Los mediocampistas ganan el {valor} de sus duelos.» Bajo: «Los mediocampistas pierden la pelea en el medio: ganan el {valor} de los duelos.»

**Delanteros** (8)

- Goles de cabeza de los delanteros. Alto: «Los delanteros meten muchos goles de cabeza: el {valor} de sus goles.» Bajo: «Los delanteros casi no convierten de cabeza: el {valor} de sus goles.»
- Definición de los delanteros. Alto: «Los delanteros definen por encima de lo esperado: convierten el {valor} de su xG sin penales.» Medio: «Los delanteros convierten lo esperado por sus ocasiones ({valor} de su xG sin penales).» Bajo: «A los delanteros les cuesta definir: convierten el {valor} de su xG sin penales.»
- Goles de los delanteros. Alto: «Los delanteros cargan con los goles: {valor} veces su parte de los minutos.» Medio: «Los delanteros hacen los goles que se esperan para lo que juegan ({valor} veces su parte de los minutos).» Bajo: «Los delanteros aportan pocos goles para lo que juegan: {valor} veces su parte de los minutos.»
- Precisión de los delanteros. Alto: «Los delanteros patean al arco: el {valor} de sus remates van adentro.» Medio: «El {valor} de los remates de los delanteros van al arco.» Bajo: «Los delanteros rematan mucho desviado: solo el {valor} va al arco.»
- Ocasiones falladas de los delanteros. Alto: «Los delanteros fallan muchas ocasiones claras: {valor} veces su parte de los minutos.» Medio: «Los delanteros fallan ocasiones claras en proporción a lo que juegan ({valor}).» Bajo: «Los delanteros fallan pocas ocasiones claras: {valor} veces su parte de los minutos.»
- Regates de los delanteros. Alto: «Los delanteros ganan el mano a mano: completan el {valor} de sus regates.» Medio: «Los delanteros completan el {valor} de sus regates.» Bajo: «A los delanteros les cuesta el mano a mano: completan el {valor}.»
- Offsides de los delanteros. Alto: «Los delanteros caen mucho en offside: {valor} veces su parte de los minutos.» Bajo: «Los delanteros casi no caen en offside: {valor} veces su parte de los minutos.»
- Asistencias de los delanteros. Alto: «Los delanteros también asisten: {valor} veces su parte de los minutos.» Medio: «Los delanteros asisten lo esperable para lo que juegan ({valor}).» Bajo: «Los delanteros asisten poco: {valor} veces su parte de los minutos.»

**Jugadores** (32)

- Centros. Alto: «{jugador} tira muchos centros: {valor} cada 90 minutos (el plantel promedia {referencia}).»
- Precisión de pase. Alto: «{jugador} casi no erra pases: acierta el {valor} (el plantel, el {referencia}).» Bajo: «{jugador} erra demasiados pases: acierta el {valor} (el plantel, el {referencia}).»
- Pases clave. Alto: «{jugador} genera muchas ocasiones: {valor} pases clave cada 90 (el plantel promedia {referencia}).»
- Regates. Alto: «{jugador} gana muchos mano a mano: completa el {valor} de sus regates.» Bajo: «A {jugador} le cuesta el mano a mano: completa el {valor} de sus regates.»
- Regates intentados. Alto: «{jugador} encara mucho: intenta {valor} regates cada 90.»
- Remates. Alto: «{jugador} remata mucho: {valor} remates cada 90 (el plantel promedia {referencia}).»
- Goles. Alto: «{jugador} es de los más goleadores del plantel: {valor} goles cada 90.»
- Precisión de remate. Alto: «{jugador} patea con precisión: el {valor} de sus remates van al arco.» Bajo: «{jugador} remata mucho desviado: solo el {valor} de sus remates van al arco.»
- Conversión. Alto: «{jugador} es letal: convierte el {valor} de sus remates.» Bajo: «A {jugador} le cuesta convertir: el {valor} de sus remates terminan en gol.»
- Goles frente al xG. Alto: «{jugador} convierte más de lo esperado: hace el {valor} de su xG.» Bajo: «{jugador} convierte menos de lo esperado: hace el {valor} de su xG.»
- Faltas cometidas. Alto: «{jugador} hace muchas faltas: {valor} cada 90 (el plantel promedia {referencia}).»
- Faltas recibidas. Alto: «A {jugador} le hacen muchas faltas: {valor} cada 90.»
- Amarillas. Alto: «{jugador} se carga de amarillas: {valor} cada 90.»
- Pérdidas. Alto: «{jugador} pierde mucho la pelota: {valor} pérdidas cada 90.» Bajo: «{jugador} cuida mucho la pelota: {valor} pérdidas cada 90.»
- Recuperaciones. Alto: «{jugador} recupera muchas pelotas: {valor} cada 90.»
- Entradas ganadas. Alto: «{jugador} gana casi todas las entradas: el {valor}.» Bajo: «A {jugador} le cuestan las entradas: gana el {valor}.»
- Intercepciones. Alto: «{jugador} lee muy bien los pases: {valor} intercepciones cada 90.»
- Duelos aéreos. Alto: «{jugador} gana casi todo por arriba: el {valor} de los duelos aéreos.» Bajo: «{jugador} pierde mucho por arriba: gana solo el {valor} de los duelos aéreos.»
- Duelos. Alto: «{jugador} gana la mayoría de los duelos: el {valor}.» Bajo: «A {jugador} le cuestan los duelos: gana el {valor}.»
- Calificación. Alto: «{jugador} es de los mejor calificados del plantel: {valor} de promedio.» Bajo: «{jugador} es de los peor calificados del plantel: {valor} de promedio.»
- Rendimiento frente al plantel. Alto: «{jugador} rinde por encima del plantel: {valor} de calificación promedio (el plantel, {referencia}; partidos con nota: {n}).» Medio: «{jugador} rinde en la línea del plantel: {valor} de calificación promedio (el plantel, {referencia}; partidos con nota: {n}).» Bajo: «{jugador} rinde por debajo del plantel: {valor} de calificación promedio (el plantel, {referencia}; partidos con nota: {n}).»
- Minutos por partido. Alto: «{jugador} es fijo: juega {valor} minutos por partido (el plantel promedia {referencia}; partidos jugados: {n}).» Medio: «{jugador} alterna: juega {valor} minutos por partido (el plantel promedia {referencia}; partidos jugados: {n}).» Bajo: «{jugador} entra poco: juega {valor} minutos por partido (el plantel promedia {referencia}; partidos jugados: {n}).»
- Asistencias. Alto: «{jugador} asiste mucho: {valor} asistencias cada 90.»
- Despejes. Alto: «{jugador} despeja mucho: {valor} despejes cada 90, el que más entre los defensores.»
- Remates bloqueados. Alto: «{jugador} se tira a bloquear: {valor} bloqueos cada 90.»
- Pelotas que le quitan. Alto: «A {jugador} le quitan mucho la pelota: {valor} veces cada 90.»
- Ocasiones claras falladas. Alto: «{jugador} falla ocasiones claras: {valor} cada 90.»
- Asistencias esperadas (xA). Alto: «{jugador} deja a sus compañeros en posición de gol: {valor} de xA cada 90.»
- Participación. Alto: «{jugador} participa mucho del juego: {valor} toques cada 90.» Bajo: «{jugador} toca poco la pelota: {valor} toques cada 90.»
- Pases largos. Alto: «{jugador} pasa muy bien largo: acierta el {valor} de los pelotazos.» Bajo: «{jugador} erra muchos pases largos: acierta el {valor}.»
- Conducciones progresivas. Alto: «{jugador} lleva la pelota hacia adelante: {valor} conducciones progresivas cada 90.»
- Atajadas del arquero. Alto: «{jugador} es el arquero que más ataja: el {valor} de los remates al arco.» Bajo: «{jugador} es el arquero que menos ataja: el {valor} de los remates al arco.»

**Copas y liga** (6)

- Tarjetas en las copas. Alto: «En las copas se carga de tarjetas: {valor} veces las amarillas por partido de la liga ({referencia} por partido en la liga).» Bajo: «En las copas es más prolijo: {valor} veces las amarillas por partido de la liga.»
- Faltas en las copas. Alto: «En las copas pega más: {valor} veces las faltas por partido de la liga.» Bajo: «En las copas comete menos faltas: {valor} veces las de la liga.»
- Goles en las copas. Alto: «En las copas convierte más: {valor} veces los goles por partido de la liga ({referencia} en la liga).» Medio: «Convierte parecido en las copas y en la liga ({valor} veces).» Bajo: «En las copas le cuesta más convertir: {valor} veces los goles por partido de la liga.»
- Goles recibidos en las copas. Alto: «En las copas recibe más: {valor} veces los goles en contra por partido de la liga.» Medio: «Recibe parecido en las copas y en la liga ({valor} veces).» Bajo: «En las copas se cierra mejor: {valor} veces los goles en contra por partido de la liga.»
- Posesión en las copas. Alto: «En las copas tiene más la pelota que en la liga ({valor} veces su posesión de la liga).» Bajo: «En las copas cede la pelota: {valor} veces su posesión de la liga.»
- Remates en las copas. Alto: «En las copas llega más: {valor} veces los remates por partido de la liga.» Bajo: «En las copas llega menos: {valor} veces los remates por partido de la liga.»
