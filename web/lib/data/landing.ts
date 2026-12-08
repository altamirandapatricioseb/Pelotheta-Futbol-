import 'server-only';

import {
  projectionDetailFrom,
  seasonPoints,
  tableEvolution,
  type LeagueGame,
  type TablePoint,
} from '@/lib/charts/club-landing';
import { getCatalog } from '@/lib/data/catalog';
import { getFreshness } from '@/lib/data/freshness';
import { getPlayerMaster } from '@/lib/data/players';
import { getArchiveLanding } from '@/lib/data/archive/landing';
import { getMarketValues, getPredictions, type Prediction, type Strength, type ValueRow } from '@/lib/data/models';
import { getLeagueClubs, getTeamMatches, getTeamWindowValues } from '@/lib/data/team';
import type { SelectedTeam } from '@/lib/selected-team';
import type { PlayerRow, StatDef, TeamMatchRow } from '@/lib/stats/catalog';
import type { Id } from '@/lib/team-cookie';
import type { ClubRow } from '@/lib/stats/league';
import { createApiClient } from '@/lib/supabase/server';
import { SEASON } from '@/lib/season';

export interface Shot {
  matchId: Id;
  /** Remate del club (no del rival). */
  own: boolean;
  player: string | null;
  minute: number | null;
  outcome: string;
  bodyPart: string | null;
  zone: string | null;
  xg: number;
  x: number;
  y: number;
}

// Mismos datos para cualquier club: Boca desde Supabase, el resto desde el archivo abierto (Parquet). Las
// claves de jugador y de partido son texto: números en Boca, ids de la fuente en el resto.
export interface LandingData {
  /** De dónde salen los resultados de la liga (clubes que no son Boca); sin él, Promiedos. */
  matchSource?: string | null;
  /** Club elegido, para los rótulos («Goles de River Plate»). */
  team: string;
  /** Boca tiene fuentes propias (StrikerAPI, Statshub): solo cambian los pies de fuente. */
  isBoca: boolean;
  matches: TeamMatchRow[];
  players: PlayerRow[];
  playerCatalog: StatDef[];
  teamCatalog: StatDef[];
  windowValues: Record<string, Record<string, number>>;
  clubs: ClubRow[];
  shots: Shot[];
  formations: Record<string, { own: string | null; rival: string | null }>;
  momentum: { minute: number; value: number }[];
  /** Valores por partido de cada jugador: {jugador: {partido: {clave: valor}}}. */
  playerMatches: Record<string, Record<string, Record<string, number>>>;
  /** Goleadores de la liga; `team` vacío si la fuente no dice el club. */
  leaders: { name: string; team: string; value: number }[];
  referees: { name: string; games: number; yellow: number; red: number | null; fouls: number | null }[];
  previousSeason: { date: string; points: number }[];
  /** Posición en la tabla del torneo después de cada partido del club (gráfico 3). */
  tableEvolution: TablePoint[];
  /** Puntos por partido promedio de la tabla anual de la liga del club. */
  leaguePpg: number | null;
  /** Parámetros vigentes de los modelos propios (`api.projection_param`). */
  params: Record<string, number>;
  /** Filas de algunas tarjetas de Situaciones (gráficos 14 y 66): {tarjeta: filas}. */
  situations: Record<
    string,
    { param: string; order: number; n: number; w: number; d: number; l: number; ppg: number }[]
  >;
  /** Componentes del índice (gráfico 81) y partes del Potencial β (gráfico 82) de cada jugador. */
  projectionDetail: Record<string, { components: Record<string, number>; parts: Record<string, number> }>;
  /** Mejoría α y β de cada jugador partido a partido (gráfico 80): {jugador: {partido: {métrica: valor}}}. */
  metricSeries: Record<string, Record<string, Record<string, number>>>;
  /** Modelos (gráficos 108 a 110): valor de mercado, backtest del predictor y planteles de la liga;
   * `teamName` es el club como lo escriben esas tablas. */
  models: { values: ValueRow[]; backtest: Prediction[]; clubs: Strength[]; teamName: string };
  updated: string | null;
}

const PAGE = 1000;

/** Todas las filas de una consulta, de a 1000 (el tope de la Data API). */
async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error || !data) break;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

/** Todo lo que necesita la landing del club elegido en una sola carga; null si la fuente no respondió. */
export async function getLandingData(team: SelectedTeam): Promise<LandingData | null> {
  const api = createApiClient();
  const [matches, players, playerCatalog, teamCatalog, windowValues, clubs, values, predictions, params] =
    await Promise.all([
      getTeamMatches(team),
      getPlayerMaster(team, 'todas'),
      getCatalog('player'),
      getCatalog('team'),
      getTeamWindowValues(team),
      getLeagueClubs(team),
      getMarketValues(team),
      getPredictions(team),
      // Parámetros de los modelos propios: son los mismos para cualquier club.
      api.from('projection_param').select('param, value').limit(100),
    ]);
  if (!matches.ok || !players.ok || !playerCatalog.ok || !teamCatalog.ok) return null;
  const common = {
    team: team.name,
    isBoca: team.isBoca,
    matches: matches.data,
    players: players.data,
    playerCatalog: playerCatalog.data,
    teamCatalog: teamCatalog.data,
    windowValues: windowValues.ok ? windowValues.data : {},
    clubs: clubs.ok ? clubs.data : [],
    // Sin modelos cargados, los gráficos 108 a 110 muestran su aviso de «sin datos».
    models: {
      values: values.ok ? values.data.rows : [],
      backtest: predictions.ok ? predictions.data.predictions.filter((p) => p.kind === 'backtest') : [],
      clubs: predictions.ok ? predictions.data.strengths.filter((s) => s.competition === 'liga') : [],
      teamName: predictions.ok ? predictions.data.teamName : team.name,
    },
    params: Object.fromEntries(
      (params.data ?? []).flatMap((r) =>
        r.param && r.value !== null && Number.isFinite(r.value) ? [[r.param, r.value]] : [],
      ),
    ),
  };

  if (!team.isBoca) {
    const archive = await getArchiveLanding(team, matches.data);
    if (!archive.ok) return null;
    return { ...common, ...archive.data };
  }

  const [
    freshness,
    shots,
    formations,
    momentum,
    series,
    leaders,
    referees,
    previous,
    table,
    games,
    situ,
    metric,
    detail,
  ] = await Promise.all([
    getFreshness(),
    api
      .from('boca_shot')
      .select('match_id, boca_shot, player_name, minute, outcome, body_part, zone, xg, x, y')
      .limit(2000),
    api.from('boca_formation').select('match_id, boca_formation, opponent_formation').limit(500),
    all((a, b) =>
      api.from('boca_momentum').select('match_id, minute, boca_value').order('match_id').order('minute').range(a, b),
    ),
    all((a, b) =>
      api
        .from('player_match_value')
        .select('player_id, match_id, key, value')
        .in('key', ['minutes', 'starts', 'rating', 'goals', 'assists'])
        .order('match_id')
        .order('player_id')
        .order('key')
        .range(a, b),
    ),
    api
      .from('league_leader')
      .select('player_name, team_name, value, rank')
      .eq('season', SEASON)
      .eq('stat', 'goals')
      .order('rank')
      .limit(15),
    api
      .from('referee_stats')
      .select('referee, games, yellow_per_game, red_per_game, fouls_per_game')
      .eq('season', SEASON)
      .gte('games', 5)
      .limit(100),
    api
      .from('league_result')
      .select('match_date, home_team, away_team, home_goals, away_goals, source')
      .eq('season', SEASON - 1)
      .or(`home_team.eq.${team.name},away_team.eq.${team.name}`)
      .order('match_date')
      .limit(100),
    api
      .from('league_standing')
      .select('table_name, played, points')
      .eq('season', SEASON)
      .like('table_name', 'Tabla Anual%')
      .limit(60),
    all((a, b) =>
      api
        .from('league_result')
        .select('match_date, stage, home_team, away_team, home_goals, away_goals, source')
        .eq('season', SEASON)
        .order('match_date')
        .order('source')
        .order('home_team')
        .range(a, b)
        // `stage` está en la vista (migración 20261126120000) pero no en los tipos generados.
        .overrideTypes<LeagueGame[], { merge: false }>(),
    ),
    api
      .from('situational_result')
      .select('card_id, param_value, param_order, n, w, d, l, ppg')
      .in('card_id', ['s132', 's006', 's007', 's008', 's009', 's010', 's011'])
      .limit(100),
    all((a, b) =>
      api
        .from('stat_match_value')
        .select('entity_id, match_id, stat_id, value')
        .eq('entity', 'player')
        .in('stat_id', ['mejoria_alpha', 'mejoria_beta'])
        .order('entity_id')
        .order('match_id')
        .order('stat_id')
        .range(a, b),
    ),
    api
      .from('stat_value_detail')
      .select('player_id, stat_id, detail')
      .in('stat_id', ['rendimiento_indice', 'potencial_beta'])
      .limit(500),
  ]);

  const momentumByMinute = new Map<number, number[]>();
  for (const r of momentum) {
    if (r.minute !== null && r.boca_value !== null) {
      momentumByMinute.set(r.minute, [...(momentumByMinute.get(r.minute) ?? []), r.boca_value]);
    }
  }
  const playerMatches: LandingData['playerMatches'] = {};
  for (const r of series) {
    if (r.player_id === null || r.match_id === null || r.key === null || r.value === null) continue;
    const byMatch = (playerMatches[String(r.player_id)] ??= {});
    (byMatch[String(r.match_id)] ??= {})[r.key] = r.value;
  }
  const isBoca = (name: string) => name === team.name;
  const known = <T extends { match_date: string | null; home_team: string | null; away_team: string | null }>(
    rows: readonly T[],
  ) =>
    rows.flatMap((r) =>
      r.match_date && r.home_team && r.away_team
        ? [{ ...r, match_date: r.match_date, home_team: r.home_team, away_team: r.away_team }]
        : [],
    );

  return {
    ...common,
    shots: (shots.data ?? []).flatMap((s) =>
      s.match_id === null || s.x === null || s.y === null || s.xg === null
        ? []
        : [
            {
              matchId: s.match_id,
              own: s.boca_shot ?? false,
              player: s.player_name,
              minute: s.minute,
              outcome: s.outcome ?? '',
              bodyPart: s.body_part,
              zone: s.zone,
              xg: s.xg,
              x: s.x,
              y: s.y,
            },
          ],
    ),
    formations: Object.fromEntries(
      (formations.data ?? []).flatMap((f) =>
        f.match_id === null ? [] : [[f.match_id, { own: f.boca_formation, rival: f.opponent_formation }]],
      ),
    ),
    momentum: [...momentumByMinute.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([minute, values]) => ({ minute, value: values.reduce((a, b) => a + b, 0) / values.length })),
    playerMatches,
    leaders: (leaders.data ?? []).flatMap((l) =>
      l.player_name && l.value !== null ? [{ name: l.player_name, team: l.team_name ?? '', value: l.value }] : [],
    ),
    referees: (referees.data ?? []).flatMap((r) =>
      r.referee && r.games !== null
        ? [
            {
              name: r.referee,
              games: r.games,
              yellow: r.yellow_per_game ?? 0,
              red: r.red_per_game ?? 0,
              fouls: r.fouls_per_game ?? 0,
            },
          ]
        : [],
    ),
    // Temporada anterior (liga 2025): un partido por fecha aunque lo traigan dos fuentes.
    previousSeason: seasonPoints(known(previous.data ?? []), isBoca),
    tableEvolution: tableEvolution(games, isBoca),
    leaguePpg: (() => {
      const rows = (table.data ?? []).filter((r) => r.played && r.points !== null);
      const played = rows.reduce((a, r) => a + (r.played ?? 0), 0);
      return played ? rows.reduce((a, r) => a + (r.points ?? 0), 0) / played : null;
    })(),
    situations: (situ.data ?? []).reduce<LandingData['situations']>((acc, r) => {
      if (r.card_id && r.param_value) {
        (acc[r.card_id] ??= []).push({
          param: r.param_value,
          order: r.param_order ?? 0,
          n: r.n ?? 0,
          w: r.w ?? 0,
          d: r.d ?? 0,
          l: r.l ?? 0,
          ppg: r.ppg ?? 0,
        });
      }
      return acc;
    }, {}),
    metricSeries: metric.reduce<LandingData['metricSeries']>((acc, r) => {
      if (r.entity_id !== null && r.match_id !== null && r.stat_id && r.value !== null) {
        ((acc[String(r.entity_id)] ??= {})[String(r.match_id)] ??= {})[r.stat_id] = r.value;
      }
      return acc;
    }, {}),
    projectionDetail: projectionDetailFrom(detail.data ?? []),
    updated: freshness.lastUpdate,
  };
}
