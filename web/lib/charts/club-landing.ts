// Gráficos de cualquier club desde el archivo abierto (Parquet): las piezas de la landing que no salen de
// los partidos del club. Funciones puras; la lectura está en lib/data/archive/landing.ts.

import type { TeamMatchRow } from '@/lib/stats/catalog';
import { annualTable, type StandingLike } from '@/lib/stats/standings';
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
