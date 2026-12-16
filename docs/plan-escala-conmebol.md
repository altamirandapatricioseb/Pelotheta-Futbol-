# Plan: escalar Pelotheta Θ a toda la Conmebol (costo USD 0)

Fecha de medición y verificación: **23-nov-2026**. Estado: **propuesta, sin implementar**. Nada de esto crea cuentas ni publica datos hasta que el dueño apruebe cada etapa.

## 0. Requisito del dueño (26-nov-2026) y plan reestructurado

**Requisito innegociable**: análisis profundo de **todos los equipos de todas las ligas y países que lista el sistema** (`web/config/teams.ts`): Argentina (Primera, Primera Nacional, Primera B, Federal A), Brasil (Série A y B) y la primera de Uruguay, Chile, Colombia, Paraguay, Ecuador, Perú, Bolivia y Venezuela: 14 competiciones, ~380 equipos. Costo USD 0 sin tarjeta; nada en disco local.

**Consecuencia de arquitectura (medida, no estimada)**: el detalle por partido ocupa ~900 KB en Postgres y ~10 KB en Parquet zstd (las 76 estadísticas por jugador de los 502 partidos de la Liga Profesional ocupan 583 KB). Las 14 competiciones son ~5 500 partidos por temporada: ~5 GB en Postgres (no entra en ningún plan gratis) contra **~55 MB en Parquet**; 20 temporadas, ~1,1 GB. Por eso el análisis profundo de todos los equipos sale de **Parquet**, no de Supabase:

| Capa | Servicio (gratis, sin tarjeta) | Rol |
|---|---|---|
| Cálculo | GitHub Actions | baja las fuentes y calcula por liga (Python; DuckDB donde el SQL de las vistas se reusa) |
| Datos | Hugging Face Datasets | todo el detalle y los resultados calculados: público (derivados y fuentes abiertas) y privado (crudo restringido, 100 GB) |
| Web | Vercel Hobby | lee Parquet en el servidor con caché de 1 h (`web/lib/data/parquet.ts`) |
| Cola | Supabase Free | estado del pipeline y Boca en vivo hasta migrarlo; deja de ser almacenamiento |

Descartados: Cloudflare R2 (pide tarjeta), Neon (1 GB por proyecto: una temporada de la Conmebol en Postgres no entra), Postgres para el detalle (100 veces más pesado).

**Cobertura de fuentes por competición (verificada el 26-nov)**:

| Competición | Partidos y eventos | Estadísticas por jugador | Nivel alcanzable hoy |
|---|---|---|---|
| Argentina Primera | Promiedos | Bzzoiro | profundo |
| Argentina Primera Nacional | Promiedos | ScoutingStats (liga 645) | profundo |
| Argentina Primera B | Promiedos | — (falta fuente) | medio: alineaciones, minutos, goles, tarjetas, cambios |
| Argentina Federal A | Promiedos | — (falta fuente) | medio |
| Brasil Série A | Promiedos | Bzzoiro, ScoutingStats | profundo |
| Brasil Série B | Bzzoiro (privado); tabla oficial de Wikipedia en inglés (público, 5j-12); la CBF tiene todo pero sus términos no lo permiten (6d) | Bzzoiro, ScoutingStats | profundo |
| Uruguay | Promiedos | ScoutingStats (770) | profundo |
| Chile | Promiedos | Bzzoiro, ScoutingStats (663) | profundo |
| Colombia | Promiedos | Bzzoiro, ScoutingStats | profundo |
| Paraguay | Promiedos | — (falta fuente) | medio |
| Ecuador | Bzzoiro (privado); Wikipedia (público: resultados por fecha y tabla calculada, 5j-9) | Bzzoiro, ScoutingStats | profundo |
| Perú | Bzzoiro (privado); tablas oficiales de Wikipedia en inglés: Apertura, Clausura y acumulada (público, 5j-12) | Bzzoiro, ScoutingStats (764) | profundo |
| Bolivia | Wikipedia en español (tablas por fecha del artículo de la temporada; CC BY-SA, `?action=raw` permitido por robots) | — (la API de la FBF publica 5 partidos de primera y sin goles; ninguna otra fuente permitida) | medio-bajo: resultados con fecha y estadio, tabla calculada, situaciones sin minutos (5j-7) |
| Venezuela | ScoutingStats (privado); tablas oficiales de Wikipedia en inglés (público, 5j-12); resultados con fecha de comunidadfutve.com, API SportsPress (público, 6c) | ScoutingStats (800) | profundo |

Revisado y descartado: Hugging Face no tiene datasets abiertos de estas ligas (los que hay copian Sofascore, sin licencia); Sofascore, FotMob, OneFootball, ESPN, Transfermarkt, Soccerway y FBref prohíben el uso por términos; API-Football gratis solo da 2022 a 2024. Revisadas el 26-nov a pedido del dueño: Football Open Data es un actor de Apify (cuenta y créditos); AnySport solo tiene prueba gratis; «BSD Sports API» es Bzzoiro, que ya se usa; API Dados Futebol está en RapidAPI con planes pagos; FootyStats y Transfermarkt prohíben la extracción; la APF publica tablas y goleadores sin API ni datos por jugador. OpenFUTVE (Apache-2.0) todavía no publica datos, pero su auditoría de fuentes encontró la API SportsPress de `ligafutve.org` (sin clave, robots permite, partidos 2021–2025 con alineaciones; sin 2026): queda para la etapa 9.

Fuentes nuevas sugeridas el 26-nov, para revisar antes de usar (ninguna integrada todavía):

| Fuente | Qué tiene | Estado |
|---|---|---|
| `rhinoah/futbol-argentino-data` (GitHub) | 50 000 partidos argentinos desde 1985, Federal A 2014–2026 (6366) | Datos CC BY-SA 4.0 los que vienen de Wikipedia; los de RSSSF con condiciones propias. Para la etapa 9 (historial) |
| `BrazilianFootball/Data` (GitHub, MIT) | ~11 000 partidos de Série A a D 2013–2025, de las súmulas de la CBF | Historial de Brasil B (etapa 9); no trae 2026 |
| API-Football (api-sports.io) | 100 consultas por día gratis | Pide cuenta (la creás vos). La prueba de la etapa 1 vio que el plan gratis solo da 2022 a 2024 |
| OpenFootAPI | 5000 consultas por mes gratis, dice cubrir PER1 y BRA2 | Pide cuenta; falta leer términos y cobertura real |
| TheSportsDB | Clave pública «123» | Revisado en la etapa 1: la clave gratis no sirve para estas ligas (lo confirma la auditoría de OpenFUTVE) |
| Campo Analítico, open-matchday | CSV con estadísticas | Sin licencia de reutilización: descartados |
| `sofascore_scraper` y similares | Copia de Sofascore | Descartado: los términos de Sofascore prohíben la extracción |

**Subetapas nuevas de la etapa 5** (cada una con su commit; lo que pide una cuenta o un clic del dueño queda como pendiente y no frena lo demás):

- **5j-1**: el exportador particiona por liga según la fila (`pais=`, `liga=`), no por una liga fija.
- **5j-2**: Bzzoiro para sus 13 competiciones de la Conmebol, con tope de consultas por corrida y continuación desde la caché (cuota de 7 500 por día).
- **5j-3**: ScoutingStats por liga (Primera Nacional, Uruguay, Venezuela y las que coinciden): crudo privado, perfiles públicos.
- **5j-4**: Promiedos por liga (resultados con minutos, tablas, próximos partidos) para todas las que publica.
- **5j-5**: la web: índice de clubes por país y liga, y la ficha de cualquier club con todo lo que su liga tenga.
- **5j-6**: buscar fuentes para Primera B, Federal A, Paraguay y Bolivia. Hecho el 26-nov: Bolivia no está en Promiedos, Bzzoiro ni ScoutingStats, y la API de la FBF resultó casi vacía (5 partidos de primera, sin goles); para Paraguay, Primera B y Federal A no apareció ninguna fuente gratis y permitida con estadísticas por jugador (Hugging Face, ScoutingStats, Bzzoiro y las federaciones revisadas). Quedan en nivel medio con Promiedos.
- **5j-7**: Bolivia desde Wikipedia en español: resultados fecha por fecha (208 partidos de 2026 al 26-nov), tabla calculada (coincide con la oficial) y situaciones sin lo que depende del minuto. El mismo lector sirve para temporadas pasadas de cualquier liga con artículo (etapa 9). La ficha oculta «marcó primero», el descanso y los tramos de 15 minutos cuando la fuente no da minutos.
- **5j-8**: el club de cada fila de jugador (Bzzoiro, ScoutingStats) toma el nombre de la tabla de su misma liga, emparejando por palabras en común sin las genéricas («Red Bull Bragantino» → «Bragantino», «Wanderers» → «Montevideo Wanderers»). Probado con Brasil, Chile, Colombia y Uruguay reales: todos emparejados bien. Ecuador, Perú, Brasil B y Venezuela no tienen tabla de Promiedos y quedan con el nombre de su fuente.
- **5j-9**: Ecuador también desde Wikipedia (294 partidos de 2026, tabla acumulada de todas las fases): sus resultados de Bzzoiro son privados, así que la ficha no tenía tabla ni situaciones. El lector acepta marcadores dentro de enlaces externos e ignora imágenes. Revisados sin éxito: Perú (el artículo de 2026 no trae las fechas, están en anexos), Venezuela y Brasil B (sin artículo de temporada con resultados).
- **5j-10**: ficha de jugador de cualquier club (`/club/<club>/jugador/<id>`): las 15 estadísticas clave cada 90 minutos con su percentil contra los de su posición en la liga, y comparación con cualquier otro de su posición en la misma liga (formulario sin JavaScript). El perfil público suma `player_id` y `per90_<estadística>` (promedios propios; el crudo sigue privado). Arreglo de paso: los esquemas con columnas libres rechazaban `country_code` y `competition_uid`, y las situaciones de las ligas de Promiedos no habrían cargado.
- **5j-11**: ficha de partido de liga de cualquier club (`/club/<club>/partido/<id>`): goles en orden de minuto con el marcador parcial, planilla (amarillas, rojas, faltas, lesionados y suspendidos), árbitro, posición de los dos en la tabla y los otros cruces entre ellos. La lista de partidos de la ficha del club enlaza a cada uno. Para la Liga Profesional (que sale de Supabase) hace falta la migración `20261126120000_league_result_ext_id.sql`, que suma `ext_id` a `api.league_result`: **pendiente de aplicar, con tu aprobación**.
- **5j-12**: tablas oficiales de Perú, Venezuela y Brasil B desde la Wikipedia en inglés (módulo «Sports table», con descuentos de puntos): 54, 58 y 20 filas de 2026. Sus resultados por partido siguen siendo de fuentes privadas, así que no hay situaciones ni ficha de partido públicas para esas ligas. Las tablas también dan el nombre con que se unifica el plantel de cada club. El emparejador de nombres compara palabras completas cuando un nombre es solo genérico («Sport» → «Sport Recife»).
- **5k (decisión del 26-nov)**: el detalle partido a partido de Boca, para todos los clubes. Las interfaces ya muestran para Boca datos por partido de Bzzoiro, Statshub y ScoutingStats: no hay razón de licencia para negárselo al resto. Subetapas: 5k-1 estadísticas de equipo de Promiedos para todos los clubes; 5k-2 Statshub para toda la liga; 5k-3 detalle por jugador de Bzzoiro y ScoutingStats en las interfaces; 5k-4 StrikerAPI para toda la liga (código listo, espera cuota).
- **5k-1**: `league_team_match` con las estadísticas de equipo de Promiedos (Opta) de cada club y partido, con las mismas claves que la vista de Boca; la Liga Profesional entra al colector de Promiedos solo para esta tabla. La interfaz Equipo de cualquier club usa la misma tabla que Boca (`TeamTableView`). Con datos reales de Uruguay: 48 de 54 filas con estadísticas.
- **5k-2 (bloqueada)**: Statshub responde con el desafío anti-bots de Cloudflare a cualquier consulta, incluida la de Boca: su último dato en la base es del 28-oct. Saltar esa protección no se hace. Queda en espera de un acceso permitido (pedirlo a Statshub o una API oficial); mientras tanto Boca conserva lo cargado hasta esa fecha. **Resuelta el 28-nov sin Statshub**: Bzzoiro trae los mismos campos (nomenclatura de SofaScore, el origen de Statshub) y ahora carga las 15 claves que solo daba Statshub (centros, duelos, pases, pelotas largas, intercepciones, pases clave, ocasiones creadas, remates bloqueados, palos). No se pudieron comparar los valores en los partidos de octubre: las dos fuentes no quedaron cargadas sobre los mismos jugadores.
- **5k-3**: la web lee del lado del servidor el crudo por jugador y partido del dataset privado (`league_player_match`, Bzzoiro y ScoutingStats) con un token de solo lectura (`HF_TOKEN` en Vercel, cargado por el dueño el 26-nov). Jugadores de cualquier club muestra el plantel con los totales de la temporada (nota pesada por minutos, goles, asistencias, xG, xA, remates, pases, entradas, intercepciones, recuperaciones, atajadas) y la ficha de cada jugador, su partido a partido. El archivo sigue sin publicarse para descargar. Sin token, las páginas siguen como antes.
- **5k-4 (26-nov)**: la exportación del 26-nov se cortó a las 4 h sin subir nada (los topes eran por cantidad de páginas y la corrida fue más lenta de lo calculado): ahora cada fuente baja páginas nuevas solo hasta su minuto límite (`PHASE_END_MINUTES`: Bzzoiro 70, ScoutingStats 110, Promiedos 170) y la subida queda con margen. Gráficos de cualquier club usa los mismos gráficos de Boca con sus partidos de liga (`league_team_match`); los que dependen de datos que solo tiene Boca dicen que no hay datos. El selector vuelve a mostrar todas las categorías (el ascenso, sin datos todavía) y suma las del archivo.
- **Selector de temporada**: hecho con el historial (7b, 8-dic).
- **5k-5**: copas por club. Libertadores y Sudamericana entran al colector de Promiedos (resultados, tablas de grupos, próximos partidos y estadísticas por partido; sin situaciones ni líderes para no mezclarlos con los de la liga) y se guardan en `pais=CSA`. La ficha y las interfaces de cualquier club suman sus partidos de copa, con el nombre de la copa en la etapa, sin meter a los rivales extranjeros en el índice del país. Copa Argentina y Copa do Brasil (sin tabla de grupos) entran el 28-nov: el colector toma los clubes de las ligas del país que las alimentan, recorre sus partidos con al menos uno de ellos y se queda con los de la copa; probado con Copa do Brasil real (octavos, cuartos y semifinales).
- **5k-6**: backtest del predictor para todos los clubes. El modelo ya pronosticaba cada partido de la liga solo con los anteriores (sin mirar el futuro); ahora la exportación lo corre por liga (las que tienen 60 partidos o más) y publica `league_prediction`. El Predictor de cualquier club muestra cuántas veces acertó el resultado más probable, el Brier medio y el pronóstico de cada partido. No hace falta guardar previas en vivo: el backtest hacia adelante usa la misma información que había antes de cada partido.
- **6a (28-nov)**: estadísticas por jugador de Promiedos para todos los clubes de sus ligas (`league_player_line`, pública): titular, minutos, goles, asistencias y tarjetas por partido, desde las alineaciones y los eventos. Cubre lo que faltaba en Paraguay, Primera B y Federal A (y suma lo mismo en el resto). Probado con partidos reales de Paraguay: los goles cierran con el marcador y hay 11 titulares por lado. Jugadores de un club sin Bzzoiro ni ScoutingStats muestra el plantel con esos totales.
- **6b (28-nov)**: Perú con resultados públicos desde la Wikipedia en español: un artículo por torneo (Apertura y Clausura, 306 partidos de 2026), con fecha y etapa («Apertura · Fecha 3»); la tabla sigue siendo la oficial de la Wikipedia en inglés. Las grafías de un mismo club se unen si una es el comienzo de la otra y nunca se enfrentaron. Brasil B y Venezuela no tienen resultados con fecha en ninguna Wikipedia (solo la matriz de cruces): siguen con la tabla oficial.
- **6c (28-nov)**: Venezuela con resultados públicos desde `comunidadfutve.com` (WordPress con SportsPress; robots permite la API, sin términos publicados; se toman solo resultados y se cita): 231 partidos de 2026 (fases regulares, cuadrangulares y final). La web oficial `ligafutve.org` dejó de cargar partidos en 2025 (tiene 2021–2025 para el historial). Los nombres se unifican con los de la tabla oficial; si en una liga sobra un solo nombre de cada lado, se emparejan («UCV FC» → «Universidad Central»).
- **6d (28-nov, descartada)**: Brasil B desde la CBF. Técnicamente se puede: la página de cada fase es `cbf.com.br/futebol-brasileiro/tabelas/campeonato-brasileiro/serie-b/2026/<fase_id>` y los partidos de cada rodada salen del proxy propio del sitio, `cbf.com.br/api/cbf/jogos/campeonato/1260612/rodada/<n>/fase/<fase_id>` (JSON sin clave, robots no lo prohíbe: el sitio no publica robots.txt), con fecha (`data`), marcador (`mandante.gols`, `visitante.gols`), estadio, árbitros y goles; 38 rodadas de la 1ª fase (`fase_id` 2009) más el playoff de acceso (2010). Pero los términos de uso (`cbf.com.br/termos-de-uso`, secciones 3 y 6) prohíben «copiar, reproduzir e alterar, total ou parcialmente, qualquer dado» del sitio y cualquier reproducción, publicación o distribución «comercial ou não comercial, não especificamente autorizada»: por la regla de respetar términos, no se usa (tampoco el token del CMS que viene en sus JS). Para usarla haría falta un permiso escrito de la CBF. Brasil B sigue con la tabla oficial y sin resultados públicos con fecha.
- **5k-7 (28-nov)**: Excel de cualquier club a pedido (`/club/<club>/excel`, enlace «descargar Excel» en sus interfaces): partidos, estadísticas por partido, jugadores, posiciones, situaciones, valor y pronósticos, con lo mismo que muestra la web. Boca sigue con sus libros del pipeline (gráficos nativos, Comparador, Dispersión).
- **5k-8 (28-nov)**: Rendimiento, Mejoría y Potencial para los jugadores de todos los clubes con estadísticas de Bzzoiro o ScoutingStats: la exportación corre el mismo cálculo de Boca (sección 6.1) club por club, contra los de su posición en el resto de la liga, y publica solo los índices (`league_player_projection`). La ficha de cada jugador los muestra.
- **Fuentes revisadas el 28-nov (pedido del dueño: gratis, con cuenta y sin tarjeta)**: API-Football (100 consultas por día sin tarjeta, pero el plan gratis no trae la temporada en curso: sirve para el historial de la etapa 7, con sus términos a revisar); OpenFootAPI (5000 por mes sin tarjeta, guarda sin límite y pide atribución) cubre Brasil B y Venezuela en 2026, pero esas dos competiciones salen de FotMob con licencia «Unlicensed-Beta»: es FotMob por otra puerta y no se usa; GOAL API (1000 por día) permite mostrar los datos pero deja a cargo del usuario conseguir los permisos de publicación: no se usa sin una licencia clara. Brasil B y Venezuela siguen con la tabla oficial y sin resultados públicos con fecha.
- **8a (28-nov)**: la temporada deja de estar fija en 2026. `pipeline/season.py` y `web/lib/season.ts` la calculan por fecha y cambia el 1 de febrero (las ligas de la Conmebol van por año calendario y arrancan entre fines de enero y marzo; la corrida del 1 de enero todavía cierra la anterior). `SEASON_YEAR` en el entorno la fija a mano para reprocesar un año. Lo que ya está guardado de 2026 no se toca: queda en su partición `temporada=2026`. 
- **8b (28-nov)**: alertas de cuota. `scripts/quota.py` mide la base de Supabase (límite 500 MB; 40 MB al 28-nov) y el dataset privado de Hugging Face (100 GB); el workflow `quota.yml` corre cada lunes y abre o comenta un issue con la etiqueta `cuota` si alguno pasa el 80 %.
- **8c (28-nov, código hecho; falta el dueño)**: respaldo anual. El workflow `archive.yml` corre el 2 de febrero (un día después del cambio de temporada) y `scripts/archive.py` baja de Hugging Face la temporada que cerró del dataset público (sus particiones `temporada=<año>`, `referencia/`, la tarjeta y el manifiesto), la empaqueta en un .tar y la sube a un ítem de Internet Archive (`pelotheta-futbol-<año>`, colección `opensource_media`, tipo `data`) y a un release de GitHub (`respaldo-<año>`). El privado (crudo de Bzzoiro y ScoutingStats) **no va a Internet Archive** (sus ítems son públicos y el usuario no los puede borrar): va cifrado con age (la misma clave del backup mensual) y solo al release. Sin las claves de Internet Archive no sube nada; a mano, con «subir» apagado, arma los archivos y prueba las claves sin crear nada. Probado el 28-nov sin subir: temporada 2026, 18 archivos, 230 KB. **Depende del dueño**: crear la cuenta de archive.org (gratis, sin tarjeta), sacar las claves en `archive.org/account/s3.php`, cargarlas como `IA_ACCESS_KEY` e `IA_SECRET_KEY` en GitHub y correr la prueba. Con eso queda cerrada la etapa 8.
- **7a (8-dic)**: historial de temporadas pasadas. `pipeline/backfill.py` y el workflow manual «Historial» (`backfill.yml`) bajan liga por liga y temporada por temporada, de la más nueva (la anterior a la en curso) hacia 2014, y escriben cada una en su partición `temporada=<año>`: resultados, tabla, situaciones, ficha de partido y goleadores. Es reanudable: el checkpoint es el manifiesto publicado en Hugging Face (una liga y temporada está hecha si tiene `league_result`, o `league_standing` si ninguna fuente da sus resultados) y la corrida baja hasta `--minutos` (200 por defecto) y después sube, dentro de las 4 h del job. Comparte el candado de «Exportar Parquet» (las dos reescriben el manifiesto). Fuentes, en orden: Wikipedia (los lectores que ya existían, para todas sus ligas), Comunidad FUTVE (Venezuela 2025), la API SportsPress de `ligafutve.org` (Venezuela 2021–2024; sin clave, robots permite, se cita), `futbol-argentino-data` (las cuatro categorías de Argentina desde 2014; solo las filas que vienen de Wikipedia, CC BY-SA) y OpenFootball (CC0: Brasil A 2018–2025, Brasil B 2018–2024, Colombia 2023–2024; solo si el archivo está completo). La tabla oficial de la Wikipedia en inglés reemplaza a la calculada cuando existe. Los nombres viejos toman la grafía de hoy solo si hay un único club actual que coincide («Santos FC» → «Santos»). Prueba local del 8-dic sin subir: 365 archivos, 3,7 MB (unos 40 KB por liga y temporada), casi todas las ligas de 2017 a 2025. Salen solo con tabla, sin resultados: Perú 2020–2021, Bolivia 2020 y Venezuela 2018–2020. Descartados: `BrazilianFootball/Data` (son las súmulas de la CBF, como en 6d) y las filas de RSSSF de `futbol-argentino-data` (condiciones propias; sin permiso). **Depende del dueño**: lanzar «Historial» (publica en el dataset público solo fuentes abiertas); cada corrida sigue donde cortó la anterior.
- **7b (8-dic)**: selector de temporada en el encabezado, el mismo para todos los clubes (cookie `temporada`). Lista las temporadas en que el club tiene resultados en su liga actual, más la en curso. Todo lo que lee Parquet filtra por la temporada elegida en un solo lugar (`readScoped`). En una temporada pasada Boca lee el archivo como los demás (Supabase solo tiene la en curso). Las fichas de jugador y partido llevan `?temporada=` para que un enlace compartido muestre lo mismo. La temporada en curso incluye las rutas sin temporada y el fixture del año siguiente.
- **7c (8-dic)**: el dueño lanzó «Historial» (532 archivos, 6,7 MB en el dataset público). «Respaldo anual» había fallado porque corrió antes y no había archivos de 2025; ahora arma `pelotheta-futbol-2025.tar` (790 KB); el dueño lo volvió a lanzar y salió bien, igual que el segundo «Historial» (1998 en adelante). Bzzoiro retiró su API v1 el 4-dic: el código ya usa `/api/v2/` con `league_id`, `limit` y `offset`, así que no cambia nada (las 3 consultas a `/api/leagues/` del aviso no salen del repo).
- **9 (8-dic)**: más historial con fuentes abiertas: Argentina desde 1985 (`futbol-argentino-data`, solo temporadas con a lo sumo un 2 % de filas que no salen de Wikipedia: Primera 1998–2013, Primera Nacional y Primera B 2011–2013, Argentino A 2013 como antecesor del Federal A), Colombia 2014–2022 y 2025, Bolivia 2016–2019, 2022 y 2024, Brasil A 2014–2016 y Perú 2014–2016 (artículos de Wikipedia en español con otro nombre, `HISTORY_TITLES`; un artículo leído a medias no se usa), y Libertadores y Sudamericana 2014–2025 (OpenFootball, CC0; solo resultados y fichas, sin tabla única ni situaciones). La web cita en cada gráfico la fuente real de los resultados de la temporada elegida (Wikipedia pide atribución). Prueba en seco: 68 temporadas nuevas, 236 archivos, 3,3 MB. **Depende del dueño**: volver a lanzar «Historial» para publicarlas.
- **9b (8-dic)**: pedido del dueño después de publicar. (1) El selector de equipo suma un cuarto paso, la temporada, y entra por `/elegir/entrar`, que fija club y temporada en el servidor con una carga entera de la página: antes el header (layout) quedaba con el club anterior (elegía Aldosivi y seguía diciendo Boca). (2) En una temporada cerrada el header no muestra Valor, Alternativas, Predictor, Ojeador ni Actualizar, y esas páginas mandan a Gráficos. (3) Los modelos leen siempre la temporada en curso; de febrero a junio suman la anterior, solo de los jugadores que siguen en la liga y con su club de hoy. (4) Jugadores de temporadas pasadas: Bzzoiro (la misma clave gratis) tiene estadísticas por jugador y partido desde 2018; «Historial» corre todos los días, gasta hasta 3500 consultas (la exportación usa hasta 3000 de 7500) y arma cada liga y temporada entera o nada (prueba en seco: Sudamericana 2024, 316 consultas en 10 minutos, 250 perfiles); el crudo va al privado y los perfiles al público, como en la exportación diaria. Son unas 90 ligas y temporadas: tarda unas cuatro semanas en completarse sola. Antes de 2018 no hay fuente por jugador. (5) `push` sube primero el privado: el manifest público es el checkpoint y una temporada no puede figurar ahí sin su crudo.
- **9c (8-dic)**: goleadores antes de 2018 desde Wikipedia en español (`sources/wikipedia_matches.py`). Las cajas `{{Partido}}` de los artículos y de sus anexos «… - Resultados» traen cada gol con el jugador enlazado (nombre completo) y el minuto; un gol en contra se le cuenta al jugador del otro equipo. «Historial» cruza cada caja con los resultados ya publicados (fecha ±1 día, marcador y un club) y publica `league_scorer` (una fila por goleador y partido, sin minutos jugados) solo si las cajas completas cubren el 90 % de los partidos. Medido: Primera argentina 2010–2015 y 2017, Libertadores 2014–2016 y Sudamericana 2014–2015 (prueba en seco de 2015: 877 filas, Ruben 20 goles). Quedan afuera Argentina 2016 y las copas 2017 (84–85 %), antes de 2010 (no hay anexos) y las otras ligas (Wikipedia no tiene las cajas). En Jugadores cuentan como partidos los que tuvo gol, y la fuente lo dice.
- **9d (9-dic)**: pedido del dueño («Jugadores vacío en todas menos la actual; Boca 2025 no tiene nada»). Medido: el público no tenía ni jugadores ni estadísticas de partido de ninguna temporada pasada (el Bzzoiro de 9b recién corre hoy por primera vez). (1) «Historial» calcula para cada temporada publicada `league_team_match` propio desde los resultados (`team_match_rows`: puntos, vallas invictas, sin goles y, con minutos, goles por tramo), sin red: Equipo y Gráficos tienen algo en cualquier temporada (prueba en seco: Argentina 2025, 1020 filas, 37 de Boca). (2) Los goles de Wikipedia también van como `league_match_event` (con minuto), y sus minutos dan los goles por tramo. (3) Bzzoiro 2018–2025 suma `/stats/` de cada partido (estadísticas de equipo, remates y momentum, privados, como la exportación diaria): 3 consultas por partido; el tope sube a 4400 (7500 menos las 3000 de la exportación) y una temporada que no entra en el tiempo que queda no empieza. (4) Wikipedia en inglés: artículos de temporada por club («2016 SE Palmeiras season»), listados desde la página HTML de la categoría de cada país (la API está fuera de robots.txt), con `{{football box collapsible}}`. Los goleadores de un club van si sus partidos están cubiertos al 90 % (antes se pedía a toda la liga): prueba en seco Brasil A 2016, 10 artículos, 135 filas de 3 clubes. Tope de 60 minutos por día para Wikipedia.
- **9e (9-dic)**: pendientes revisados. Série B: Wikipedia pt y en traen la matriz de marcadores sin fecha (no alcanza para `league_result`); TheSportsDB (clave gratis `123`) da fecha y marcador por fecha, pero sus términos dicen que el plan gratis es para desarrollo y pruebas, así que se pide permiso. Argentina 1985–1997: los artículos de Wikipedia en español traen solo tablas. Jugadores 2022–2024: los suma Bzzoiro cada día; API-Football queda de respaldo con una cuenta del dueño. Pedidos y pasos en `docs/pedidos-permiso.md`.
- **9f (9-dic)**: «Historial» suma jugadores 2022–2024 de API-Football (clave `API_FOOTBALL_KEY` del dueño, plan gratis) para las ligas sin Bzzoiro: Uruguay, Paraguay, Bolivia y Venezuela. Gasta hasta 95 consultas por día (de 100): una para listar los partidos y una por partido. Las respuestas se guardan en la caché del workflow (`actions/cache`), así que cada temporada se completa en varios días y se publica entera: el crudo al privado y los perfiles al público. Son unas 2800 consultas: alrededor de un mes. Los ids de liga no están verificados con la clave; la primera corrida imprime el nombre que devuelve la API.
- **9g (15-dic)**: todo el historial que hay en Wikipedia en español (pedido del dueño: «sumá todo lo posible»). El lector entiende los formatos viejos (columnas «Visita», «Día», «Equipo local»; celdas de varias columnas; enlaces rotos; torneos que cruzan el año) y `HISTORY_TITLES` dice qué artículos tiene cada año. Nuevas con resultados: Chile, Paraguay y Uruguay 2014–2025, Ecuador 2014–2018, Venezuela 2014–2020, Perú 2017, 2020 y 2021, Bolivia 2014, 2015 y 2020, Colombia 2020, Brasil A 2017 y Brasil B 2017–2025 (y la temporada en curso, que la exportación diaria ya lee). Se rehacen las que estaban publicadas a medias (`HALF_SEASONS`: Bolivia 2018, 2019, 2022 y 2024, Perú 2018, Venezuela 2025). Una temporada sale solo si se leyeron enteros todos sus torneos. Contrastado con las tablas de la Wikipedia en inglés en 44 temporadas: coinciden o difieren en pocos clubes por un gol o un fallo de escritorio; Uruguay 2018 no cuenta los triunfos por la baja de El Tanque Sisley. Las temporadas de agosto a junio van en el año en que empiezan (Uruguay y Bolivia 2014 y 2015). **Depende del dueño**: subir el commit; «Historial» las publica solo en su próxima corrida.
- **9h (15-dic)**: segundas divisiones como ligas nuevas, con Wikipedia en español: Primera B de Chile, Segunda de Uruguay, División Intermedia de Paraguay, Primera B de Colombia, Serie B de Ecuador, Liga 2 de Perú, Segunda de Venezuela y Série C de Brasil. La exportación diaria trae la temporada en curso (resultados, tabla calculada, situaciones, ficha, predictor) y «Historial», 70 temporadas pasadas. Sin estadísticas por jugador. Bolivia no tiene segunda división nacional con resultados en Wikipedia. Quedan afuera los años con el artículo a medias (`HISTORY_TITLES` lista los que sirven).
- **Sin fuente abierta (queda fuera de la 9)**: Brasil B 2014–2016 (Wikipedia trae la matriz de marcadores sin fecha), Argentina antes de 1998 y el ascenso antes de 2011 (filas de RSSSF). Estadísticas por jugador antes de 2018: fuera de los goleadores de 9c, no hay fuente sin permiso. `nivel = parcial` no se marca aparte: la cobertura es un único archivo de referencia que escribe la exportación diaria.

**Estado del 26-nov (commits en `feat/escala-conmebol`)**: 5j-1 a 5j-12, 5k-1 y 5k-3 hechas; 5k-2 bloqueada. Pendientes del dueño: subir la rama, unirla a `main` y lanzar «Exportar Parquet» varias veces (cada corrida completa más partidos por los topes de Bzzoiro, ScoutingStats y Promiedos). Pendientes técnicos: modelos (predictor, valor, Ojeador, Alternativas) por club con los datos de su liga.

## 1. Resumen en cinco líneas

1. **Se puede hacer gratis**, y el número que importa es mucho menor que el estimado: medido con datos reales, el Parquet con zstd pesa **~100 veces menos** que Postgres (no 5–10). Todo el archivo, con 100 años a futuro, entra en **~25 GB**, no en 70–170 GB.
2. **Supabase Free no puede ser la capa caliente** ni para una sola temporada de Conmebol (~8,5 GB/año en el esquema actual contra 500 MB). Queda como cola y estado operativo (< 50 MB).
3. **Hugging Face Datasets es la capa fría y la que sirve a la web**: probado hoy, responde CORS y range requests desde el navegador. GitHub Releases **no** sirve para la web (sin CORS) pero sí como respaldo.
4. **En la web, hyparquet y no DuckDB-WASM para las pantallas comunes**: DuckDB-WASM pesa 4,7 MB comprimido y rompe el presupuesto de 3 s en un celular; queda para el laboratorio y los análisis entre temporadas.
5. **El riesgo mayor es legal, no técnico**: las estadísticas por jugador vienen de fuentes que no licencian la redistribución (Statshub usa datos de SofaScore). Se publican solo derivados; el crudo restringido va a un dataset privado.

## 2. Inventario del repo

### Tablas (`core`, 60 tablas y vistas materializadas)

| Grupo | Tablas |
|---|---|
| Identidad | `team`, `player`, `competition`, `season`, `referee`, `source_id_map`, `squad_member`, `player_profile` |
| Partido | `match`, `lineup`, `event`, `shot`, `team_match_formation`, `team_match_stat`, `player_match_stat`, `match_momentum`, `match_absence`, `match_context`, `match_weather` |
| Liga | `league_result`, `league_standing`, `league_leader`, `club_season_stat`, `club_competition_metric`, `club_rating`, `team_strength` |
| Catálogo y cálculos | `stat_catalog`, `stat_set`, `stat_set_item`, `stat_value`, `stat_match_value`, `stat_test`, `chart_catalog`, `chart_source_map`, `situational_catalog`, `situational_match`, `situational_result`, `situ_base` (mv), `conclusion_rule`, `conclusion_result`, `position_zone_map` |
| Modelos | `model_run`, `match_prediction`, `market_value_coef`, `market_value_prediction`, `player_market_value`, `player_pool`, `player_alternative`, `player_style`, `projection_param`, `player_master_mv`, `player_match_value_mv` |
| Operación | `ingest_log`, `audit_log`, `pipeline_run_metrics`, `data_quality_result`, `system_status` |

La web lee 52 vistas del esquema `api` (14 se llaman `boca_*`).

### Fuentes (`sources/`)

| Fuente | Qué trae hoy | Licencia o términos (de `docs/source_audit.md` + revisión de hoy) |
|---|---|---|
| Promiedos | partidos, alineaciones, formaciones, eventos, tablas, bajas, árbitros | sin términos publicados; robots no bloquea. Hoy lista Liga Profesional, Primera Nacional, Federal A, Primera C, Brasileirão A, Paraguay, Chile y otras |
| ScoutingStats | xG, xGOT, momentum, stats de equipo y jugador | términos no prohíben acceso automatizado; datos de Sportmonks: **redistribución no licenciada** |
| Statshub | por jugador: centros, duelos, toques, xG, xA | datos de SofaScore, cuyos términos prohíben el scraping: **no redistribuible** |
| Bzzoiro | por jugador: regates, recuperaciones, conducciones | API con clave del dueño; redistribución sin verificar |
| StrikerAPI | tiros con coordenadas, eventos | permite guardar y mostrar; prohíbe revender. **500 créditos/mes**: no escala (10 créditos por partido) |
| NoFluffPicks | xG por partido (de FootyStats) | prohíbe republicar partes sustanciales |
| transfermarkt-datasets | valores de mercado | CC0. **Pausado desde el 6-jul-2026** (verificado hoy en su README) |
| Wikipedia | perfil de jugador | CC BY-SA |
| football-data.org | (cliente sin conectar) | ver sección 6 |
| ELNINE, Open-Meteo | bloqueada / desactivada | — |

### Cálculos

- Pipeline (`pipeline/`): estadísticas y percentiles (`stats`, `metrics`, `own_metrics`), Moneyball y valor de mercado (`market_value`), Elo y predictor (`match_predictor`, `models`), estilos y similitud (`similarity`), situaciones (`situations`), conclusiones (`conclusions`), proyección (`projection`), gráficos (`charts`), libros de Excel y Power BI.
- Web (`web/lib/models/`): `inference`, `probability`, `market-stats`, `analyses`, `predictor`, `scouting` (con tests contra valores de tabla).

### Acople a Boca

`boca` aparece **772 veces en 94 archivos**: 343 en 36 migraciones, 118 en 9 fuentes, 110 en 12 módulos del pipeline y 201 en la web. Los ids de Boca están fijos en las fuentes (`BOCA_ID = 705`, `BOCA_TEAM_ID = 3202`, rutas de ScoutingStats). `web/config/teams.ts` es una lista a mano con `available: false` en todos menos Boca.

## 3. Peso real (medido hoy en Supabase)

- Base total: **43 MB**. De eso, `core` = **29 MB** (16 MB de datos + 13 MB de índices) y `pg_catalog` = 13 MB fijos.
- 49 partidos de Boca, 27 equipos, 830 resultados de liga, 1223 jugadores en `player_pool`.

| Tabla por partido | Postgres | Filas por partido | KB por partido (Postgres) |
|---|---|---|---|
| `player_match_stat` | 8,9 MB | 737 (formato largo: jugador × stat) | 186 |
| `player_match_value_mv` | 6,8 MB | 1309 | 142 |
| `team_match_stat` | 1,2 MB | 89 | 24 |
| `situational_match` | 1,0 MB | 96 | 21 |
| `stat_match_value` | 0,96 MB | 61 | 20 |
| `match_momentum` | 0,63 MB | 97 (33 partidos) | 20 |
| `event` / `shot` / `lineup` | 0,46 / 0,43 / 0,38 MB | 17 / 24 / 23 | 9 / 14 / 8 |
| **Total por partido (solo lado Boca)** | **~20,7 MB** | | **~423 KB** |

### Prueba de Parquet con los datos reales

Exporté las vistas `api` equivalentes a Parquet con zstd nivel 9 (script descartable en el scratchpad; no quedó nada en el repo):

| Vista | Filas | Parquet | Postgres de la tabla base | Compresión vs Postgres |
|---|---|---|---|---|
| `player_match_value` | 64 152 | 61 KB | 6,8 MB | ~110× |
| `situational_match` | 4709 | 23 KB | 1,0 MB | ~45× |
| `stat_match_value` | 2969 | 29 KB | 0,96 MB | ~33× |
| `boca_momentum` | 3201 | 12 KB | 0,63 MB | ~52× |
| `boca_shot` | 750 | 20 KB | 0,43 MB | ~22× |
| `league_result` | 830 | 13 KB | 0,37 MB | ~28× |
| **Todas las de partido** | | **198 KB (≈ 4 KB por partido)** | ~20,7 MB | **~100×** |

Equipo-temporada: Boca 2026 = ~31 MB en Postgres contra ~0,2 MB en Parquet.

## 4. Estimado de peso (recalculado)

Supuestos, para que se puedan discutir:

- **Partidos por año en el alcance**: ~9000–11 000. Argentina ~2800 (Primera ~500, Nacional ~650, B Metro ~460, Federal A ~500, C y D ~580, Copa Argentina 63), Brasil ~1100 (A, B, C, Copa do Brasil), los otros ocho países ~5000 (primera, segunda y copa), Libertadores + Sudamericana + Recopa ~310.
- **Equipos**: ~450–500 (más que los 310 del prompt, porque las segundas y la C y D suman).
- **Por partido completo** (los dos equipos, todas las tablas): medido 4 KB del lado de Boca → **×2 por el rival y ×2,5 de margen = 20 KB**. Solo resultado + goles: ~16 bytes (medido en `league_result`). Resultado + formaciones: ~0,5 KB.

| Tramo | Partidos | Detalle | Parquet zstd | Postgres equivalente |
|---|---|---|---|---|
| Un año futuro (techo: todo con detalle completo) | ~10 000 | completo | **~0,2 GB** | ~8,5 GB |
| 100 años a futuro | ~1 000 000 | completo | **~20–22 GB** | ~850 GB |
| Pasado reciente (2014–2025) | ~110 000 | completo solo en primeras; resto parcial | **≤ 2,4 GB** | ≤ 95 GB |
| Pasado histórico (1891–2013) | ~500 000–700 000 | resultado, goles, formaciones | **~0,3–0,5 GB** | ~15 GB |
| Agregados chicos (por equipo, jugador, cara a cara) | — | — | ~+10 % | — |
| **Total a 100 años** | | | **~25 GB** | **~0,95 TB** |

El estimado del prompt para Postgres (0,65–0,9 TB) se confirma. El de Parquet (70–170 GB) estaba **3 a 7 veces alto**: el formato largo (jugador × stat) se comprime mucho mejor que 5–10×.

Una liga+temporada con detalle completo (Primera Argentina, ~500 partidos) pesa **~10 MB**; una página de equipo lee **~0,5–1 MB** si el archivo está ordenado por equipo.

## 5. Límites gratis verificados hoy (23-nov-2026)

| Servicio | Límite gratis (fuente oficial) | ¿Pide tarjeta? | ¿Sirve a la web? | Veredicto |
|---|---|---|---|---|
| **Hugging Face Datasets** | Público: «best-effort»; privado: 100 GB; < 100k archivos por repo; archivo < 200 GB recomendado. Pide tarjeta de dataset y formatos como Parquet ([storage limits](https://huggingface.co/docs/hub/storage-limits)). Anónimo: 3000 descargas por IP cada 5 min ([rate limits](https://huggingface.co/docs/hub/rate-limits)) | no | **sí**: probado hoy, `Access-Control-Allow-Origin` + `206 Partial Content` | **Elegido**: capa fría y de lectura |
| **GitHub Releases** | archivos < 2 GiB, hasta 1000 por release, sin tope total ni de ancho de banda ([about releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)) | no | **no**: probado hoy, el redirect y el destino no mandan CORS | **Elegido**: respaldo anual |
| Internet Archive | sin tope publicado; la guía de la comunidad sugiere ítems < 400 GiB ([ayuda](https://help.archive.org/help/uploading-tips/)) | no | no probado | **Elegido**: segundo respaldo |
| Zenodo | 50 GB y 100 archivos por registro; registros ilimitados ([límites](https://support.zenodo.org/help/en-gb/1-upload-deposit/80-what-are-the-size-limitations-of-zenodo)) | no | no (lento) | Opcional: un DOI por año (entra entero) |
| Kaggle Datasets | 200 GB por dataset, 50 archivos de primer nivel ([docs](https://www.kaggle.com/docs/datasets)) | no | no | Espejo opcional |
| Cloudflare R2 | 10 GB-mes, egreso gratis ([pricing](https://developers.cloudflare.com/r2/pricing/)) | **sí** (hay que activar la suscripción con medio de pago, [get started](https://developers.cloudflare.com/r2/get-started)) | sí | **Descartado** |
| Backblaze B2 | 10 GB, sin tarjeta según su página de alta ([sign up](https://www.backblaze.com/sign-up/cloud-storage-v2)) | no | sí con CORS configurado | Reserva si HF cambia |
| Storj | sin plan gratis desde 2025; prueba de 30 días ([FAQ](https://storj.io/pricing/change-faqs)) | — | — | **Descartado** (prueba que después se cobra) |
| Source Cooperative | «pricing plans … will be announced soon» ([source.coop](https://source.coop/)) | — | — | Descartado por incierto |
| AWS / Google Open Data | programas por postulación | — | — | Postular más adelante; no depender |
| Oracle Always Free | pide tarjeta para verificar identidad ([FAQ](https://www.oracle.com/cloud/free/faq/)) | **sí** | — | **Descartado** |
| **Supabase Free** | 500 MB por proyecto, 2 proyectos activos, pausa tras 1 semana inactivo ([pricing](https://supabase.com/pricing)) | no | sí | **Se queda**, solo como cola. Ya tenés 2 activos (`pelotheta-futbol` y `pelotheta-basket`): no entra un tercero |
| Neon Free | 1 GB por proyecto, hasta 20 GB en total, 100 proyectos ([FAQ](https://neon.com/faqs/free-plan-limits-and-quotas)) | no | vía API | Reserva para estado operativo |
| Cloudflare D1 | 10 bases de 500 MB, 5 GB en total ([limits](https://developers.cloudflare.com/d1/platform/limits)) | no | sí (con Worker) | No hace falta |
| MotherDuck Free | 10 GB ([billing](https://motherduck.com/docs/about-motherduck/billing/pricing/)) | no | no directo | No hace falta |
| Turso | fuentes no coinciden (5–9 GB); anunció que se une a Supabase ([pricing](https://turso.tech/pricing)) | no | — | Descartado por incierto |
| Xata | plan gratis administrado retirado en 2026 (fuentes de terceros; la oficial no lo aclara) | — | — | **Descartado** |
| CockroachDB Basic | los 10 GiB gratis por mes exigen facturación con tarjeta ([plan](https://www.cockroachlabs.com/docs/cockroachcloud/learn-about-pricing)) | **sí** | — | **Descartado** |
| MongoDB Atlas Free | 0,5 GB tope duro ([limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)) | no | — | No sirve |
| **GitHub Actions** | runners estándar gratis e ilimitados en repo público; 20 jobs simultáneos ([billing](https://docs.github.com/en/actions/concepts/billing-and-usage)). Repo verificado hoy: **público** | no | — | **Elegido**: cómputo y cron |
| **Vercel Hobby** | 100 GB de transferencia, 1 M de invocaciones, 100 deploys por día; si se pasa, espera 30 días ([hobby](https://vercel.com/docs/plans/hobby)) | no | sí | **Se queda** (hosting actual) |
| GitHub Pages | sitio ≤ 1 GB, 100 GB/mes (blando) ([limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)) | no | sí | Reserva si Vercel cambia |
| Cloudflare Pages | 20 000 archivos, 25 MiB por archivo, 500 builds/mes ([limits](https://developers.cloudflare.com/pages/platform/limits)) | no | sí | Reserva |
| Netlify Free | 300 créditos/mes, tope duro (~15 GB de tráfico) ([docs](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/)) | no | sí | Descartado: corto |

**Combinar varias cuentas gratis (una por país)**: no hace falta con estos números, y Oracle lo prohíbe expresamente («One … Always Free account is permitted per person»). La alternativa permitida es **un dataset de HF por país dentro de la misma cuenta**: mantiene cada repo lejos del tope de 100k archivos.

## 6. Fuentes de datos: cobertura y permisos (revisado hoy)

| Fuente | Cobertura verificada hoy | Límite | ¿Redistribuir? | Uso propuesto |
|---|---|---|---|---|
| Promiedos | (etapa 1, 25-nov) Argentina salvo la D, Brasil A y Copa do Brasil, primeras de Uruguay, Paraguay, Colombia y Chile, Libertadores y Sudamericana. Sin Ecuador, Perú, Bolivia, Venezuela ni segundas fuera de Argentina. **Solo temporada en curso** | 3 s por request (`PoliteClient`) | **sí, citando la fuente** (`/legal`) | Principal para el presente; no sirve para el backfill |
| Bzzoiro | (etapa 1) Argentina, Brasil A y B, Chile, Colombia, Ecuador, Perú, Libertadores, Sudamericana; stats por jugador desde ~2014 | 7500 por día | derivados sí; crudo no | Por jugador en el presente y backfill 2014→ |
| football-data.org | Gratis incluye **Brasileirão Série A** entre sus 12 competiciones; Libertadores y Sudamericana figuran en cobertura pero no en el plan gratis ([coverage](https://www.football-data.org/coverage)) | 10 por minuto | sí, con atribución | Validación cruzada de Brasil A |
| API-Football | 100 requests por día; «Free plans are limited in terms of available seasons» ([pricing](https://www.api-football.com/pricing)); la prueba de oct-2026 dio solo 2022–2024 | 100/día | no otorga licencia de publicación | Relleno 2022–2024, uso interno |
| OpenFootball south-america | Argentina, Brasil, Colombia, Ecuador, Paraguay, Libertadores; actualizado el 20-oct-2026 ([repo](https://github.com/openfootball/south-america)) | — | **CC0** | Histórico abierto y validación |
| Wikidata | equipos, estadios, fusiones, jugadores | — | **CC0** ([licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)) | Ids estables, alias, fusiones y cambios de nombre |
| Wikipedia | planteles, temporadas históricas | — | CC BY-SA (citar y compartir igual) | Histórico y perfiles |
| RSSSF | el más completo de 1891 en adelante | — | «free to copy … provided that proper acknowledgement is given … All rights reserved» ([rsssf.org](https://www.rsssf.org/)): permiso de copia con atribución, ambiguo para bases de datos | **Pedir permiso por escrito** antes de publicar en bloque |
| transfermarkt-datasets | valores de mercado | **pausado desde el 6-jul-2026** ([repo](https://github.com/dcaribou/transfermarkt-datasets)) | CC0 | Valores históricos; el valor actual pasa a ser el modelo propio |
| StatsBomb Open Data | sin ligas sudamericanas de clubes en el repo; pide citar y logo ([repo](https://github.com/statsbomb/open-data)) | — | con atribución | No aplica |
| ScoutingStats, Statshub, Bzzoiro, StrikerAPI, NoFluffPicks | hoy solo verificadas para Argentina | StrikerAPI 500 créditos/mes | **no** | Solo crudo privado; publicar derivados |
| Sitios oficiales (AFA, CBF, AUF, ANFP, Dimayor, APF, LigaPro, FPF, FBF, FVF) | **no revisados hoy** | — | — | Sonda en la etapa 1 (robots + términos) |

## 7. Arquitectura propuesta (validada con los números)

```mermaid
flowchart LR
  subgraph Fuentes
    P[Promiedos] & O[OpenFootball / Wikidata / RSSSF] & R[ScoutingStats / Statshub / Bzzoiro]
  end
  subgraph Cómputo["GitHub Actions (repo público)"]
    I[ingesta por país y liga<br/>matriz, con checkpoint] --> C[cálculos por liga+temporada<br/>percentiles, Elo, estilos, valor…] --> X[exportador Parquet<br/>schema_version]
  end
  Fuentes --> I
  I <--> Q[(Supabase Free<br/>cola, checkpoints, logs<br/>&lt; 50 MB)]
  R -.crudo restringido.-> HP[(HF dataset privado<br/>≤ 100 GB)]
  X --> HF[(HF Datasets públicos<br/>uno por país<br/>pais/liga/temporada/tabla.parquet)]
  X --> AG[agregados chicos<br/>por equipo, jugador, cara a cara]
  AG --> HF
  HF --> W[Web en Vercel Hobby<br/>hyparquet en Web Worker<br/>DuckDB-WASM solo en laboratorio<br/>caché IndexedDB]
  HF --> B[(Respaldo anual<br/>GitHub Releases + Internet Archive)]
```

Cambios respecto del prompt:

1. **Capa caliente**: Supabase no entra. La temporada en curso se escribe directo como Parquet y se re-sube la partición de la liga después de cada fecha. Supabase guarda solo cola, checkpoints del backfill, `ingest_log`, `data_quality_result` y frescura. Boca sigue en Supabase hasta que la página de equipo lea Parquet (etapa 4), después se migra.
2. **Tamaño de archivo**: no hay forma de llegar a 50–500 MB por liga+temporada (pesan 0,5–10 MB). Se deja **un archivo por tabla y liga+temporada**, ordenado por equipo y fecha, con row groups chicos para que la web lea solo su parte. Cuenta de archivos a 100 años: ~60 000, repartidos en 10 datasets (uno por país + uno de copas), cada uno muy debajo de 100 000.
3. **Agregados**: van en el mismo dataset (`agregados/`), no en el build de Vercel, para no atar los datos a los deploys.
4. **Motor en el navegador**: **hyparquet** (lector Parquet en JS puro, paquete de ~0,3 MB sin comprimir, zstd con `hyparquet-compressors`) para todas las pantallas comunes. **DuckDB-WASM** (`duckdb-eh.wasm`: 35,7 MB, **4,7 MB con brotli**, medido hoy) se carga solo al abrir el laboratorio o un análisis entre temporadas. sql.js-httpvfs y Arrow JS no suman: el primero obliga a SQLite y el segundo no lee Parquet solo.

Presupuesto de una pantalla común: JS de la app + hyparquet (< 1 MB) + partición (0,5–1 MB) + agregados (< 0,5 MB) ≈ **2–3 MB**, debajo de los 10 MB.

## 8. Esquema genérico (etapa 2)

- **Ids propios estables**: `team_uid`, `player_uid`, `competition_uid` (texto corto, nunca reutilizado). Tablas de equivalencias `*_alias (uid, fuente, id_fuente, nombre, desde, hasta)`. Se amplía el `source_id_map` que ya existe.
- **Linaje de clubes**: `team_lineage (uid, uid_anterior, tipo: fusión | refundación | cambio_de_nombre, fecha, fuente)`, sembrada desde Wikidata (CC0).
- **Cobertura por época**: `coverage (competition_uid, season, tabla, nivel: completo | parcial | sin_datos, fuente)`. La UI la lee antes de dibujar: si es `sin_datos` muestra «sin datos para esta época» y nunca un 0. En Parquet, los faltantes son `null`, no `0`.
- **Versionado**: cada archivo lleva `schema_version` en los metadatos de Parquet y un `manifest.json` por dataset con versión, filas, hash y licencia por archivo. Las migraciones de formato se documentan en `docs/formato-parquet.md` y se aplican reescribiendo particiones, nunca en el lugar.
- **Origen y licencia por tabla**: columna `fuente` por fila y campo `licencia` en el manifiesto. El exportador se niega a publicar una tabla cuya licencia sea `restringida`.
- **Selector**: `web/config/teams.ts` se genera desde `agregados/equipos.parquet` (país → categoría → equipo, con temporadas disponibles).

## 9. Plan por etapas (refinado)

| # | Etapa | Entregable | ¿Publica datos o crea cuentas? |
|---|---|---|---|
| 1 | Sondas de fuentes por país (robots, términos, profundidad histórica de Promiedos, oficiales de cada federación) | este informe + `docs/source_audit.md` ampliado | no |
| 2 | **Hecha (25-nov)**: ids estables, países FIFA, alias, linaje, cobertura y rangos 1880–2200, aplicada en Supabase sin romper a Boca (`20261125120000_escala_identidad.sql`). El desacople de Boca pasa a las etapas 4 y 5, que reescriben esas mismas partes | migración + tests | no |
| 3 | **Hecha y publicada (25-nov)**: `pipeline/export_parquet.py`, formato en `docs/formato-parquet.md`, workflow manual `export.yml`. Publicado en [pelotheta/pelotheta-futbol](https://huggingface.co/datasets/pelotheta/pelotheta-futbol) (16 archivos, solo Promiedos y cálculo propio) y lo restringido en `pelotheta/pelotheta-futbol-privado` | módulo + test de ida y vuelta | **sí: cuenta de HF (la creás vos) y primer dataset** |
| 4 | **Hecha (25-nov)**: `/club/<uid>` lee el Parquet público con hyparquet en el servidor (caché de 1 h), con el club como parámetro: partidos y posiciones. La página `/equipo` sigue en Supabase porque usa estadísticas restringidas que no están en el dataset público. La reescritura de las vistas atadas a Boca pasa a la etapa 5 (decisión del 25-nov: con un solo equipo no se puede probar el caso de varios) | `web/lib/data/parquet.ts` | no |
| 5 | **5a hecha (25-nov)**: `/club` y `/club/<uid>` para los 30 equipos con los resultados de liga ya publicados. **5b (25-nov)**: la carga de liga traía 329 de ~480 partidos porque cada página de equipo lista solo los últimos; ahora sigue el «historial» de cada partido de liga (el cruce del Clausura trae el del Apertura), solo con páginas públicas. El servicio interno con que la web de Promiedos carga cada fecha no se usa (sin permiso explícito). **5c (25-nov)**: la ficha suma el nivel en la liga (Elo, forma, ataque y defensa de local y de visitante, valor del plantel) y los jugadores destacados; `league_leader` guardaba el id de Promiedos en vez del nombre del club y ya se corrigió. **5d (26-nov)**: estadísticas por jugador de toda la liga desde Bzzoiro (502 partidos, 969 jugadores, 30 clubes): el crudo va solo al dataset privado (583 KB) y los percentiles por posición cada 90 minutos al público (`league_player_profile`, 625 jugadores con 450 minutos o más), y la ficha de cada club muestra su plantel. Sofascore y OneFootball descartados por términos; StrikerAPI sin cuota este mes, queda en la automatización. **5e (26-nov)**: `player_pool` suma minutos y totales de la temporada de Bzzoiro (743 de 1223 jugadores de otros clubes cruzan por club y nombre); Alternativas pasa de comparar solo compañeros a 521 jugadores de toda la liga y el Ojeador toma la liga como referencia, con las claves que usa por puesto (calificación, vallas invictas, % de duelos, etc.). npxG y goles sin penal quedan sin dato: Bzzoiro no informa penales. **5f (26-nov)**: cada ficha de club muestra su próximo partido con el pronóstico del predictor (gana, empata, pierde y goles esperados), calculado con los β publicados en `model_run` y los próximos partidos de toda la liga (`league_fixture`, de las páginas de equipo de Promiedos). **5g (26-nov)**: valor de mercado de los 30 planteles (918 jugadores de transfermarkt-datasets CC0): la ficha muestra valor real y esperado por la regresión propia, estimado sin el jugador (validación cruzada); erra 66 % en la mediana, y la ficha lo dice. **5h (26-nov)**: situaciones de los 30 clubes (`league_situation`): puntos por partido de local y visitante, racha, cuando marca o le marcan primero, resultado al descanso y remontadas, vallas invictas y goles por tramo de 15 minutos, con los minutos de gol de Promiedos (94 % de los partidos los tienen completos; el resto no se usa en lo que depende del minuto). **5i (26-nov)**: Mejoría y Potencial (y el índice de rendimiento) comparan a cada jugador de Boca con los de su posición en toda la liga (Bzzoiro), no solo con el plantel; la serie partido a partido usa la liga hasta esa fecha. Con datos reales: mismos 43 jugadores, cambio mediano +1,9 y los arqueros dejan de compararse entre 2 o 3. Falta sumar copas por equipo. **Resto**: toda la Primera Argentina, temporada actual: las fuentes recorren la liga en vez de `BOCA_ID` (Promiedos, Bzzoiro, ScoutingStats, Statshub, StrikerAPI, NoFluffPicks, ELNINE); `player_pool` real por liga para el Ojeador; `core.team.name` pasa a ser único por país. Además, las 27 vistas que filtran con `is_boca` (8 `api.boca_*`, 2 materializadas y las de situaciones, comparación y calidad) pasan a tener `team_uid` y la web y el exportador reciben el equipo como parámetro (Parquet `schema_version` 2) | partición `argentina/primera/2026` | sí |
| 6 | Resto de Conmebol, temporada actual | 10 datasets | sí |
| 7 | **Código hecho (8-dic, 7a y 7b)**: historial 2014→hoy por liga y temporada, con checkpoint en el manifiesto de Hugging Face, y selector de temporada en la web. Falta que el dueño lance «Historial» | workflow `backfill.yml` reanudable | sí |
| 8 | Cierre de temporada automático, monitoreo de cuotas al 80 %, respaldos anuales (antes era la 9: se adelanta para que el volumen de las etapas 5 a 7 ya corra vigilado) | `pipeline/season.py` (8a), `quota.yml` (8b), `archive.yml` (8c) | sí (Internet Archive: cuenta tuya) |
| 9 | **Hecha (8-dic)**: historial desde 1985 en Argentina y desde 2014 en el resto, con OpenFootball, Wikipedia y `futbol-argentino-data` (publicado); jugadores 2018–2025 de Bzzoiro, que «Historial» suma solo todos los días (9b), goleadores 2010–2017 de Wikipedia (9c) y, para todas, estadísticas propias de equipo, goles con minuto y artículos por club en inglés (9d). Lo que no tiene fuente abierta queda anotado en «Sin fuente abierta». **9f (15-dic)**: API-Football (Uruguay, Paraguay, Bolivia y Venezuela, 2022–2024) fallaba en cada corrida desde 8530301. Causas en el código, no confirmadas contra el log de la corrida 49473014455: el plan gratis da 10 consultas por minuto y la pausa era de 3 s (hasta 20 por minuto); un error de cuota quedaba guardado en la caché y se volvía a leer cada día; y la caché se guardaba con un paso que no corría si el job fallaba. Arreglo: pausa de 6,5 s; un error no se guarda en caché (solo para esta fuente, con `cache_if`); tope de cuota o de tiempo corta limpio y sin marcar error; error real (clave, plan, liga) va en rojo con el mensaje de la API; la liga se chequea por país y nombre, porque los ids de Uruguay, Bolivia y Venezuela no están verificados; caché restaurada y guardada en pasos separados, con `always()` y clave `api-football-v2` para no traer la caché vieja. Falta una corrida verde con datos de API-Football. Estimado: unas cuatro semanas a 95 consultas por día. **Bzzoiro**: temporadas pendientes 88 → 64 en cinco días (~5 por día); al ritmo actual, alrededor del 28-dic. Brasil Série B y Argentina 1985–1997 siguen esperando permiso; no hay vía gratis nueva | particiones históricas | sí |

### Qué cambia en cada función entre las etapas 5 y 7

Hoy todo se calcula para Boca contra la liga. Con muchos equipos, cada función pasa a recibir el equipo (y la liga) como parámetro y a calcularse por liga y temporada:

| Función | Hoy | Etapa 5 (Primera Argentina) | Etapas 6 y 7 (Conmebol y pasado) |
|---|---|---|---|
| Ficha de club (`/club`) | Boca con todas sus competiciones | **5a, hecha**: los 30 equipos con sus partidos de liga desde `league_result` público | Una partición por liga y temporada; el índice lista por país |
| Predictor (`match_predictor`) | Fuerzas de toda la liga ya calculadas, solo se muestran partidos de Boca | Mostrar cualquier partido de la liga; guardar la previa de todos para el backtest | Un modelo por liga (μ propio); copas con fuerza relativa entre ligas (Elo por país) |
| Valor de mercado (`market_value`) | Regresión con ~900 jugadores de la liga, predice el plantel de Boca | Predecir los 30 planteles con el mismo ajuste | transfermarkt-datasets pausado: con el histórico CC0 por liga; donde no hay valores, no se muestra |
| Ojeador y Alternativas (`similarity`, `player_pool`) | K-means con Boca + `player_pool` sin estadísticas | `player_pool` con estadísticas de toda la liga; perfiles por liga | Perfiles comparables entre ligas solo con las estadísticas que tengan todas (`coverage`) |
| Métricas propias (`own_metrics`: Elo, xPts, rachas) | Solo los partidos de Boca | Elo y forma de los 30 con `league_result` | Elo continuo por país desde 2014 y entre países por las copas |
| Mejoría y Potencial (`projection_data`) | Percentiles contra Boca | Percentiles por posición contra toda la liga | Por liga y temporada |
| Situaciones (`situ_*`) | Partidos de Boca con eventos | Los 30 equipos donde haya eventos | Degradan a «sin datos» por época según `coverage` |
| Comparar, Partido, Jugador, Equipo | Vistas `api.boca_*` y filtros `is_boca` | Las 27 vistas con `team_uid` y la web con el equipo en la dirección | Igual, con país y liga |
| Excel y Power BI | Boca | Un libro por equipo a pedido | Igual |

Cada etapa que publica o necesita cuenta espera tu aprobación. Las cuentas las creás vos; yo no toco credenciales.

## 10. Riesgos y mitigación

| Riesgo | Probabilidad | Impacto | Mitigación |
|---|---|---|---|
| **Legal**: redistribuir estadísticas de Statshub (SofaScore), ScoutingStats (Sportmonks), Bzzoiro o Promiedos | alta | alto | Publicar solo derivados (percentiles, índices, modelos) y hechos básicos; crudo restringido en dataset privado de HF; licencia por tabla en el manifiesto y bloqueo en el exportador |
| Las estadísticas por jugador **no existen gratis y permitidas** fuera de Argentina, o solo en primeras | alta | medio | Degradación por época y liga (`coverage`); el Ojeador mide el nivel con lo que haya y lo dice |
| Hugging Face cambia «best-effort» o el rate limit | media | alto | Respaldos en GitHub Releases e Internet Archive; Backblaze B2 (10 GB, sin tarjeta) como espejo de las particiones más usadas; `docs/migracion.md` con el paso a paso |
| Supabase pausa por inactividad o cambia el plan | media | bajo (después de la etapa 4) | El workflow `keepalive.yml` ya existe; el estado operativo es chico y se puede mover a Neon Free |
| Fuentes que cambian su HTML o bloquean | alta | medio | Adaptadores con tests de contrato, aviso en `health.yml`, varias fuentes por dato |
| transfermarkt-datasets sigue pausado | alta | medio | Valor de mercado pasa a ser el modelo propio entrenado con el histórico CC0 |
| RSSSF no da permiso | media | medio | Histórico solo con OpenFootball + Wikipedia + Wikidata; menos profundidad antes de 1930 |
| Vercel Hobby se queda corto (100 GB) | baja | medio | Los Parquet salen de HF, no de Vercel; reserva: GitHub Pages o Cloudflare Pages |
| DuckDB-WASM en celulares | media | medio | Solo en el laboratorio; el resto con hyparquet |
| El volumen real de partidos de ligas menores | media | bajo | Aun ×3 el total queda en ~75 GB, entra en HF |
| Mantener 100 años | — | — | Formato abierto (Parquet), versionado, manifiesto con hashes y copia anual en dos archivos independientes |

## 11. Lo que no verifiqué hoy

- ~~Cobertura de Promiedos y términos de federaciones, Promiedos y Bzzoiro~~: hechos en la etapa 1 (ver la sexta ronda de `docs/source_audit.md`). Quedan **sin fuente para el presente**: Primera D, Brasil C, Bolivia, Venezuela y las segundas fuera de Argentina y Brasil.
- Si las páginas de equipo de Promiedos de Ecuador, Perú, Bolivia y Venezuela traen sus partidos de liga (la sonda no pudo leerlas).
- Límites de GitHub Actions por job (duración máxima, caché de 10 GB): no releídos hoy.
- CORS de Internet Archive y Backblaze B2 (no los necesita la web en el plan elegido).
- El factor ×2,5 de margen por partido es una estimación; se confirma en la etapa 3 exportando una liga completa.
