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
  /** null si la fuente da el minuto sin el goleador (Wikipedia). */
  player: string | null;
  /** Gol del equipo elegido (Boca u otro club). */
  boca: boolean;
  penalty: boolean;
  /** Quien dio el pase (Promiedos); null si la fuente no lo dice. */
  assist?: string | null;
  ownGoal?: boolean;
}

/** Goles a partir de los remates (los en contra sin nombre quedan con el nombre del equipo o «Rival»). */
export function matchGoals(shots: readonly ShotEvent[], teamName: string): Goal[] {
  return shots
    .filter((s) => s.outcome === 'goal')
    .map((s) => ({
      minute: s.minute,
      player: s.playerName ?? (s.boca ? teamName : 'Rival'),
      boca: s.boca,
      penalty: s.penalty,
    }))
    .sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0));
}

/** Evento del partido de `league_match_event` (Promiedos). */
export interface MatchEvent {
  /** Equipo del jugador del evento; en el gol en contra, el de quien la metió en su arco (Promiedos). */
  team: string | null;
  minute: number | null;
  added: number | null;
  period: number | null;
  kind: string;
  player: string | null;
  /** Asistente en el gol; el que sale en el cambio. */
  other: string | null;
}

/** Tarjeta, cambio, VAR, palo o penal errado, con su minuto. */
export interface Incident {
  minute: number | null;
  added: number | null;
  kind: string;
  /** Del equipo elegido. */
  own: boolean;
  player: string | null;
  other: string | null;
}

export const INCIDENT_LABELS: Record<string, string> = {
  amarilla: 'Amarilla',
  segunda_amarilla: 'Doble amarilla',
  roja: 'Roja',
  cambio: 'Cambio',
  var_anulado: 'Gol anulado por el VAR',
  palo: 'Palo',
  penal_errado: 'Penal errado',
};
const GOAL_KINDS = new Set(['gol', 'gol_en_contra', 'penal']);

// Orden de juego: tiempo, minuto y descuento (los eventos sin tiempo van por minuto).
const byTime = (a: MatchEvent, b: MatchEvent) =>
  (a.period ?? 0) - (b.period ?? 0) || (a.minute ?? 0) - (b.minute ?? 0) || (a.added ?? 0) - (b.added ?? 0);

/** Goles con goleador, asistente y penal desde los eventos; los de la tanda de penales no cuentan. */
export function eventGoals(events: readonly MatchEvent[], own: (team: string | null) => boolean): Goal[] {
  return events
    .filter((e) => GOAL_KINDS.has(e.kind) && e.period !== 5)
    .toSorted(byTime)
    .map((e) => ({
      minute: e.minute,
      player: e.player,
      // El gol en contra viene con el equipo del que lo hizo: se le suma al otro.
      boca: e.kind === 'gol_en_contra' ? e.team !== null && !own(e.team) : own(e.team),
      penalty: e.kind === 'penal',
      assist: e.kind === 'gol' ? e.other : null,
      ownGoal: e.kind === 'gol_en_contra',
    }));
}

/** Tarjetas, cambios, VAR, palos y penales errados de los dos, en orden de juego. */
export function eventIncidents(events: readonly MatchEvent[], own: (team: string | null) => boolean): Incident[] {
  return events
    .filter((e) => e.kind in INCIDENT_LABELS && e.period !== 5)
    .toSorted(byTime)
    .map((e) => ({
      minute: e.minute,
      added: e.added,
      kind: e.kind,
      own: own(e.team),
      player: e.player,
      other: e.kind === 'cambio' ? e.other : null,
    }));
}

/**
 * Remate de `league_match_shot` (0..100, el que remata ataca hacia x=100) en la escala del mapa de
 * StrikerAPI: x = distancia al arco en fracción de media cancha, y = ancho de 0 a 1.
 */
export const shotPoint = (x: number, y: number) => ({ x: (100 - x) / 50, y: y / 100 });

/** Momentum desde el equipo elegido: la fuente da positivo cuando domina el local. */
export function sideMomentum(
  rows: readonly { minute: number | null; value: number | null }[],
  home: boolean,
): { minute: number; value: number }[] {
  return rows
    .flatMap((r) =>
      r.minute === null || r.value === null ? [] : [{ minute: r.minute, value: home ? r.value : -r.value }],
    )
    .toSorted((a, b) => a.minute - b.minute);
}

/**
 * Busca a un jugador por nombre entre otros de otra fuente: igual sin tildes ni mayúsculas o, si no,
 * el único con el mismo apellido (Bzzoiro escribe «L. Paredes», Promiedos «Leandro Paredes»).
 */
export function sameName<T>(name: string, rows: readonly T[], nameOf: (r: T) => string): T | undefined {
  const key = plain(name);
  const exact = rows.find((r) => plain(nameOf(r)) === key);
  if (exact) return exact;
  const last = (s: string) => plain(s).split(/\s+/).at(-1) ?? '';
  const same = rows.filter((r) => last(nameOf(r)) === last(name));
  return same.length === 1 ? same[0] : undefined;
}

/**
 * Previa del predictor para el partido: backtest del mismo día (±1 por el huso de cada fuente) y, si hay
 * más de uno, el que tiene al rival.
 */
export function pickPrediction<P extends { kind: string; date: string | null; home: string; away: string }>(
  predictions: readonly P[],
  date: string,
  opponent: string,
): P | undefined {
  const day = Date.parse(date);
  const near = predictions.filter(
    (p) => p.kind === 'backtest' && p.date !== null && Math.abs(Date.parse(p.date) - day) <= 86_400_000,
  );
  const rival = plain(opponent);
  return near.find((p) => plain(p.home) === rival || plain(p.away) === rival) ?? near[0];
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

/** Planilla de `league_result` desde el equipo elegido: todas las filas, null (n/d) si la fuente no la trae. */
export function sheetLines(r: ResultLike, home: boolean): SheetLine[] {
  return SHEET.map(([label, key]) => {
    const h = r[`${key}_home`] ?? null;
    const a = r[`${key}_away`] ?? null;
    return { label, own: home ? h : a, rival: home ? a : h };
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
