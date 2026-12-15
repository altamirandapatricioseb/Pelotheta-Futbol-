# Formato Parquet de la capa fría

Lo escribe `pipeline/export_parquet.py` (etapa 3 de `docs/plan-escala-conmebol.md`). Pensado para durar: formato abierto, versionado y con hashes.

## Estructura

```
publico/                      → dataset público de Hugging Face
  README.md                   tarjeta del dataset (licencia y atribuciones)
  manifest.json               versión, fecha y por archivo: filas, bytes, sha256, licencia, fuentes
  pais=ARG/equipo=<uid>/temporada=<año>/<tabla>.parquet
  pais=ARG/liga=<uid>/temporada=<año>/<tabla>.parquet
  referencia/<tabla>.parquet  cobertura, ids y alias, catálogo de estadísticas
privado/                      → solo a un dataset privado (nunca público)
  (misma estructura)          estadísticas de fuentes que no permiten redistribuir
```

- Compresión zstd nivel 9. Las columnas `jsonb` (stats, features) van como texto JSON.
- Los faltantes son `null`, nunca `0`. `referencia/coverage.parquet` dice qué hay por competición, temporada y tabla.
- Cada archivo lleva en sus metadatos `schema_version`, `tabla`, `licencia` y `fuentes`.

## Qué va a `publico` y qué a `privado`

1. Cada tabla se declara `abierta` o `restringida` en `TABLES` (con su motivo).
2. En las tablas con columna `source` que indica de dónde salió la fila, solo son públicas las filas de fuentes de `OPEN_SOURCES` (Promiedos con atribución, CC0, CC BY-SA y cálculos propios). El resto va a `privado` aunque la tabla sea abierta.
3. Una tabla nueva sin declarar no se exporta: hay que agregarla a `TABLES` y decidir su licencia.

## Versiones y migraciones

| `schema_version` | Fecha | Cambio |
|---|---|---|
| 1 | 25-nov-2026 | Primera versión: 26 vistas `api`, partición por equipo o liga y temporada |
| 1 | 26-nov-2026 | Tablas nuevas (compatible): `league_fixture` (próximos partidos, Promiedos), `model_run` (β y métricas de modelos propios), `league_market_value` (valor real CC0 y esperado por el modelo propio), `league_situation` (situaciones por club, cálculo propio), `league_player_match` (crudo de Bzzoiro, solo privado) y `league_player_profile` (percentiles por posición cada 90, público) |
| 1 | 26-nov-2026 | Columnas nuevas (compatible): `league_player_profile` suma `player_id` (id de la fuente: número de Bzzoiro o `ss…` de ScoutingStats) y `per90_<estadística>` (promedio propio cada 90 minutos, junto a cada `pct_<estadística>`); los archivos viejos no las traen |
| 1 | 26-nov-2026 | Tabla nueva (compatible): `league_team_match` (Promiedos, abierta): una fila por club y partido de liga con `stats` en texto JSON, mismas claves que `api.team_match_value` de Boca (resultado, goles por tramo, estadísticas de Opta propias y `_against` del rival) |
| 1 | 28-nov-2026 | Tabla nueva (compatible): `league_prediction` (cálculo propio, abierta): backtest del predictor por liga, una fila por partido con `p_home`, `p_draw`, `p_away`, goles esperados y el resultado real |
| 1 | 1-dic-2026 | Filas nuevas (compatible): `team_strength` y `model_run` (`model` = `predictor_partido`) de cada liga con backtest, en `pais=/liga=/temporada=` y con `competition_uid`, `country_code` y `season_year`. En esas filas `team_slug` es `liga` (el run es de toda la liga) y `params.league_country` / `params.league_name` son los de la liga; `squad_value_eur` es `null` si la liga no tiene valores de mercado (antes 1) y no hay «Rival de Primera Nacional» fuera de la Liga Profesional. Los de la Liga Profesional siguen siendo los de Boca (Supabase). `league_prediction`, `team_strength` y `model_run` suman Venezuela (resultados de Comunidad FUTVE) |
| 1 | 1-dic-2026 | Liga Profesional (compatible): `league_result` suma `home_goal_minutes` y `away_goal_minutes` (Promiedos, texto JSON; `null` si Promiedos no tiene el partido o da otro marcador) y los partidos que Supabase no tiene (con `competition_uid` y `country_code`), uno por partido; `league_player_line` se publica también para la Liga Profesional. `league_team_match` y `league_player_line` de la Liga Profesional van con los nombres de club de Supabase («Sarmiento Junín», no «Sarmiento») |
| 1 | 7-dic-2026 | Tabla nueva (compatible): `league_result_previous` (Wikipedia, abierta): mismas columnas que `league_result`, solo de la temporada anterior (`temporada=` de ese año), aparte para que quien lee la temporada en curso no la mezcle |
| 1 | 8-dic-2026 | Tabla nueva (compatible): `league_scorer` (Wikipedia, abierta): temporadas pasadas sin estadísticas por jugador, una fila por goleador y partido (`ext_id` y `match_date` del resultado publicado, `team_name`, `opponent`, `player_key`, `player_name`, `goals`, `penalty_goals`, `own_goals`); sin minutos, posición ni titularidad. Solo temporadas con el 90 % de los partidos cubiertos |
| 1 | 9-dic-2026 | Sin cambio de columnas: en temporadas pasadas, `league_team_match` también sale de los resultados (`source` del resultado; sin árbitro ni formación; goles por tramo solo con minutos) y `league_match_event` de Wikipedia (`source = wikipedia`, solo goles; `period` 1 o 2 por el minuto). `league_scorer` cubre por club (90 % de sus partidos), con artículos de temporada de la Wikipedia en inglés |
| 1 | 15-dic-2026 | Tablas nuevas (compatible, solo privado): el resto de las vistas de Boca (`team_match_master`, `player_master`, `conclusion`, `boca_weather`, `match_context`, `referee_stats` y otras). Desde 2026, la partición de una temporada queda congelada el 1 de enero siguiente (la de `equipo=`, el 1 de febrero): ni la exportación ni «Historial» pisan lo publicado (`is_frozen`) |

Regla para cambiar el formato:

1. Agregar una columna es compatible: no cambia la versión.
2. Renombrar, quitar o cambiar el tipo de una columna, o cambiar la partición, sube `SCHEMA_VERSION` y suma una fila a esta tabla con el cambio y cómo leer los archivos viejos.
3. Una migración reescribe particiones enteras con la versión nueva; nunca edita archivos en el lugar. El manifiesto viejo queda en el historial del repo de Hugging Face.

## Atajos de hoy (se quitan en la etapa 5)

- País, equipo y liga fijos (`ARG`, `arg-boca-juniors`, `arg-liga-profesional-argentina`): hoy solo hay datos de Boca.
- Lo que no trae fecha (agregados) va a la temporada en curso.
