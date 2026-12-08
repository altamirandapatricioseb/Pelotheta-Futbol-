// Gráficos de cualquier club desde el archivo abierto (Parquet): las piezas de la landing que no salen de
// los partidos del club. Funciones puras; la lectura está en lib/data/archive/landing.ts.

import type { Shot } from '@/lib/data/landing';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import { annualTable, type StandingLike } from '@/lib/stats/standings';
import { tournamentOf } from '@/lib/stats/team-rows';
import type { Id } from '@/lib/team-cookie';

export interface SituationRow {
  param: string;
  order: number;
  n: number;
  w: number;
  d: number;
  l: number;
  ppg: number;
}
/** Filas de las tarjetas de Situaciones que usan los gráficos 14 y 66: {tarjeta: filas}. */
export type Situations = Record<string, SituationRow[]>;

export interface RefereeRow {
  name: string;
  games: number;
  yellow: number;
  red: number | null;
  fouls: number | null;
}

/** {jugador: {partido: {minutes, starts, goals, assists, rating}}}. */
export type PlayerMatches = Record<string, Record<string, Record<string, number>>>;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (v: number | null, digits: number) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

type Side = 'home' | 'away';
type Count = number | null | undefined;
export type RefereeResult = { referee?: string | null } & Partial<
  Record<`${'yellow' | 'red' | 'fouls'}_${Side}`, Count>
>;

/** Árbitros de la liga con `minGames` partidos o más: tarjetas y faltas de los dos equipos por partido
 * (como `api.referee_stats` de Boca). Sin amarillas cargadas el árbitro no entra. */
export function refereeRows(rows: readonly RefereeResult[], minGames = 5): RefereeRow[] {
  const byReferee = new Map<string, RefereeResult[]>();
  for (const r of rows) if (r.referee) byReferee.set(r.referee, [...(byReferee.get(r.referee) ?? []), r]);
  return [...byReferee].flatMap(([name, games]) => {
    const both = (k: 'yellow' | 'red' | 'fouls') =>
      mean(
        games.flatMap((g) => {
          const h = g[`${k}_home`];
          const a = g[`${k}_away`];
          return h === null || h === undefined || a === null || a === undefined ? [] : [h + a];
        }),
      );
    const yellow = round(both('yellow'), 2);
    return games.length < minGames || yellow === null
      ? []
      : [{ name, games: games.length, yellow, red: round(both('red'), 2), fouls: round(both('fouls'), 1) }];
  });
}

/** Puntos por partido promedio de la tabla anual de una liga (filas de una sola liga); null sin tabla. */
export function leaguePpg(rows: readonly StandingLike[]): number | null {
  const table = (annualTable(rows) ?? []).filter((r) => r.played && r.points !== null);
  const played = table.reduce((a, r) => a + (r.played ?? 0), 0);
  return played ? table.reduce((a, r) => a + (r.points ?? 0), 0) / played : null;
}

export interface LeaderRow {
  stat: string;
  rank: number | null;
  player_name: string;
  team_name: string | null;
  value: number | null;
}

/** Goleadores de la liga (15). Promiedos escribe algunos clubes con un código (`ihc`): si el nombre no es
 * un club de la liga, sale del plantel donde figura el jugador; si no se sabe, queda sin club. */
export function leadersFrom(
  rows: readonly LeaderRow[],
  clubs: readonly string[],
  squads: readonly { player_name: string; team_name: string }[],
): { name: string; team: string; value: number }[] {
  const known = new Set(clubs.map(fold));
  const teamsOf = new Map<string, Set<string>>();
  for (const p of squads)
    teamsOf.set(fold(p.player_name), (teamsOf.get(fold(p.player_name)) ?? new Set()).add(p.team_name));
  return rows
    .filter((r): r is LeaderRow & { value: number } => r.stat === 'goles' && r.value !== null)
    .toSorted((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
    .slice(0, 15)
    .map((r) => {
      const found = [...(teamsOf.get(fold(r.player_name)) ?? [])];
      const team = r.team_name && known.has(fold(r.team_name)) ? r.team_name : found.length === 1 ? found[0] : '';
      return { name: r.player_name, team: team ?? '', value: r.value };
    });
}

/** Goleadores de la liga (15) sumando las planillas de todos sus partidos: en las ligas con planilla dan lo
 * mismo que `league_leader` cuando está al día (Série A) y lo corrigen cuando quedó viejo (Uruguay). */
export function scorersFrom(
  lines: readonly { player_key: string; player_name: string; team_name: string; goals?: number | null }[],
): { name: string; team: string; value: number }[] {
  const acc = new Map<string, { name: string; team: string; value: number }>();
  for (const l of lines) {
    const key = `${l.player_key}|${l.team_name}`;
    const row = acc.get(key) ?? { name: l.player_name, team: l.team_name, value: 0 };
    row.value += l.goals ?? 0;
    acc.set(key, row);
  }
  return [...acc.values()]
    .filter((r) => r.value > 0)
    .toSorted((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'es'))
    .slice(0, 15);
}

const MATCH_KEYS = ['minutes', 'starts', 'rating', 'goals', 'assists'];

/** Valores por jugador y partido (claves de Boca) desde las filas de la tabla maestra (`clubLines`): solo
 * partidos del club que el jugador jugó, cruzados por fecha (cada fuente tiene su id de partido). */
export function playerMatchesFrom(
  lines: readonly { playerId: Id; date: string | null; stats: Readonly<Record<string, number>> }[],
  matches: readonly TeamMatchRow[],
): PlayerMatches {
  const byDate = new Map(matches.map((m) => [m.date, String(m.matchId)]));
  const out: PlayerMatches = {};
  for (const l of lines) {
    const match = l.date === null ? undefined : byDate.get(l.date);
    if (!match || !l.stats.minutes) continue;
    const values = ((out[String(l.playerId)] ??= {})[match] ??= {});
    for (const k of MATCH_KEYS) if (l.stats[k] !== undefined) values[k] = l.stats[k];
  }
  return out;
}

// Las tarjetas de Situaciones que dibujan los gráficos 14 (s132) y 66 (s006 a s011).
const CARDS = ['s132', 's006', 's007', 's008', 's009', 's010', 's011'];

/** Filas de esas tarjetas, recortadas a lo que usan los gráficos. */
export function situationCards(rows: ReadonlyMap<string, readonly SituationRow[]>): Situations {
  return Object.fromEntries(
    CARDS.flatMap((card) => {
      const list = rows.get(card);
      return list?.length
        ? [[card, list.map(({ param, order, n, w, d, l, ppg }) => ({ param, order, n, w, d, l, ppg }))]]
        : [];
    }),
  );
}

/** Partido de liga con marcador (`league_result`), de Supabase o del archivo. */
export interface LeagueGame {
  match_date: string;
  stage?: string | null;
  home_team: string;
  away_team: string;
  home_goals: number | null;
  away_goals: number | null;
  source?: string | null;
}
type Played = LeagueGame & { home_goals: number; away_goals: number };

/** Partidos con marcador, uno por club y fecha, por fecha. Primero la fuente con más partidos; de las otras
 * entra lo que le falta solo si nombra clubes que ella conoce (otra grafía sería un club de más). */
function playedGames(rows: readonly LeagueGame[]): Played[] {
  const bySource = new Map<string, number>();
  for (const r of rows) bySource.set(r.source ?? '', (bySource.get(r.source ?? '') ?? 0) + 1);
  const main = [...bySource].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const played = rows.filter((r): r is Played => r.home_goals !== null && r.away_goals !== null);
  const known = new Set(
    played.filter((r) => (r.source ?? '') === main).flatMap((r) => [fold(r.home_team), fold(r.away_team)]),
  );
  const seen = new Set<string>();
  return played
    .toSorted((a, b) => Number((b.source ?? '') === main) - Number((a.source ?? '') === main))
    .filter((r) => {
      const keys = [r.home_team, r.away_team].map((t) => `${r.match_date}|${fold(t)}`);
      const ok =
        keys.every((k) => !seen.has(k)) &&
        ((r.source ?? '') === main || (known.has(fold(r.home_team)) && known.has(fold(r.away_team))));
      if (ok) for (const k of keys) seen.add(k);
      return ok;
    })
    .toSorted((a, b) => a.match_date.localeCompare(b.match_date));
}

const pointsOf = (gf: number, ga: number) => (gf > ga ? 3 : gf === ga ? 1 : 0);

/** Puntos del club en cada partido de una temporada de liga (gráfico 76): uno por fecha. */
export function seasonPoints(
  rows: readonly LeagueGame[],
  isMine: (team: string) => boolean,
): { date: string; points: number }[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.home_goals !== null && r.away_goals !== null && (isMine(r.home_team) || isMine(r.away_team)))
    .toSorted((a, b) => a.match_date.localeCompare(b.match_date))
    .flatMap((r) => {
      if (seen.has(r.match_date)) return [];
      seen.add(r.match_date);
      const home = isMine(r.home_team);
      const gf = (home ? r.home_goals : r.away_goals) ?? 0;
      const ga = (home ? r.away_goals : r.home_goals) ?? 0;
      return [{ date: r.match_date, points: pointsOf(gf, ga) }];
    });
}

export interface TablePoint {
  date: string;
  position: number;
  teams: number;
}

/**
 * Posición del club en la tabla después de cada partido suyo (gráfico 3), con los resultados de toda la
 * liga: el torneo del último partido del club que lo nombra (Apertura, Clausura) o toda la temporada en las
 * ligas de un torneo. Orden: puntos, diferencia de gol, goles a favor y nombre.
 * shortcut: una sola tabla con todos los clubes; en las ligas por zonas es la general, no la de la zona.
 */
export function tableEvolution(rows: readonly LeagueGame[], isMine: (team: string) => boolean): TablePoint[] {
  const games = playedGames(rows);
  const current =
    games
      .filter((g) => isMine(g.home_team) || isMine(g.away_team))
      .map((g) => tournamentOf(g.stage ?? null))
      .findLast((t) => t !== null) ?? null;
  const inTournament = current === null ? games : games.filter((g) => tournamentOf(g.stage ?? null) === current);
  const table = new Map<string, { pts: number; gd: number; gf: number }>();
  for (const g of inTournament) for (const t of [g.home_team, g.away_team]) table.set(t, { pts: 0, gd: 0, gf: 0 });
  const out: TablePoint[] = [];
  for (const [i, g] of inTournament.entries()) {
    for (const [team, gf, ga] of [
      [g.home_team, g.home_goals, g.away_goals],
      [g.away_team, g.away_goals, g.home_goals],
    ] as const) {
      const row = table.get(team) ?? { pts: 0, gd: 0, gf: 0 };
      table.set(team, { pts: row.pts + pointsOf(gf, ga), gd: row.gd + gf - ga, gf: row.gf + gf });
    }
    // La posición se toma al cerrar el día, con todos los partidos de esa fecha.
    const closesDay = inTournament[i + 1]?.match_date !== g.match_date;
    const playedToday = inTournament.some(
      (o) => o.match_date === g.match_date && (isMine(o.home_team) || isMine(o.away_team)),
    );
    if (!closesDay || !playedToday) continue;
    const order = [...table].toSorted(
      ([an, a], [bn, b]) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || an.localeCompare(bn, 'es'),
    );
    out.push({ date: g.match_date, position: order.findIndex(([n]) => isMine(n)) + 1, teams: table.size });
  }
  return out;
}

export type ProjectionDetail = Record<string, { components: Record<string, number>; parts: Record<string, number> }>;

/** Componentes del índice (gráfico 81) y partes del Potencial β (gráfico 82) por jugador, desde el
 * detalle de cada valor (`{componentes}` o `{partes}`; objeto de Supabase o texto JSON del archivo). */
export function projectionDetailFrom(
  rows: readonly { player_id: Id | null; stat_id: string | null; detail?: unknown }[],
): ProjectionDetail {
  const numbers = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'))
      : {};
  const out: ProjectionDetail = {};
  for (const r of rows) {
    let detail = r.detail;
    if (typeof detail === 'string') {
      try {
        detail = JSON.parse(detail);
      } catch {
        continue;
      }
    }
    if (r.player_id === null || !detail || typeof detail !== 'object' || Array.isArray(detail)) continue;
    const parsed = detail as Record<string, unknown>;
    const entry = (out[String(r.player_id)] ??= { components: {}, parts: {} });
    if (r.stat_id === 'rendimiento_indice') entry.components = numbers(parsed.componentes);
    if (r.stat_id === 'potencial_beta') entry.parts = numbers(parsed.partes);
  }
  return out;
}

const DAY_MS = 86_400_000;
/** Partido del club en esa fecha o a un día (el crudo privado fecha en UTC: un partido de noche cae al otro día). */
function nearMatch(byDate: ReadonlyMap<string, TeamMatchRow>, date: string): TeamMatchRow | undefined {
  const t = Date.parse(date);
  if (Number.isNaN(t)) return undefined;
  return [0, -1, 1].map((o) => byDate.get(new Date(t + o * DAY_MS).toISOString().slice(0, 10))).find(Boolean);
}

/** Partido de un club en un cruce de `league_match_*` (fecha, local y visitante): su id y si fue local. */
function matchFinder(matches: readonly TeamMatchRow[], isMine: (team: string) => boolean) {
  const byDate = new Map(matches.map((m) => [m.date, m]));
  return (r: { match_date: string; home_team: string; away_team: string }) => {
    const home = isMine(r.home_team);
    if (!home && !isMine(r.away_team)) return null;
    const m = nearMatch(byDate, r.match_date);
    return m ? { match: m, home } : null;
  };
}

/** Momentum promedio por minuto desde el club (gráfico 87): la fuente da positivo cuando domina el local. */
export function momentumFrom(
  rows: readonly {
    match_date: string;
    home_team: string;
    away_team: string;
    minute: number | null;
    value: number | null;
  }[],
  matches: readonly TeamMatchRow[],
  isMine: (team: string) => boolean,
): { minute: number; value: number }[] {
  const find = matchFinder(matches, isMine);
  const byMinute = new Map<number, number[]>();
  for (const r of rows) {
    const hit = find(r);
    if (!hit || r.minute === null || r.value === null) continue;
    byMinute.set(r.minute, [...(byMinute.get(r.minute) ?? []), hit.home ? r.value : -r.value]);
  }
  return [...byMinute]
    .toSorted((a, b) => a[0] - b[0])
    .map(([minute, values]) => ({ minute, value: values.reduce((a, b) => a + b, 0) / values.length }));
}

/** Remates de los partidos del club (gráfico 19) con las coordenadas del mapa de Boca: la fuente da x e y
 * de 0 a 100 atacando hacia x = 100; el mapa usa la distancia al arco en medias canchas y el ancho de 0 a 1. */
export function shotsFrom(
  rows: readonly {
    match_date: string;
    home_team: string;
    away_team: string;
    team: string;
    player_name: string | null;
    minute: number | null;
    x: number | null;
    y: number | null;
    xg: number | null;
    outcome: string | null;
    body_part?: string | null;
  }[],
  matches: readonly TeamMatchRow[],
  isMine: (team: string) => boolean,
): Shot[] {
  const find = matchFinder(matches, isMine);
  return rows.flatMap((r) => {
    const hit = find(r);
    if (!hit || r.x === null || r.y === null || r.xg === null) return [];
    return [
      {
        matchId: hit.match.matchId,
        own: isMine(r.team),
        player: r.player_name,
        minute: r.minute,
        outcome: r.outcome ?? '',
        bodyPart: r.body_part ?? null,
        zone: null,
        xg: r.xg,
        x: (100 - r.x) / 50,
        y: r.y / 100,
      },
    ];
  });
}

/** Formación propia y del rival por partido (gráficos 85 y 86) desde la ficha (`league_match_info`). */
export function formationsFrom(
  rows: readonly { ext_id: string; home_formation?: string | null; away_formation?: string | null }[],
  matches: readonly TeamMatchRow[],
): Record<string, { own: string | null; rival: string | null }> {
  const byId = new Map(rows.map((r) => [r.ext_id, r]));
  return Object.fromEntries(
    matches.flatMap((m) => {
      const r = byId.get(String(m.matchId));
      if (!r || (!r.home_formation && !r.away_formation)) return [];
      const [own, rival] = m.home ? [r.home_formation, r.away_formation] : [r.away_formation, r.home_formation];
      return [[String(m.matchId), { own: own ?? null, rival: rival ?? null }]];
    }),
  );
}

/** Serie por partido de las métricas propias (gráfico 80): {jugador: {partido: {métrica: valor}}}. */
export function metricSeriesFrom(
  rows: readonly { player_id: string; match_date: string; stat_id: string; value: number | null }[],
  matches: readonly TeamMatchRow[],
): PlayerMatches {
  const byDate = new Map(matches.map((m) => [m.date, m]));
  const out: PlayerMatches = {};
  for (const r of rows) {
    const match = nearMatch(byDate, r.match_date);
    if (match && r.value !== null) ((out[r.player_id] ??= {})[String(match.matchId)] ??= {})[r.stat_id] = r.value;
  }
  return out;
}
