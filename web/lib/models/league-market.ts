import { findByName } from '@/lib/stats/player-match';

// Mercado de la liga para el Ojeador y Valor de cualquier club: jugadores de toda la liga con
// minutos, estadísticas de temporada con las claves del catálogo y, donde hay, valor y edad.

/** Clave del catálogo → campo de Bzzoiro, sumado en la temporada (pipeline/league_players.py CATALOG_SUMS). */
export const CATALOG_SUMS: Record<string, string> = {
  remates: 'total_shots',
  xa: 'expected_assists',
  pases_clave: 'key_pass',
  regates_exitosos: 'won_contest',
  conducciones_progresivas: 'progressive_ball_carries_count',
  pases: 'total_pass',
  pases_completos: 'accurate_pass',
  pases_largos: 'total_long_balls',
  centros: 'total_cross',
  entradas_ganadas: 'won_tackle',
  intercepciones: 'interception',
  recuperaciones: 'ball_recovery',
  despejes: 'total_clearance',
  aereos_ganados: 'aerial_won',
  duelos_ganados: 'duel_won',
  duelos_perdidos: 'duel_lost',
  remates_arco: 'shots_on_target',
  ocasiones_claras_falladas: 'big_chance_missed',
  pases_campo_rival_completos: 'accurate_opposition_half_passes',
  veces_regateado: 'challenge_lost',
  errores_gol: 'error_lead_to_a_goal',
  goles_recibidos: 'goals_conceded',
  atajadas_dentro_area: 'saved_shots_from_inside_the_box',
  salidas_exitosas: 'accurate_keeper_sweeper',
  centros_atrapados: 'good_high_claim',
};
const POSITIONS: Record<string, string> = { G: 'Arquero', D: 'Defensor', M: 'Mediocampista', F: 'Delantero' };

export interface StatLine {
  playerId: string | null;
  name: string;
  team: string;
  position: string | null;
  minutes: number | null;
  stats: Record<string, number>;
}

export interface LeaguePlayer extends StatLine {
  age: number | null;
  value: number | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'bigint' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Totales de temporada desde el perfil público: el promedio cada 90 por los minutos (solo lo que publica). */
export function profileStats(profile: Record<string, unknown>): Record<string, number> {
  const minutes = num(profile.minutes) ?? 0;
  const out: Record<string, number> = {};
  for (const [key, field] of Object.entries(CATALOG_SUMS)) {
    const per90 = num(profile[`per90_${field}`]);
    if (per90 !== null && minutes > 0) out[key] = round((per90 * minutes) / 90, 3);
  }
  // Porcentajes y nota no se suman: si el perfil los trae, van tal cual.
  for (const key of ['pct_pases', 'pct_duelos', 'calificacion']) {
    const v = num(profile[key]);
    if (v !== null) out[key] = v;
  }
  return out;
}

/** Port de season_stats: (jugador, club) → minutos y totales con las claves del catálogo, del crudo por partido. */
export function seasonStats(rows: readonly Record<string, unknown>[]): StatLine[] {
  const acc = new Map<string, { line: StatLine; positions: Map<string, number>; rated: number; nota: number | null }>();
  for (const r of rows) {
    const name = String(r.player_name);
    const team = String(r.team_name);
    const key = `${name}|${team}`;
    const a = acc.get(key) ?? {
      line: {
        playerId: typeof r.player_id === 'string' || typeof r.player_id === 'number' ? String(r.player_id) : null,
        name,
        team,
        position: null,
        minutes: 0,
        stats: {},
      },
      positions: new Map<string, number>(),
      rated: 0,
      nota: null,
    };
    acc.set(key, a);
    const minutes = num(r.minutes_played) ?? 0;
    a.line.minutes = (a.line.minutes ?? 0) + minutes;
    const st = a.line.stats;
    for (const [k, field] of Object.entries(CATALOG_SUMS)) {
      const v = num(r[field]);
      if (v !== null) st[k] = (st[k] ?? 0) + v;
    }
    const rating = num(r.rating);
    if (rating !== null && minutes) {
      a.nota = (a.nota ?? 0) + rating * minutes;
      a.rated += minutes;
    }
    const conceded = num(r.goals_conceded);
    if (conceded !== null) st.vallas_invictas = (st.vallas_invictas ?? 0) + (minutes >= 90 && conceded === 0 ? 1 : 0);
    if (typeof r.position === 'string') a.positions.set(r.position, (a.positions.get(r.position) ?? 0) + 1);
  }
  return [...acc.values()].map(({ line, positions, rated, nota }) => {
    const st = line.stats;
    if (st.pases && st.pases_completos !== undefined) st.pct_pases = round((st.pases_completos / st.pases) * 100, 1);
    const disputed = (st.duelos_ganados ?? 0) + (st.duelos_perdidos ?? 0);
    if (disputed) st.pct_duelos = round(((st.duelos_ganados ?? 0) / disputed) * 100, 1);
    // Calificación: promedio de la nota de la fuente pesado por minutos (no se suma).
    if (nota !== null && rated) st.calificacion = round(nota / rated, 2);
    const top = [...positions].sort((x, y) => y[1] - x[1])[0]?.[0];
    return {
      ...line,
      position: top ? (POSITIONS[top] ?? null) : null,
      minutes: Math.trunc(line.minutes ?? 0),
      stats: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, round(v, 3)])),
    };
  });
}

/**
 * Une estadísticas y valores por (nombre, club): el nombre igual o, si no, el mismo jugador escrito de otra
 * forma dentro del club («A. García Basso» y «Agustín García Basso»). Los que solo tienen valor entran sin
 * estadísticas.
 */
export function mergeLeague(
  lines: readonly StatLine[],
  values: readonly { name: string; team: string; position: string | null; age: number | null; value: number | null }[],
  key: (name: string, team: string) => string,
): LeaguePlayer[] {
  const byKey = new Map(values.map((v) => [key(v.name, v.team), v]));
  const byTeam = new Map<string, (typeof values)[number][]>();
  for (const v of values) byTeam.set(key('', v.team), [...(byTeam.get(key('', v.team)) ?? []), v]);
  const used = new Set<(typeof values)[number]>();
  // Un valor que tiene su línea con el mismo nombre no se le presta a otro del club.
  const exactLines = new Set(lines.map((l) => key(l.name, l.team)));
  const out: LeaguePlayer[] = lines.map((l) => {
    const exact = byKey.get(key(l.name, l.team));
    const v =
      exact ??
      findByName(
        (byTeam.get(key('', l.team)) ?? []).filter((x) => !used.has(x) && !exactLines.has(key(x.name, x.team))),
        l.name,
        (x) => x.name,
      );
    if (v) used.add(v);
    return { ...l, position: l.position ?? v?.position ?? null, age: v?.age ?? null, value: v?.value ?? null };
  });
  for (const v of values) {
    if (used.has(v)) continue;
    out.push({
      playerId: null,
      name: v.name,
      team: v.team,
      position: v.position,
      minutes: null,
      stats: {},
      age: v.age,
      value: v.value,
    });
  }
  return out;
}

const playerKey = (r: Record<string, unknown>) =>
  typeof r.player_id === 'string' || typeof r.player_id === 'number'
    ? `id:${String(r.player_id)}`
    : `n:${String(r.player_name)}`;

/** Filas de la temporada anterior que siguen sirviendo: solo de jugadores que juegan esta temporada, con su club
 * de hoy (el del partido más nuevo). Quien se fue de la liga no aparece. */
export function carryOver(
  now: readonly Record<string, unknown>[],
  before: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const club = new Map<string, { team: unknown; date: string }>();
  for (const r of now) {
    const date = typeof r.match_date === 'string' ? r.match_date : '';
    const k = playerKey(r);
    if ((club.get(k)?.date ?? '') <= date) club.set(k, { team: r.team_name, date });
  }
  return before.flatMap((r) => {
    const found = club.get(playerKey(r));
    return found ? [{ ...r, team_name: found.team }] : [];
  });
}
