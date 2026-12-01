// Jugadores de cualquier club desde el archivo abierto: las filas por jugador y partido (crudo de
// Bzzoiro o ScoutingStats, planillas de Promiedos, perfiles de temporada) se traducen a las claves
// internas de Boca (`arg1` del catálogo) y se agregan con las reglas de `sql/player_master.sql`, así
// la tabla maestra, la ficha, el desglose y Comparar reciben la misma forma que con Boca.

import type { BreakdownPoint } from '@/lib/compare/breakdown';
import { periodMatchIds, searchable as plain, type LeaguePlayer, type Period } from '@/lib/compare/compare';
import { aggregateRows, type PlayerRow, type StatDef, type TeamMatchRow } from '@/lib/stats/catalog';
import { toId, type Id } from '@/lib/team-cookie';

/** Un jugador en un partido del club (o, con `date` null, el total de temporada de un perfil). */
export interface PlayerLine {
  playerId: Id;
  name: string;
  /** Arquero, Defensor, Mediocampista o Delantero. */
  position: string | null;
  age: number | null;
  /** Cada fuente tiene su id de partido: el partido del club se reconoce por la fecha. */
  date: string | null;
  competitionCode: string;
  started: boolean | null;
  /** Claves internas (`minutes`, `goals`, `xg`, `tackles_won`…). */
  stats: Record<string, number>;
}

/** Fila cruda del dataset privado (Bzzoiro o ScoutingStats, mismos nombres de campo). */
export interface RawRow {
  date: string;
  competitionCode: string;
  playerId: Id;
  name: string;
  /** G, D, M o F. */
  position: string | null;
  raw: Record<string, number>;
}

/** Planilla pública de Promiedos (`league_player_line`): lo que pasó con cada convocado. */
export interface SheetRow {
  date: string;
  competitionCode: string;
  playerKey: string;
  name: string;
  position: string | null;
  age: number | null;
  started: boolean;
  minutes: number;
  goals: number;
  /** null: la planilla de esa liga no informa asistencias (Primera B, Federal A). */
  assists: number | null;
  yellow: number;
  red: number;
}

/** Perfil de temporada (`league_player_profile`): promedio cada 90 de los campos de Bzzoiro. */
export interface ProfileRow {
  competitionCode: string;
  playerId: Id;
  name: string;
  team: string;
  position: string | null;
  minutes: number;
  matches: number;
  /** Campo de Bzzoiro (`expected_goals`…) → promedio cada 90. */
  per90: Record<string, number>;
}

// Campo de Bzzoiro → clave interna: las tablas de sources/bzzoiro.py (STATSHUB_KEYS y STAT_KEYS) y de
// pipeline/projection_data.py (LEAGUE_KEYS). `total_tackle` va a dos claves, como en la carga de Boca;
// `good_high_claim` es el nombre que usa pipeline/league_players.py para `high_claims`.
const RAW_KEYS: readonly (readonly [string, string])[] = [
  ['minutes_played', 'minutes'],
  ['goals', 'goals'],
  ['goal_assist', 'assists'],
  ['total_shots', 'shots_total'],
  ['shots_on_target', 'shots_on_target'],
  ['fouls', 'fouls_committed'],
  ['rating', 'rating'],
  ['saves', 'saves'],
  ['goals_conceded', 'goals_conceded'],
  ['total_cross', 'crosses'],
  ['accurate_cross', 'crosses_accurate'],
  ['challenge_lost', 'dribbled_past'],
  ['duel_won', 'duels_won'],
  ['duel_lost', 'duels_lost'],
  ['interception', 'interceptions'],
  ['total_tackle', 'tackles'],
  ['total_tackle', 'tackles_attempted'],
  ['key_pass', 'key_passes'],
  ['big_chance_created', 'big_chances_created'],
  ['blocked_scoring_attempt', 'shots_blocked'],
  ['total_long_balls', 'long_balls'],
  ['accurate_long_balls', 'long_balls_accurate'],
  ['total_pass', 'passes'],
  ['accurate_pass', 'passes_accurate'],
  ['hit_woodwork', 'woodwork'],
  ['total_contest', 'dribbles_attempted'],
  ['won_contest', 'dribbles_successful'],
  ['won_tackle', 'tackles_won'],
  ['ball_recovery', 'recoveries'],
  ['outfielder_block', 'blocks'],
  ['aerial_won', 'aerials_won'],
  ['aerial_lost', 'aerials_lost'],
  ['total_clearance', 'clearances'],
  ['clearance_off_line', 'clearances_off_line'],
  ['last_man_tackle', 'last_man_tackles'],
  ['punches', 'punches'],
  ['high_claims', 'high_claims'],
  ['good_high_claim', 'high_claims'],
  ['total_keeper_sweeper', 'sweeper_actions'],
  ['accurate_keeper_sweeper', 'sweeper_actions_accurate'],
  ['saved_shots_from_inside_the_box', 'saves_inside_box'],
  ['goals_prevented', 'goals_prevented'],
  ['error_lead_to_a_goal', 'errors_to_goal'],
  ['error_lead_to_a_shot', 'errors_to_shot'],
  ['progressive_ball_carries_count', 'progressive_carries'],
  ['ball_carries_count', 'carries'],
  ['total_ball_carries_distance', 'carry_distance_m'],
  ['total_progressive_ball_carries_distance', 'progressive_carry_distance_m'],
  ['total_progression', 'progression_m'],
  ['total_opposition_half_passes', 'opp_half_passes'],
  ['accurate_opposition_half_passes', 'opp_half_passes_accurate'],
  ['unsuccessful_touch', 'miscontrols'],
  ['big_chance_missed', 'big_chances_missed'],
  ['expected_goals_on_target', 'xgot'],
  ['expected_goals', 'xg'],
  ['expected_assists', 'xa'],
  ['possession_lost', 'possession_lost'],
  ['dispossessed', 'dispossessed'],
  ['touches', 'touches'],
];
const SOURCE_KEYS = new Set(RAW_KEYS.map(([, key]) => key));
// Como en sql/player_match_value.sql: no son conteos (un 0 sería falso) o ya se resuelven aparte.
const NOT_FILLED = new Set(['rating', 'pass_accuracy_pct', 'goals_prevented', 'saves', 'minutes']);
const SHEET_KEYS = new Set(['minutes', 'appearances', 'goals']);
const LINE_OF: Record<string, string> = { G: 'Arquero', D: 'Defensor', M: 'Mediocampista', F: 'Delantero' };
// Bzzoiro trae la letra; ScoutingStats puede traer la línea ya escrita.
const lineName = (raw: string | null): string | undefined =>
  raw === null ? undefined : (LINE_OF[raw] ?? (Object.values(LINE_OF).includes(raw) ? raw : undefined));

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Campos de la fuente traducidos a claves internas (sin derivadas). */
export function sourceStats(raw: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [field, key] of RAW_KEYS) {
    const v = raw[field];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** Lo que el club hizo en el partido: goles y estadísticas de equipo (`league_team_match`). */
export type TeamSide = Pick<TeamMatchRow, 'goalsFor' | 'goalsAgainst' | 'stats'>;

/**
 * Claves internas de un jugador en un partido: el crudo de la fuente, lo de la planilla (titular,
 * minutos, goles, tarjetas) y lo que sale del partido del club. Sin minutos de entrada y salida, lo
 * que pasó «con él en cancha» solo se sabe si jugó el partido completo.
 */
export function matchStats(
  raw: Readonly<Record<string, number>> | null,
  sheet: SheetRow | null,
  team: TeamSide | null,
  keeper: boolean,
): Record<string, number> {
  const out = raw ? sourceStats(raw) : {};
  if (sheet) {
    const started = sheet.started ? 1 : 0;
    if (sheet.assists !== null) out.assists = sheet.assists;
    Object.assign(out, {
      minutes: sheet.minutes,
      goals: sheet.goals,
      yellow_cards: sheet.yellow,
      red_cards: sheet.red,
      starts: started,
      benched: 1 - started,
      sub_ins: !sheet.started && sheet.minutes > 0 ? 1 : 0,
      minutes_sub: sheet.started ? 0 : sheet.minutes,
      complete_matches: sheet.started && sheet.minutes >= 90 ? 1 : 0,
      subbed_off: sheet.started && sheet.minutes < 90 && sheet.red === 0 ? 1 : 0,
    });
  }
  const minutes = out.minutes ?? 0;
  out.appearances = minutes > 0 ? 1 : 0;
  if (out.goals !== undefined && out.assists !== undefined) {
    out.goal_contributions = out.goals + out.assists;
    if (sheet) out.goal_contributions_sub = sheet.started ? 0 : out.goal_contributions;
  }
  if (out.duels_won !== undefined && out.duels_lost !== undefined) out.duels_total = out.duels_won + out.duels_lost;
  if (out.aerials_won !== undefined && out.aerials_lost !== undefined) {
    out.aerials_total = out.aerials_won + out.aerials_lost;
  }
  const complete = sheet ? sheet.started && sheet.minutes >= 90 : minutes >= 90;
  if (complete) {
    const against = team?.goalsAgainst ?? out.goals_conceded;
    if (against !== undefined) {
      out.goals_conceded = against;
      out.clean_sheets = against === 0 ? 1 : 0;
    }
    if (team) {
      out.team_goals_on = team.goalsFor;
      out.team_goals_against_on = team.goalsAgainst;
      const faced = team.stats.shots_on_target_against;
      if (keeper && faced !== undefined) out.shots_on_target_faced = faced;
    }
  }
  return out;
}

/**
 * Relleno con 0 (sql/player_match_value.sql): si la fuente publicó una clave en un partido para algún
 * jugador del club, quien jugó ese partido y no la tiene, tiene 0 (las fuentes omiten los ceros).
 */
export function zeroFill(lines: readonly PlayerLine[]): PlayerLine[] {
  const keys = new Map<string, Set<string>>();
  for (const l of lines) {
    if (l.date === null) continue;
    const set = keys.get(l.date) ?? new Set<string>();
    for (const k of Object.keys(l.stats)) if (SOURCE_KEYS.has(k) && !NOT_FILLED.has(k)) set.add(k);
    keys.set(l.date, set);
  }
  return lines.map((l) => {
    if (l.date === null || !l.stats.appearances) return l;
    const zeros = Object.fromEntries([...(keys.get(l.date) ?? [])].map((k) => [k, 0]));
    return { ...l, stats: { ...zeros, ...l.stats } };
  });
}

// Del perfil, lo que no es un conteo (los xG y los goles evitados) no se redondea.
const NOT_COUNT = new Set(['expected_goals', 'expected_assists', 'goals_prevented']);

/**
 * Total de temporada de un perfil (promedio cada 90 × minutos / 90) como una sola fila. El promedio viene
 * con dos decimales: los conteos se redondean (5,03 goles son 5).
 */
export function profileLine(p: ProfileRow): PlayerLine {
  const raw = Object.fromEntries(
    Object.entries(p.per90).map(([k, v]) => {
      const total = (v * p.minutes) / 90;
      return [k, NOT_COUNT.has(k) ? total : Math.round(total)];
    }),
  );
  return {
    playerId: p.playerId,
    name: p.name,
    position: p.position,
    age: null,
    date: null,
    competitionCode: p.competitionCode,
    started: null,
    stats: { ...sourceStats(raw), minutes: p.minutes, appearances: p.matches },
  };
}

/**
 * Todas las filas de los jugadores de un club, uniendo las fuentes:
 * - el crudo privado (si la web tiene el token) manda en los partidos que cubre; la planilla le suma
 *   titular, tarjetas y edad (mismo día y mismo nombre) y los suplentes que no entraron;
 * - la planilla pública cubre el resto de los partidos;
 * - el perfil de temporada cubre las competiciones sin crudo: completo donde no hay planilla (la Liga
 *   Profesional) y solo con lo que la planilla no tiene donde sí la hay.
 * Un mismo jugador queda con un id: el de Bzzoiro si su nombre aparece en el crudo o en un perfil.
 */
const prevDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function clubLines(
  src: { raw: readonly RawRow[]; sheets: readonly SheetRow[]; profiles: readonly ProfileRow[] },
  teamByDate: ReadonlyMap<string, TeamSide>,
): PlayerLine[] {
  // Bzzoiro fecha en UTC y Promiedos en hora argentina: un partido nocturno cae un día después en el crudo.
  const raws = src.raw.map((r) => {
    const before = prevDay(r.date);
    return !teamByDate.has(r.date) && teamByDate.has(before) ? { ...r, date: before } : r;
  });
  const ids = new Map<string, Id>();
  for (const r of [...raws, ...src.profiles]) if (!ids.has(plain(r.name))) ids.set(plain(r.name), r.playerId);
  const sheetOf = new Map(src.sheets.map((s) => [`${s.date}|${plain(s.name)}`, s]));
  const rawDates = new Set(raws.map((r) => r.date));
  const rawComps = new Set(raws.map((r) => r.competitionCode));
  const out: PlayerLine[] = raws.map((r) => {
    const sheet = sheetOf.get(`${r.date}|${plain(r.name)}`) ?? null;
    const position = lineName(r.position) ?? sheet?.position ?? null;
    return {
      playerId: r.playerId,
      name: r.name,
      position,
      age: sheet?.age ?? null,
      date: r.date,
      competitionCode: r.competitionCode,
      started: sheet?.started ?? null,
      stats: matchStats(r.raw, sheet, teamByDate.get(r.date) ?? null, position === 'Arquero'),
    };
  });
  for (const s of src.sheets) {
    // En un partido con crudo, de la planilla solo faltan los que no entraron.
    if (rawDates.has(s.date) && s.minutes > 0) continue;
    out.push({
      playerId: ids.get(plain(s.name)) ?? toId(s.playerKey),
      name: s.name,
      position: s.position,
      age: s.age,
      date: s.date,
      competitionCode: s.competitionCode,
      started: s.started,
      stats: matchStats(null, s, teamByDate.get(s.date) ?? null, s.position === 'Arquero'),
    });
  }
  const sheeted = new Set(out.map((l) => `${String(l.playerId)}|${l.competitionCode}`));
  const sheetComps = new Set(src.sheets.map((s) => s.competitionCode));
  for (const p of src.profiles) {
    if (rawComps.has(p.competitionCode)) continue;
    const line = profileLine(p);
    // Con planilla en la competición, partidos y minutos salen de ella: un perfil que no cruzó por nombre
    // («Plata G.» contra «Gonzalo Plata») no puede sumar otro jugador con la temporada entera.
    if (sheeted.has(`${String(p.playerId)}|${p.competitionCode}`) || sheetComps.has(p.competitionCode)) {
      // La planilla ya da partidos, minutos y goles: del perfil, solo el resto.
      const rest = Object.entries(line.stats).filter(([k]) => !SHEET_KEYS.has(k));
      out.push({ ...line, stats: Object.fromEntries(rest) });
    } else {
      out.push(line);
    }
  }
  return zeroFill(out).toSorted((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
}

const mode = <T>(xs: readonly T[]): T | undefined => {
  const counts = new Map<T, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0];
};

/**
 * Tabla maestra con las mismas claves (`stat_id`) que Boca: suma, promedio y compuestos con las reglas
 * del catálogo; métricas y especiales desde `metrics` ({jugador: {stat_id: valor}}). Solo los que
 * jugaron, de más a menos minutos (como `api.player_master`).
 */
export function aggregatePlayers(
  lines: readonly PlayerLine[],
  catalog: readonly StatDef[],
  metrics: Readonly<Record<string, Readonly<Record<string, number>>>> = {},
): PlayerRow[] {
  const byId = new Map(catalog.map((s) => [s.id, s]));
  const base = (id: string) => byId.get(id)?.arg1 ?? id;
  const groups = new Map<Id, PlayerLine[]>();
  for (const l of lines) groups.set(l.playerId, [...(groups.get(l.playerId) ?? []), l]);
  const rows = [...groups].flatMap(([playerId, list]): PlayerRow[] => {
    const matches = sum(list.map((l) => l.stats.appearances ?? 0));
    if (matches <= 0) return [];
    const minutes = sum(list.map((l) => l.stats.minutes ?? 0));
    // Minutos de las competiciones donde alguna fila trae las claves (un perfil cubre toda su competición).
    const covered = (keys: readonly string[]) => {
      const comps = new Set(
        list.filter((l) => keys.every((k) => l.stats[k] !== undefined)).map((l) => l.competitionCode),
      );
      return sum(list.filter((l) => comps.has(l.competitionCode)).map((l) => l.stats.minutes ?? 0));
    };
    const stats: Record<string, number> = {};
    for (const s of catalog) {
      // Un total o un cociente que cubre menos de la mitad de sus minutos no es el de su temporada (los
      // goles recibidos de una copa con planilla y una liga que solo tiene perfiles): n/d.
      const keys =
        s.rule === 'suma'
          ? [s.arg1]
          : s.rule === 'diferencia' || s.rule === 'adicion' || s.rule === 'cociente'
            ? [base(s.arg1), base(s.arg2)]
            : [];
      if (keys.length && covered(keys) * 2 < minutes) continue;
      const v =
        s.rule === 'metrica' || s.rule === 'especial'
          ? metrics[String(playerId)]?.[s.id]
          : aggregateRows(list, s, byId);
      if (v !== null && v !== undefined && Number.isFinite(v)) stats[s.id] = v;
    }
    const aged = list.filter((l) => l.age !== null);
    return [
      {
        playerId,
        name: mode(list.map((l) => l.name)) ?? String(playerId),
        shortName: null,
        position: mode(list.flatMap((l) => (l.position ? [l.position] : []))) ?? null,
        shirtNumber: null,
        age: aged.at(-1)?.age ?? null,
        heightCm: null,
        weightKg: null,
        foot: null,
        nationality: null,
        matches,
        minutes: Math.round(minutes),
        stats,
      },
    ];
  });
  return rows.toSorted((a, b) => b.minutes - a.minutes);
}

const PERIODS = new Set(['ultimos5', 'ultimos10', 'ultimo_mes']);

/**
 * Filas de una ventana (como sql/player_master.sql): una competición, 'todas', o los últimos 5 o 10
 * partidos del club y el último mes (30 días hasta su último partido). Los perfiles de temporada no
 * tienen fecha: entran en su competición y en 'todas', no en los períodos.
 */
export function windowLines(
  lines: readonly PlayerLine[],
  clubMatches: readonly { date: string; competitionCode: string }[],
  window: string,
): PlayerLine[] {
  if (window === 'todas') return [...lines];
  if (!PERIODS.has(window)) return lines.filter((l) => l.competitionCode === window);
  const dates = periodMatchIds(
    clubMatches.map((m) => ({ matchId: m.date, date: m.date, kickoff: m.date, competitionCode: m.competitionCode })),
    window as Period,
    'todas',
  );
  return lines.filter((l) => l.date !== null && dates.has(l.date));
}

function longestStreak(hits: readonly boolean[]): number {
  let best = 0;
  let current = 0;
  for (const h of hits) {
    current = h ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return best;
}

function stdev(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  const mean = sum(xs) / xs.length;
  return Math.sqrt(sum(xs.map((x) => (x - mean) ** 2)) / (xs.length - 1));
}

function daysBefore(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Métricas de ventana que salen de los partidos (port de `player_window_values`, pipeline/own_metrics.py):
 * porcentaje de minutos, carga de 7, 14 y 28 días, rachas, dependencia del goleador y consistencia de la
 * nota. Solo cuentan los partidos con planilla o crudo (los perfiles de temporada no tienen partidos).
 * `goalsFor`: goles del club por fecha, para la dependencia.
 */
export function windowMetrics(
  lines: readonly PlayerLine[],
  goalsFor: ReadonlyMap<string, number>,
): Record<string, Record<string, number>> {
  const played = lines.filter((l): l is PlayerLine & { date: string } => l.date !== null && (l.stats.minutes ?? 0) > 0);
  const dates = [...new Set(lines.flatMap((l) => (l.date === null ? [] : [l.date])))].toSorted();
  const asOf = dates.at(-1);
  if (!asOf) return {};
  // Minutos posibles: 90 por partido, o lo que duró si hubo prórroga (el máximo jugado).
  const longest = new Map(dates.map((d) => [d, 90]));
  for (const l of played) longest.set(l.date, Math.max(longest.get(l.date) ?? 90, l.stats.minutes ?? 0));
  const possible = sum([...longest.values()]);
  const goals = dates.map((d) => goalsFor.get(d));
  const teamGoals = goals.every((g) => g !== undefined) ? sum(goals) : null;
  const byPlayer = new Map<Id, (PlayerLine & { date: string })[]>();
  for (const l of played) byPlayer.set(l.playerId, [...(byPlayer.get(l.playerId) ?? []), l]);
  const out: Record<string, Record<string, number>> = {};
  for (const [id, games] of byPlayer) {
    const minutes = sum(games.map((g) => g.stats.minutes ?? 0));
    const load = (days: number) =>
      sum(games.filter((g) => g.date > daysBefore(asOf, days) && g.date <= asOf).map((g) => g.stats.minutes ?? 0));
    const ratings = games.flatMap((g) => (g.stats.rating === undefined ? [] : [g.stats.rating]));
    const ga = sum(games.map((g) => g.stats.goal_contributions ?? 0));
    const spread = stdev(ratings);
    const keeper = mode(games.flatMap((g) => (g.position ? [g.position] : []))) === 'Arquero';
    out[String(id)] = {
      pct_minutos: (minutes / possible) * 100,
      carga_7d: load(7),
      carga_14d: load(14),
      carga_28d: load(28),
      racha_goles: longestStreak(games.map((g) => (g.stats.goals ?? 0) > 0)),
      racha_asistencias: longestStreak(games.map((g) => (g.stats.assists ?? 0) > 0)),
      ...(teamGoals ? { dependencia_goleador: (ga / teamGoals) * 100 } : {}),
      ...(spread !== null ? { consistencia_calificacion: spread } : {}),
      ...(keeper ? { racha_vallas: longestStreak(games.map((g) => (g.stats.clean_sheets ?? 0) > 0)) } : {}),
    };
  }
  return out;
}

/** Lo que hace falta de un partido del club para las ventanas y las métricas. */
export interface ClubMatchDay {
  date: string;
  competitionCode: string;
  goalsFor?: number;
}

type Metrics = Readonly<Record<string, Readonly<Record<string, number>>>>;

/**
 * Tabla maestra de una ventana (como `api.player_master`). Las métricas que salen de los partidos solo
 * si ninguna competición de la ventana depende de perfiles de temporada (no tienen partidos: un
 * porcentaje de minutos o una racha saldrían falsos); las de `league_player_projection`, solo en 'todas'.
 */
export function masterRows(
  lines: readonly PlayerLine[],
  clubMatches: readonly ClubMatchDay[],
  catalog: readonly StatDef[],
  window: string,
  projection: Metrics = {},
): PlayerRow[] {
  // Sin los partidos del club a mano, las fechas de las planillas hacen de calendario.
  const calendar = clubMatches.length
    ? clubMatches
    : [...new Map(lines.flatMap((l) => (l.date === null ? [] : [[l.date, l] as const]))).values()].map((l) => ({
        date: l.date ?? '',
        competitionCode: l.competitionCode,
      }));
  const inWindow = windowLines(lines, calendar, window);
  const dated = new Set(inWindow.flatMap((l) => (l.date === null ? [] : [l.competitionCode])));
  const profileOnly = inWindow.some((l) => l.date === null && !dated.has(l.competitionCode));
  const goals = new Map(clubMatches.flatMap((m) => (m.goalsFor === undefined ? [] : [[m.date, m.goalsFor] as const])));
  const fromMatches = profileOnly ? {} : windowMetrics(inWindow, goals);
  const metrics: Record<string, Record<string, number>> = { ...fromMatches };
  if (window === 'todas') for (const [id, m] of Object.entries(projection)) metrics[id] = { ...metrics[id], ...m };
  return aggregatePlayers(inWindow, catalog, metrics);
}

/**
 * Perfiles de temporada de la liga como filas de la tabla maestra, para las referencias de la liga en la
 * ficha y en Comparar. El id lleva el prefijo `liga-` para no chocar con los del plantel (Boca usa los
 * de su base); `own` = es del club elegido.
 */
export function leagueRows(
  profiles: readonly ProfileRow[],
  catalog: readonly StatDef[],
  isOwn: (team: string) => boolean,
): LeaguePlayer[] {
  return profiles.flatMap((p) => {
    const [row] = aggregatePlayers([{ ...profileLine(p), playerId: `liga-${String(p.playerId)}` }], catalog);
    return row ? [{ ...row, team: p.team, own: isOwn(p.team) }] : [];
  });
}

/**
 * Serie partido a partido de una estadística para un jugador (port de `api.stat_series`): suma y
 * promedio dan el valor base del partido; los compuestos usan las claves base de sus dos estadísticas.
 * Las métricas no tienen valor por partido fuera de Boca. Solo los partidos del club conocidos.
 */
export function playerSeries(
  lines: readonly PlayerLine[],
  stat: StatDef,
  byId: ReadonlyMap<string, StatDef>,
  matchOn: (date: string) => TeamMatchRow | undefined,
): BreakdownPoint[] {
  const composite = stat.rule === 'cociente' || stat.rule === 'diferencia' || stat.rule === 'adicion';
  const k1 = composite ? (byId.get(stat.arg1)?.arg1 ?? stat.arg1) : stat.arg1;
  const k2 = composite ? (byId.get(stat.arg2)?.arg1 ?? stat.arg2) : stat.arg2;
  return lines.flatMap((l): BreakdownPoint[] => {
    const m = l.date === null ? undefined : matchOn(l.date);
    const a1 = l.stats[k1];
    const a2 = l.stats[k2];
    const minutes = l.stats.minutes;
    if (!m || (a1 === undefined && a2 === undefined && minutes === undefined)) return [];
    const both = a1 !== undefined && a2 !== undefined;
    let value: number | null = null;
    if (stat.rule === 'suma' || stat.rule === 'promedio') value = a1 ?? null;
    else if (stat.rule === 'cociente') value = both && a2 > 0 ? (a1 / a2) * stat.factor : null;
    else if (stat.rule === 'diferencia') value = both ? a1 - a2 : null;
    else if (stat.rule === 'adicion') value = both ? a1 + a2 : null;
    return [
      {
        matchId: m.matchId,
        date: m.date,
        competitionCode: m.competitionCode,
        competition: m.competitionName,
        opponent: m.opponent,
        home: m.home,
        result: m.goalsFor > m.goalsAgainst ? 'G' : m.goalsFor < m.goalsAgainst ? 'P' : 'E',
        minutes: minutes ?? null,
        started: l.started,
        num: stat.rule === 'cociente' ? (a1 ?? null) : null,
        den: stat.rule === 'cociente' ? (a2 ?? null) : null,
        value,
      },
    ];
  });
}
