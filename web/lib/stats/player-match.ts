// Jugadores de cualquier club desde el archivo abierto: las filas por jugador y partido (crudo de
// Bzzoiro o ScoutingStats, planillas de Promiedos, perfiles de temporada) se traducen a las claves
// internas de Boca (`arg1` del catálogo) y se agregan con las reglas de `sql/player_master.sql`, así
// la tabla maestra, la ficha, el desglose y Comparar reciben la misma forma que con Boca.

import type { BreakdownPoint } from '@/lib/compare/breakdown';
import { periodMatchIds, searchable as plain, type LeaguePlayer, type Period } from '@/lib/compare/compare';
import { aggregateRows, type PlayerRow, type StatDef, type TeamMatchRow } from '@/lib/stats/catalog';
import { pythagoreanShare } from '@/lib/stats/team-metrics';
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
  /** Torneo del partido cuando la liga se parte (`<liga>-apertura`), como en los partidos del club. */
  stage?: string;
  started: boolean | null;
  /** Minuto de entrada y de salida según la planilla (null: no jugó o la fuente no los publica). */
  minuteIn?: number | null;
  minuteOut?: number | null;
  shirt?: number | null;
  captain?: boolean | null;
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
  /** Titular, dorsal y capitán de la alineación de la fuente (null en los archivos viejos). */
  started?: boolean | null;
  shirt?: number | null;
  captain?: boolean | null;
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
  /** null: la fuente no lo informa (goleadores de Wikipedia). */
  started: boolean | null;
  minutes: number;
  /** Solo goleadores, sin minutos (Wikipedia, temporadas viejas): jugó, aunque no se sepa cuánto. */
  scorerOnly?: boolean;
  goals: number;
  /** null: la planilla de esa liga no informa asistencias (Primera B, Federal A). */
  assists: number | null;
  yellow: number;
  red: number;
  /** Columnas nuevas de `league_player_line`: faltan en los archivos viejos. */
  minuteIn?: number | null;
  minuteOut?: number | null;
  shirt?: number | null;
  captain?: boolean | null;
}

/** Plantel publicado del club (`league_squad`): lo que la planilla por partido no trae. */
export interface SquadRow {
  name: string;
  shirt: number | null;
  position: string | null;
  age: number | null;
  heightCm: number | null;
  nationality: string | null;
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

/** Inicial y apellidos: «A. García Basso» y «Agustín García Basso» → a + «garcia basso»; «Plata G.» → g + «plata». */
function nameParts(name: string): { initial: string; given: string | null; surname: string; last: string } | null {
  const t = plain(name)
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const [first, ...rest] = t;
  const tail = t.at(-1);
  if (!first || !tail || !rest.length) return null;
  const flipped = tail.length === 1;
  const words = flipped ? t.slice(0, -1) : rest;
  return {
    initial: flipped ? tail : first.charAt(0),
    // El nombre de pila escrito entero (null si viene abreviado o con el apellido primero).
    given: !flipped && first.length > 1 ? first : null,
    surname: words.join(' '),
    last: words.at(-1) ?? '',
  };
}

/** La liga con su artículo para los textos («la Primera División», «el Torneo Federal A»); «su liga» sin nombre. */
export function leagueLabel(name: string | null): string {
  if (!name) return 'su liga';
  return `${/^(Torneo|Campeonato) /.test(name) ? 'el' : 'la'} ${name}`;
}

/** Mismo jugador escrito de dos formas: igual sin tildes, o misma inicial y mismos apellidos (o el último). */
export function sameName(a: string, b: string): boolean {
  if (plain(a) === plain(b)) return true;
  const pa = nameParts(a);
  const pb = nameParts(b);
  if (!pa || !pb || pa.initial !== pb.initial) return false;
  // Juan y Julio Fernández son dos: la inicial alcanza solo si uno de los dos la abrevia.
  if (pa.given && pb.given && pa.given !== pb.given) return false;
  return pa.surname === pb.surname || (pa.last.length > 2 && pa.last === pb.last);
}

/**
 * El de `rows` que es el jugador `name`: el nombre igual sin tildes o, si no, el único con la misma inicial
 * y apellido (las planillas abrevian, los perfiles y Transfermarkt traen el nombre completo).
 */
export function findByName<T>(rows: readonly T[], name: string, nameOf: (row: T) => string): T | undefined {
  const key = plain(name);
  const exact = rows.find((r) => plain(nameOf(r)) === key);
  if (exact) return exact;
  const loose = [...new Set(rows.filter((r) => sameName(nameOf(r), name)))];
  // Dos candidatos (dos «J. González» en el plantel): mejor sin cruce que el equivocado.
  return new Set(loose.map((r) => plain(nameOf(r)))).size === 1 ? loose[0] : undefined;
}

/** Campos de la fuente traducidos a claves internas (sin derivadas). */
export function sourceStats(raw: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [field, key] of RAW_KEYS) {
    const v = raw[field];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Lo que el club hizo en el partido: goles y estadísticas de equipo (`league_team_match`), el torneo y los
 * minutos de sus goles y de los del rival (`league_result`), si se conocen.
 */
export type TeamSide = Pick<TeamMatchRow, 'goalsFor' | 'goalsAgainst' | 'stats'> & {
  competitionCode?: string;
  minutesFor?: readonly number[];
  minutesAgainst?: readonly number[];
};

const END = 90;

/**
 * Minutos en cancha [entrada, salida]: los de la planilla o, sin ellos, estimados con los minutos jugados
 * (el titular desde el 0; el que entró, hasta el final). null si no jugó o no se sabe.
 * shortcut: la estimación supone que el suplente terminó el partido y que no hubo alargue; con
 * minute_in/minute_out en `league_player_line` deja de usarse.
 */
function spell(started: boolean | null, minutes: number, sheet: SheetRow | null): readonly [number, number] | null {
  const from = sheet?.minuteIn;
  const to = sheet?.minuteOut;
  if (from !== null && from !== undefined && to !== null && to !== undefined) return [from, to];
  if (minutes <= 0) return null;
  if (started === true) return [0, minutes];
  if (started === false) return [Math.max(0, END - minutes), Math.max(END, minutes)];
  return minutes >= END ? [0, minutes] : null;
}

/**
 * Claves internas de un jugador en un partido: el crudo de la fuente, lo de la planilla (titular,
 * minutos, goles, tarjetas) y lo que sale del partido del club. Lo que pasó «con él en cancha» cuenta los
 * goles entre su entrada y su salida (sql/player_match_value.sql); sin los minutos de los goles, solo se
 * sabe si jugó el partido completo. `rawStarted`: titular según la alineación del crudo (sin planilla).
 */
export function matchStats(
  raw: Readonly<Record<string, number>> | null,
  sheet: SheetRow | null,
  team: TeamSide | null,
  keeper: boolean,
  rawStarted: boolean | null = null,
): Record<string, number> {
  const out = raw ? sourceStats(raw) : {};
  if (sheet) {
    if (sheet.assists !== null) out.assists = sheet.assists;
    Object.assign(out, {
      minutes: sheet.minutes,
      goals: sheet.goals,
      yellow_cards: sheet.yellow,
      red_cards: sheet.red,
    });
    if (sheet.captain !== null && sheet.captain !== undefined) out.captain = sheet.captain ? 1 : 0;
  }
  const minutes = out.minutes ?? 0;
  const started = sheet ? sheet.started : rawStarted;
  const on = spell(started, minutes, sheet);
  const complete = on !== null && on[0] === 0 && on[1] >= END;
  out.appearances = minutes > 0 || sheet?.scorerOnly ? 1 : 0;
  if (started !== null) {
    const s = started ? 1 : 0;
    Object.assign(out, {
      starts: s,
      benched: 1 - s,
      sub_ins: !started && minutes > 0 ? 1 : 0,
      minutes_sub: started ? 0 : minutes,
      complete_matches: started && complete ? 1 : 0,
    });
    // El crudo no trae la roja: sin planilla no se sabe si salió reemplazado o expulsado.
    if (sheet) out.subbed_off = started && !complete && minutes > 0 && sheet.red === 0 ? 1 : 0;
  }
  if (out.goals !== undefined && out.assists !== undefined) {
    out.goal_contributions = out.goals + out.assists;
    if (started !== null) out.goal_contributions_sub = started ? 0 : out.goal_contributions;
  }
  if (out.duels_won !== undefined && out.duels_lost !== undefined) out.duels_total = out.duels_won + out.duels_lost;
  if (out.aerials_won !== undefined && out.aerials_lost !== undefined) {
    out.aerials_total = out.aerials_won + out.aerials_lost;
  }
  if (on && team) {
    const [from, to] = on;
    // Quien termina el partido cuenta también los goles del descuento (anotados con el 90).
    const count = (mins: readonly number[] | undefined, total: number) =>
      complete
        ? total
        : mins?.length === total
          ? mins.filter((g) => g >= from && (g < to || to >= END)).length
          : undefined;
    const goalsOn = count(team.minutesFor, team.goalsFor);
    const againstOn = count(team.minutesAgainst, team.goalsAgainst);
    if (goalsOn !== undefined) out.team_goals_on = goalsOn;
    if (againstOn !== undefined) {
      out.team_goals_against_on = againstOn;
      out.goals_conceded = againstOn;
    }
  }
  if (complete) {
    const against = team?.goalsAgainst ?? out.goals_conceded;
    if (against !== undefined) out.clean_sheets = against === 0 ? 1 : 0;
    const faced = team?.stats.shots_on_target_against;
    if (keeper && faced !== undefined) out.shots_on_target_faced = faced;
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
      // La nota es un promedio por minutos, no un conteo cada 90: queda como viene.
      if (k === 'rating') return [k, v];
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
  // Una persona por nombre (sin tildes), con el id de la fuente; la planilla cruza por nombre o por
  // inicial y apellido («A. García Basso»).
  const people = new Map<string, { name: string; playerId: Id }>();
  for (const r of [...raws, ...src.profiles]) if (!people.has(plain(r.name))) people.set(plain(r.name), r);
  const known = [...people.values()];
  const sheetsOn = new Map<string, SheetRow[]>();
  for (const s of src.sheets) sheetsOn.set(s.date, [...(sheetsOn.get(s.date) ?? []), s]);
  const rawsOn = new Map<string, RawRow[]>();
  for (const r of raws) rawsOn.set(r.date, [...(rawsOn.get(r.date) ?? []), r]);
  // El cruce tiene que ser mutuo: «J. González» de la planilla no se reparte entre Juan y Jorge González.
  const sheetOf = (r: RawRow) => {
    const s = findByName(sheetsOn.get(r.date) ?? [], r.name, (x) => x.name);
    return s && findByName(rawsOn.get(r.date) ?? [], s.name, (x) => x.name) === r ? s : null;
  };
  const rawDates = new Set(raws.map((r) => r.date));
  const rawComps = new Set(raws.map((r) => r.competitionCode));
  // El torneo del partido (`<liga>-apertura`) cuando el club tiene la liga partida.
  const stageOf = (date: string, code: string) => {
    const c = teamByDate.get(date)?.competitionCode;
    return c?.startsWith(`${code}-`) ? { stage: c } : {};
  };
  const out: PlayerLine[] = raws.map((r) => {
    const sheet = sheetOf(r);
    const position = lineName(r.position) ?? sheet?.position ?? null;
    const started = sheet?.started ?? r.started ?? null;
    return {
      playerId: r.playerId,
      name: r.name,
      position,
      age: sheet?.age ?? null,
      date: r.date,
      competitionCode: r.competitionCode,
      ...stageOf(r.date, r.competitionCode),
      started,
      minuteIn: sheet?.minuteIn ?? null,
      minuteOut: sheet?.minuteOut ?? null,
      shirt: sheet?.shirt ?? r.shirt ?? null,
      captain: sheet?.captain ?? r.captain ?? null,
      stats: matchStats(r.raw, sheet, teamByDate.get(r.date) ?? null, position === 'Arquero', started),
    };
  });
  for (const s of src.sheets) {
    // En un partido con crudo, de la planilla solo faltan los que no entraron.
    if (rawDates.has(s.date) && s.minutes > 0) continue;
    const person = findByName(known, s.name, (p) => p.name);
    out.push({
      playerId: person?.playerId ?? toId(s.playerKey),
      // Cruzado por inicial y apellido, queda el nombre completo de la fuente.
      name: person && plain(person.name) !== plain(s.name) ? person.name : s.name,
      position: s.position,
      age: s.age,
      date: s.date,
      competitionCode: s.competitionCode,
      ...stageOf(s.date, s.competitionCode),
      started: s.started,
      minuteIn: s.minuteIn ?? null,
      minuteOut: s.minuteOut ?? null,
      shirt: s.shirt ?? null,
      captain: s.captain ?? null,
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
        // El último dorsal con el que jugó (las filas van por fecha).
        shirtNumber: list.findLast((l) => l.shirt !== null && l.shirt !== undefined)?.shirt ?? null,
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
  if (!PERIODS.has(window)) return lines.filter((l) => l.competitionCode === window || l.stage === window);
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

/** Goles por equipo y partido de la liga (L) y exponente pitagórico (x), para EWA y ELA. */
export interface LeagueRates {
  leagueGoals: number;
  x: number;
}
// Los de pipeline/own_metrics.py cuando no hay partidos ni tabla.
export const DEFAULT_RATES: LeagueRates = { leagueGoals: 1.2, x: 1.35 };
const REPLACEMENT_MIN_MINUTES = 90;

/** L: goles promedio por equipo y partido (`_league_goals_per_team`); 1,2 sin partidos. */
export function leagueGoalsPerTeam(games: readonly { homeGoals: number; awayGoals: number }[]): number {
  return games.length ? sum(games.map((g) => g.homeGoals + g.awayGoals)) / (2 * games.length) : 1.2;
}

type OnPitch = { minutes: number; goalsFor: number; goalsAgainst: number; position: string | undefined };

/**
 * Nivel de reemplazo (`_replacement`): goles a favor y en contra cada 90 con los suplentes de su posición
 * (compañeros con 90 minutos o más y no más que la mediana de la posición), suma sobre suma.
 */
function replacement(id: string, on: ReadonlyMap<string, OnPitch>): [number, number] | null {
  const position = on.get(id)?.position;
  if (!position) return null;
  const same = [...on].filter(([p, v]) => p !== id && v.position === position).map(([, v]) => v);
  if (!same.length) return null;
  const mins = same.map((v) => v.minutes).toSorted((a, b) => a - b);
  const mid = mins.length / 2;
  const median = mins.length % 2 ? (mins[Math.floor(mid)] ?? 0) : ((mins[mid - 1] ?? 0) + (mins[mid] ?? 0)) / 2;
  const bench = same.filter((v) => v.minutes >= REPLACEMENT_MIN_MINUTES && v.minutes <= median);
  const minutes = sum(bench.map((v) => v.minutes));
  if (minutes <= 0) return null;
  return [(sum(bench.map((v) => v.goalsFor)) * 90) / minutes, (sum(bench.map((v) => v.goalsAgainst)) * 90) / minutes];
}

/**
 * Métricas de ventana que salen de los partidos (port de `player_window_values`, pipeline/own_metrics.py):
 * porcentaje de minutos, carga de 7, 14 y 28 días, rachas, dependencia del goleador, consistencia de la
 * nota y, con los goles con él en cancha, NR, NR relativo, EWA y ELA. Solo cuentan los partidos con
 * planilla o crudo (los perfiles de temporada no tienen partidos); lo de «en cancha» sale si los partidos
 * con ese dato cubren al menos la mitad de sus minutos. `goalsFor`: goles del club por fecha.
 */
export function windowMetrics(
  lines: readonly PlayerLine[],
  goalsFor: ReadonlyMap<string, number>,
  rates: LeagueRates = DEFAULT_RATES,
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
  // Minutos de la ventana con o sin partido (perfiles incluidos), para la cobertura de «en cancha».
  const allMinutes = new Map<string, number>();
  for (const l of lines)
    allMinutes.set(String(l.playerId), (allMinutes.get(String(l.playerId)) ?? 0) + (l.stats.minutes ?? 0));
  const on = new Map<string, OnPitch>();
  for (const [id, games] of byPlayer) {
    const known = games.filter(
      (g) => g.stats.team_goals_on !== undefined && g.stats.team_goals_against_on !== undefined,
    );
    const minutes = sum(known.map((g) => g.stats.minutes ?? 0));
    if (minutes <= 0 || minutes * 2 < (allMinutes.get(String(id)) ?? 0)) continue;
    on.set(String(id), {
      minutes,
      goalsFor: sum(known.map((g) => g.stats.team_goals_on ?? 0)),
      goalsAgainst: sum(known.map((g) => g.stats.team_goals_against_on ?? 0)),
      position: mode(games.flatMap((g) => (g.position ? [g.position] : []))),
    });
  }
  const share = (goals: number) => pythagoreanShare(goals, rates.leagueGoals, rates.x);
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
    const mine = on.get(String(id));
    if (!mine) continue;
    const gf90 = (mine.goalsFor * 90) / mine.minutes;
    const ga90 = (mine.goalsAgainst * 90) / mine.minutes;
    const row = out[String(id)] ?? {};
    row.nr = gf90 - ga90;
    const rep = replacement(String(id), on);
    if (rep) {
      const [gfRep, gaRep] = rep;
      row.nr_relativo = gf90 - ga90 - (gfRep - gaRep);
      row.ewa = (mine.minutes / 90) * (share(gf90) - share(gfRep));
      row.ela = (mine.minutes / 90) * (share(ga90) - share(gaRep));
    }
    out[String(id)] = row;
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

// Las que miden contra todos los partidos de la ventana: con una competición que solo tiene perfiles de
// temporada (sin partidos) saldrían falsas. Rachas, cargas y «en cancha» se leen en los partidos conocidos.
const WHOLE_WINDOW = ['pct_minutos', 'dependencia_goleador'];

/**
 * Tabla maestra de una ventana (como `api.player_master`). Las métricas que salen de los partidos con los
 * partidos conocidos (el porcentaje de minutos y la dependencia, solo si ninguna competición de la
 * ventana depende de perfiles de temporada); las de `league_player_projection`, solo en 'todas'.
 */
export function masterRows(
  lines: readonly PlayerLine[],
  clubMatches: readonly ClubMatchDay[],
  catalog: readonly StatDef[],
  window: string,
  projection: Metrics = {},
  rates: LeagueRates = DEFAULT_RATES,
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
  const fromMatches = windowMetrics(inWindow, goals, rates);
  const metrics: Record<string, Record<string, number>> = profileOnly
    ? Object.fromEntries(
        Object.entries(fromMatches).map(([id, m]) => [
          id,
          Object.fromEntries(Object.entries(m).filter(([k]) => !WHOLE_WINDOW.includes(k))),
        ]),
      )
    : { ...fromMatches };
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
 * La liga desde las planillas de todos sus clubes (minutos, goles, asistencias, tarjetas, titularidades)
 * cuando la liga no publica perfiles de temporada: la misma referencia «su línea en la liga».
 */
export function leagueSheetRows(
  sheets: readonly (SheetRow & { team: string })[],
  catalog: readonly StatDef[],
  isOwn: (team: string) => boolean,
): LeaguePlayer[] {
  const teamOf = new Map<string, string>();
  const lines = sheets.map((s): PlayerLine => {
    const playerId = `liga-${plain(s.team)}|${s.playerKey}`;
    teamOf.set(playerId, s.team);
    return {
      playerId,
      name: s.name,
      position: s.position,
      age: s.age,
      date: s.date,
      competitionCode: s.competitionCode,
      started: s.started,
      stats: matchStats(null, s, null, s.position === 'Arquero'),
    };
  });
  return aggregatePlayers(lines, catalog).map((row) => {
    const team = teamOf.get(String(row.playerId)) ?? '';
    return { ...row, team, own: isOwn(team) };
  });
}

/**
 * Competiciones del filtro de Jugadores: todas las que el club jugó (con sus partidos; una por torneo si la
 * liga se parte en Apertura y Clausura) y las que solo tienen filas de jugadores. Una liga partida queda
 * además como chip propio solo si tiene perfiles de temporada (sin fecha, no caen en ningún torneo).
 * `withPlayers` false: la jugó, pero ninguna fuente publica sus datos por jugador. La liga va primero.
 */
export function competitionOptions(
  lines: readonly PlayerLine[],
  matches: readonly { date: string; competitionCode: string; competitionName: string }[],
  league: string | null,
  names: Readonly<Record<string, string>>,
): { code: string; name: string; matches: number; withPlayers: boolean }[] {
  const played = new Map<string, { name: string; count: number }>();
  for (const m of matches) {
    const entry = played.get(m.competitionCode) ?? { name: names[m.competitionCode] ?? m.competitionName, count: 0 };
    entry.count += 1;
    played.set(m.competitionCode, entry);
  }
  const withLines = new Set(lines.flatMap((l) => [l.competitionCode, ...(l.stage ? [l.stage] : [])]));
  const days = new Map<string, Set<string>>();
  for (const l of lines) {
    const set = days.get(l.competitionCode) ?? new Set<string>();
    if (l.date !== null) set.add(l.date);
    days.set(l.competitionCode, set);
  }
  const out = [...played].map(([code, m]) => ({
    code,
    name: m.name,
    matches: m.count,
    withPlayers: withLines.has(code),
  }));
  for (const [code, dated] of days) {
    if (played.has(code)) continue;
    const stages = [...played].filter(([c]) => c.startsWith(`${code}-`));
    const undated = lines.some((l) => l.competitionCode === code && l.date === null);
    if (stages.length && !undated) continue;
    const count =
      sum(stages.map(([, m]) => m.count)) ||
      dated.size ||
      Math.max(0, ...lines.filter((l) => l.competitionCode === code).map((l) => l.stats.appearances ?? 0));
    out.push({ code, name: names[code] ?? code, matches: count, withPlayers: true });
  }
  const first = (c: string) => league !== null && (c === league || c.startsWith(`${league}-`));
  return out.toSorted((a, b) => Number(first(b.code)) - Number(first(a.code)) || b.matches - a.matches);
}

/** Dorsal, edad, altura, nacionalidad y línea del plantel publicado donde las filas no los traen. */
export function withSquad(rows: readonly PlayerRow[], squad: readonly SquadRow[]): PlayerRow[] {
  if (!squad.length) return [...rows];
  return rows.map((r) => {
    const s = findByName(squad, r.name, (x) => x.name);
    return s
      ? {
          ...r,
          shirtNumber: r.shirtNumber ?? s.shirt,
          position: r.position ?? s.position,
          age: r.age ?? s.age,
          heightCm: r.heightCm ?? s.heightCm,
          nationality: r.nationality ?? s.nationality,
        }
      : r;
  });
}

// Potencial β (pipeline/projection.py): K_LEVEL, bandas de F_edad (arqueros, dos años más) y 0,15 de 31 o más.
const K_LEVEL = 900;
const AGE_BANDS: readonly (readonly [number, number])[] = [
  [18, 1],
  [21, 0.9],
  [24, 0.75],
  [27, 0.55],
  [30, 0.35],
];

/** Potencial β = min(100, 0,60 × R* + 0,25 × T + 0,15 × 100 × F_edad), con R* el índice reducido por muestra. */
export function potentialBeta(
  index: number,
  minutes: number,
  mejoria: number | null,
  age: number,
  keeper: boolean,
): number {
  const rStar = minutes > 0 ? 50 + ((index - 50) * minutes) / (minutes + K_LEVEL) : 50;
  const trend = mejoria === null ? rStar : Math.min(100, Math.max(0, rStar + mejoria));
  const shifted = keeper ? age - 2 : age;
  const factor = AGE_BANDS.find(([limit]) => shifted < limit + 1)?.[1] ?? 0.15;
  return Math.min(100, 0.6 * rStar + 0.25 * trend + 15 * factor);
}

/**
 * Potencial β donde el archivo publica el índice de rendimiento pero no el potencial (la proyección de la
 * liga no cruzó la edad): sale con la edad de la planilla o del plantel.
 * shortcut: usa los minutos de la fila (todas las competiciones) en lugar de los de la temporada del modelo;
 * deja de usarse cuando `league_player_projection` trae potencial_beta.
 */
export function withPotential(rows: readonly PlayerRow[]): PlayerRow[] {
  return rows.map((r) => {
    const index = r.stats.rendimiento_indice;
    if (r.stats.potencial_beta !== undefined || index === undefined || r.age === null) return r;
    const value = potentialBeta(index, r.minutes, r.stats.mejoria_beta ?? null, r.age, r.position === 'Arquero');
    return { ...r, stats: { ...r.stats, potencial_beta: value } };
  });
}

/** Valores «a la fecha» de las métricas propias por partido (`league_player_projection_series`). */
export interface SeriesValue {
  date: string;
  playerId: string;
  statId: string;
  value: number;
}

/** Suma a cada fila con fecha sus valores de métricas propias de ese día, para la serie por partido. */
export function withSeries(lines: readonly PlayerLine[], series: readonly SeriesValue[]): PlayerLine[] {
  if (!series.length) return [...lines];
  const at = new Map<string, Record<string, number>>();
  for (const s of series) {
    const key = `${s.date}|${s.playerId}`;
    at.set(key, { ...at.get(key), [s.statId]: s.value });
  }
  return lines.map((l) => {
    const extra = l.date === null ? undefined : at.get(`${l.date}|${String(l.playerId)}`);
    return extra ? { ...l, stats: { ...l.stats, ...extra } } : l;
  });
}

/**
 * Serie partido a partido de una estadística para un jugador (port de `api.stat_series`): suma y
 * promedio dan el valor base del partido; los compuestos usan las claves base de sus dos estadísticas.
 * Las métricas, con su valor «a la fecha» si el archivo lo publica. Solo los partidos del club conocidos.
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
    // Métrica: el valor «a la fecha» del partido, si el archivo publica la serie (withSeries).
    if (stat.rule === 'suma' || stat.rule === 'promedio' || stat.rule === 'metrica') value = a1 ?? null;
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
