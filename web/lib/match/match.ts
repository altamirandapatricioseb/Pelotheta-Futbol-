// Página de partido: goles, vecinos y estadísticas del partido contra el promedio de la temporada.
// Usa las mismas reglas del catálogo que la Interfaz 2 (`aggregateTeam`): suma, promedio y
// compuestos con suma sobre suma; para un jugador, sus claves base del partido. Con el archivo
// abierto suma la planilla, el puesto de los dos en la tabla y los otros cruces.

import { aggregateTeam, type StatDef, type TeamMatchRow } from '@/lib/stats/catalog';
import type { ResultLike } from '@/lib/stats/team-rows';
import { plain, type StandingRowView, type TeamStanding } from '@/lib/stats/team-standings';
import type { Id } from '@/lib/team-cookie';

export interface ShotEvent {
  minute: number | null;
  outcome: string | null;
  playerName: string | null;
  boca: boolean;
  penalty: boolean;
}

export interface Goal {
  minute: number | null;
  /** null si la fuente da el minuto sin el goleador (Promiedos, Wikipedia). */
  player: string | null;
  /** Gol del equipo elegido (Boca u otro club). */
  boca: boolean;
  penalty: boolean;
}

/** Goles a partir de los remates (los en contra sin nombre quedan como «Rival»). */
export function matchGoals(shots: readonly ShotEvent[]): Goal[] {
  return shots
    .filter((s) => s.outcome === 'goal')
    .map((s) => ({
      minute: s.minute,
      player: s.playerName ?? (s.boca ? 'Boca' : 'Rival'),
      boca: s.boca,
      penalty: s.penalty,
    }))
    .sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0));
}

/** Partido anterior y siguiente del equipo por fecha y hora. */
export function neighbors<I extends Id>(
  matches: readonly { matchId: I; kickoff: string }[],
  matchId: I,
): { prev: I | null; next: I | null } {
  const sorted = matches.toSorted((a, b) => a.kickoff.localeCompare(b.kickoff));
  const i = sorted.findIndex((m) => m.matchId === matchId);
  if (i < 0) return { prev: null, next: null };
  return { prev: sorted[i - 1]?.matchId ?? null, next: sorted[i + 1]?.matchId ?? null };
}

export interface TeamStatLine {
  stat: StatDef;
  value: number | null;
  /** Promedio por partido de la temporada (los porcentajes, suma sobre suma). */
  season: number | null;
  verdict: 'mejor' | 'peor' | 'igual' | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function teamVsSeason(
  match: TeamMatchRow,
  all: readonly TeamMatchRow[],
  stats: readonly StatDef[],
  byId: ReadonlyMap<string, StatDef>,
): TeamStatLine[] {
  return stats.map((stat) => {
    const value = num(aggregateTeam([match], stat, byId));
    const season = num(aggregateTeam(all, stat, byId, { perMatch: true }));
    if (value === null || season === null) return { stat, value, season, verdict: null };
    const diff = value - season;
    const verdict =
      Math.abs(diff) <= 1e-9 * Math.max(1, Math.abs(season))
        ? 'igual'
        : (stat.higherIsBetter ? diff > 0 : diff < 0)
          ? 'mejor'
          : 'peor';
    return { stat, value, season, verdict };
  });
}

/** Valor de una estadística del jugador en un partido, con sus claves base. null = n/d. */
export function playerMatchValue(
  keys: Readonly<Record<string, number>>,
  stat: StatDef,
  byId: ReadonlyMap<string, StatDef>,
): number | null {
  const row: TeamMatchRow = {
    matchId: 0,
    date: '',
    competitionCode: '',
    competitionName: '',
    opponent: '',
    home: false,
    goalsFor: 0,
    goalsAgainst: 0,
    referee: null,
    venue: null,
    stats: { ...keys },
  };
  return num(aggregateTeam([row], stat, byId));
}

/** Fila de la planilla del partido: lo del equipo elegido y lo del rival. */
export interface SheetLine {
  label: string;
  own: number | null;
  rival: number | null;
}

const SHEET = [
  ['Amarillas', 'yellow'],
  ['Rojas', 'red'],
  ['Faltas', 'fouls'],
  ['Lesionados', 'injured'],
  ['Suspendidos', 'suspended'],
] as const;

/** Planilla de `league_result` desde el equipo elegido: solo las filas que la fuente trae. */
export function sheetLines(r: ResultLike, home: boolean): SheetLine[] {
  return SHEET.flatMap(([label, key]) => {
    const h = r[`${key}_home`] ?? null;
    const a = r[`${key}_away`] ?? null;
    return h === null && a === null ? [] : [{ label, own: home ? h : a, rival: home ? a : h }];
  });
}

/** Otro partido entre los dos; `id` es el de su ficha (null si no tiene una en la web). */
export interface CrossMatch {
  id: string | null;
  date: string;
  home: string;
  away: string;
  homeGoals: number | null;
  awayGoals: number | null;
}

/** Los otros partidos entre los dos equipos del partido, del más nuevo al más viejo. */
export function crossMatches(results: readonly ResultLike[], match: ResultLike, linkable: boolean): CrossMatch[] {
  const pair = new Set([plain(match.home_team), plain(match.away_team)]);
  return results
    .filter(
      (r) =>
        r !== match &&
        !(r.ext_id && r.ext_id === match.ext_id) &&
        pair.has(plain(r.home_team)) &&
        pair.has(plain(r.away_team)) &&
        plain(r.home_team) !== plain(r.away_team),
    )
    .toSorted((a, b) => b.match_date.localeCompare(a.match_date))
    .map((r) => ({
      id: linkable ? (r.ext_id ?? null) : null,
      date: r.match_date,
      home: r.home_team,
      away: r.away_team,
      homeGoals: r.home_goals,
      awayGoals: r.away_goals,
    }));
}

/**
 * Puesto de los dos en la tabla de la liga del club: la primera (la anual va primero) donde están
 * los dos o, si el rival es de otra liga, la primera donde está el club. Promedios no cuenta.
 */
export function tablePositions(
  tables: readonly TeamStanding[],
  rival: string,
): { table: string; rows: StandingRowView[] } | null {
  const isRival = (r: StandingRowView) => plain(r.team_name) === plain(rival);
  const usable = tables.filter((t) => !plain(t.name).startsWith('promedios') && t.rows.some((r) => r.mine));
  const t = usable.find((x) => x.rows.some(isRival)) ?? usable[0];
  return t ? { table: t.name, rows: t.rows.filter((r) => r.mine || isRival(r)) } : null;
}
