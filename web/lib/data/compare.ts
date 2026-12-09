import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import type { BreakdownPoint } from '@/lib/compare/breakdown';
import { searchable, type PlayerPosition } from '@/lib/compare/compare';
import { isLeagueId, rivalLines, whoIs, type TeamSheet } from '@/lib/compare/league-series';
import { usualPosition } from '@/lib/compare/positions';
import { loadLeagueProfiles, loadLeagueRaw } from '@/lib/data/archive/players';
import { getCatalog } from '@/lib/data/catalog';
import { getClubContext, LEAGUE_NAMES, nameMatcher, readScoped, slug } from '@/lib/data/parquet';
import { archiveFail, getClubPlayerData, getPlayerMaster, type DataResult } from '@/lib/data/players';
import type { SelectedTeam } from '@/lib/selected-team';
import type { StatDef } from '@/lib/stats/catalog';
import { playerSeries } from '@/lib/stats/player-match';
import { buildTeamRows } from '@/lib/stats/team-rows';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

// Lo que Comparar lee del archivo abierto para cualquier club (Boca incluido): la planilla de toda la liga
// (con el puesto de cada partido) y los partidos de los otros clubes, para la serie de un jugador de otra
// plantilla. pyarrow escribe los enteros como INT64 (bigint en hyparquet).
const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

const sheetSchema = z.object({
  match_date: z.string(),
  team_name: z.string(),
  player_key: z.string(),
  player_name: z.string(),
  position: text,
  age: num.optional(),
  started: z
    .boolean()
    .nullable()
    .transform((v) => v ?? false),
  minutes_played: num,
  goals: num.optional(),
  goal_assist: num.optional(),
  yellow_card: num.optional(),
  red_card: num.optional(),
  competition_uid: text.optional(),
  // Puesto de la alineación de Promiedos («Defensa Central»): falta en los archivos viejos.
  formation_position: text.optional(),
});
const teamMatchSchema = z.object({
  ext_id: z.string(),
  match_date: z.string(),
  stage: text,
  team_name: z.string(),
  opponent: z.string(),
  home: z.boolean(),
  goals_for: num,
  goals_against: num,
  referee: text.optional(),
});
const resultSchema = z.object({
  ext_id: text.optional(),
  stage: text,
  match_date: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  home_goals: num,
  away_goals: num,
});

type Sheet = TeamSheet & { formation: string | null };

async function contextOf(uid: string) {
  const ctx = await getClubContext(uid);
  if (!ctx.ok) throw new Error(ctx.detail);
  return ctx.data;
}

/** Planilla de toda la liga del club y de las copas, una vez por pedido. */
const leagueSheets = cache(async (uid: string): Promise<Sheet[]> => {
  const ctx = await contextOf(uid);
  if (!ctx) return [];
  const rows = await readScoped(uid, 'league_player_line', sheetSchema, { cups: true, league: ctx.league });
  return rows.map(({ row, league }) => ({
    date: row.match_date,
    competitionCode: league ?? row.competition_uid ?? 'liga',
    playerKey: row.player_key,
    name: row.player_name,
    position: row.position,
    age: row.age ?? null,
    started: row.started,
    minutes: row.minutes_played ?? 0,
    goals: row.goals ?? 0,
    // Sin la columna, la liga no publica asistencias (n/d); con ella, vacío = 0.
    assists: row.goal_assist === undefined ? null : (row.goal_assist ?? 0),
    yellow: row.yellow_card ?? 0,
    red: row.red_card ?? 0,
    team: row.team_name,
    formation: row.formation_position ?? null,
  }));
});

/**
 * Serie partido a partido de un jugador de otro club de la liga (id `liga-…`), con sus notas. Sus partidos
 * salen de los de su club (rival, localía y resultado); null si el archivo no lo conoce.
 */
const leaguePlayerLines = cache(async (uid: string, id: string) => {
  const ctx = await contextOf(uid);
  if (!ctx) return null;
  const opts = { cups: true, league: ctx.league };
  const [sheets, raw, profiles, teamMatches, results] = await Promise.all([
    leagueSheets(uid),
    loadLeagueRaw(uid),
    loadLeagueProfiles(uid),
    readScoped(uid, 'league_team_match', teamMatchSchema, opts),
    readScoped(uid, 'league_result', resultSchema, opts),
  ]);
  const src = { profiles: profiles?.profiles ?? [], sheets, raw };
  const who = whoIs(id, src);
  if (!who) return null;
  // Las fuentes escriben al club de varias formas: sus alias, si el archivo lo conoce.
  const club = await getClubContext(`${uid.slice(0, 3)}-${slug(who.team)}`);
  const isTeam = nameMatcher([who.team, ...(club.ok && club.data ? club.data.names : [])]);
  const matches = buildTeamRows(
    teamMatches.map(({ row, league }) => ({ row: { ...row, referee: row.referee ?? null, stats: {} }, league })),
    results,
    isTeam,
    LEAGUE_NAMES,
  );
  return { name: who.name, matches, lines: rivalLines(who, isTeam, src, matches) };
});

/** Serie de un jugador `liga-…`; vacía si el archivo no lo conoce o falla: no tumba la del jugador del club. */
async function rivalSeries(
  uid: string,
  id: string,
  stat: StatDef,
  byId: ReadonlyMap<string, StatDef>,
): Promise<BreakdownPoint[]> {
  try {
    const rival = await leaguePlayerLines(uid, id);
    if (!rival) return [];
    const byDate = new Map(rival.matches.map((m) => [m.date, m]));
    return playerSeries(rival.lines, stat, byId, (d) => byDate.get(d));
  } catch (cause) {
    console.error('PEL-ARC-001 serie de un jugador de la liga:', cause);
    return [];
  }
}

/** Notas partido a partido de un jugador de otro club de la liga, para las pruebas de dos muestras. */
export async function getLeagueRatings(
  team: SelectedTeam,
  id: Id,
): Promise<{ name: string; ratings: number[] } | null> {
  if (!isLeagueId(id)) return null;
  try {
    const data = await leaguePlayerLines(team.uid, id);
    if (!data) return null;
    const ratings = data.lines
      .toSorted((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
      .flatMap((l) => (l.stats.rating === undefined ? [] : [l.stats.rating]));
    return { name: data.name, ratings };
  } catch (cause) {
    console.error('PEL-ARC-001 notas de un jugador de la liga:', cause);
    return null;
  }
}

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

/**
 * Posición más repetida de cada jugador, con su zona, carril y rol según `position_zone_map`. Fuera de
 * Boca sale del puesto de la alineación de la planilla (`formation_position`); sin él, de la línea.
 */
export async function getPlayerPositions(team: SelectedTeam): Promise<DataResult<PlayerPosition[]>> {
  if (!team.isBoca) {
    const master = await getPlayerMaster(team, 'todas');
    if (!master.ok) return master;
    // Sin la planilla, la línea alcanza: no se corta la interfaz por la posición.
    const [ctx, sheets] = await Promise.all([contextOf(team.uid), leagueSheets(team.uid)]).catch(
      () => [null, []] as const,
    );
    const mine = nameMatcher(ctx?.names ?? []);
    const games = new Map<string, { position: string | null; started: boolean }[]>();
    for (const s of sheets) {
      if (!mine(s.team) || s.started === null) continue; // un goleador sin planilla no dice dónde jugó
      const key = searchable(s.name);
      games.set(key, [...(games.get(key) ?? []), { position: s.formation, started: s.started }]);
    }
    return {
      ok: true,
      data: master.data.flatMap(
        (p) => usualPosition(p.playerId, games.get(searchable(p.name)) ?? [], p.position) ?? [],
      ),
    };
  }
  try {
    const { data, error } = await createApiClient()
      .from('player_position')
      .select('player_id, position_raw, zone, lane, role, detail_level')
      .limit(500);
    if (error) return fail(error.message);
    return {
      ok: true,
      data: data.flatMap((r): PlayerPosition[] =>
        r.player_id === null || r.position_raw === null
          ? []
          : [
              {
                playerId: r.player_id,
                positionRaw: r.position_raw,
                zone: r.zone,
                lane: r.lane,
                role: r.role,
                level: r.detail_level === 'linea' ? 'linea' : 'posicion',
              },
            ],
      ),
    };
  } catch (cause) {
    return fail(cause);
  }
}

export interface Breakdown {
  lastDate: string;
  /** Serie de cada jugador, por `String(playerId)`. */
  series: Record<string, BreakdownPoint[]>;
}

/**
 * Serie partido a partido de una estadística para uno o dos jugadores (desglose de Comparar), con
 * la titularidad de cada partido y la fecha del último partido cargado del club. Un jugador de otro
 * club de la liga (`liga-…`) trae los partidos de su club desde el archivo.
 */
export async function getBreakdown(
  team: SelectedTeam,
  statId: string,
  playerIds: readonly Id[],
): Promise<DataResult<Breakdown>> {
  if (!team.isBoca) {
    try {
      const [data, catalog] = await Promise.all([getClubPlayerData(team), getCatalog('player')]);
      if (!catalog.ok) return catalog;
      const byId = new Map(catalog.data.map((s) => [s.id, s]));
      const stat = byId.get(statId);
      const byDate = new Map((data?.matches ?? []).map((m) => [m.date, m]));
      const series: Record<string, BreakdownPoint[]> = {};
      for (const id of playerIds) {
        if (isLeagueId(id)) {
          series[id] = stat ? await rivalSeries(team.uid, id, stat, byId) : [];
          continue;
        }
        const lines = (data?.lines ?? []).filter((l) => l.playerId === id);
        series[String(id)] = stat ? playerSeries(lines, stat, byId, (d) => byDate.get(d)) : [];
      }
      return { ok: true, data: { lastDate: data?.matches.at(-1)?.date ?? '', series } };
    } catch (cause) {
      return archiveFail(cause);
    }
  }
  const ids = playerIds.filter((id): id is number => typeof id === 'number');
  try {
    const api = createApiClient();
    const [last, lineup, ...series] = await Promise.all([
      api
        .from('boca_match')
        .select('match_date')
        .eq('status', 'jugado')
        .order('match_date', { ascending: false })
        .limit(1),
      api.from('match_lineup').select('match_id, player_id, started').in('player_id', ids).limit(500),
      ...ids.map((id) =>
        api
          .rpc('stat_series', { p_stat: statId, p_entity: 'jugador', p_id: id })
          .select(
            'match_id, match_date, competition_code, competition_name, opponent, home, result, minutes, num, den, value',
          ),
      ),
    ]);
    if (last.error) return fail(last.error.message);
    if (lineup.error) return fail(lineup.error.message);
    const started = new Map(
      lineup.data.map((l) => [`${String(l.player_id)}-${String(l.match_id)}`, l.started ?? null]),
    );
    // Un jugador de otra plantilla (perfil de la liga) no está en la base: su serie sale del archivo.
    const out: Record<string, BreakdownPoint[]> = Object.fromEntries(playerIds.map((id) => [String(id), []]));
    const rivals = playerIds.filter(isLeagueId);
    if (rivals.length) {
      const catalog = await getCatalog('player');
      if (!catalog.ok) return catalog;
      const byId = new Map(catalog.data.map((s) => [s.id, s]));
      const stat = byId.get(statId);
      for (const id of rivals) if (stat) out[id] = await rivalSeries(team.uid, id, stat, byId);
    }
    for (const [k, id] of ids.entries()) {
      const r = series[k];
      if (!r || r.error) return fail(r?.error.message ?? 'sin serie');
      out[String(id)] = r.data.map((m) => ({
        matchId: m.match_id,
        date: m.match_date,
        competitionCode: m.competition_code,
        competition: m.competition_name,
        opponent: m.opponent,
        home: m.home,
        result: m.result,
        minutes: m.minutes,
        started: started.get(`${String(id)}-${String(m.match_id)}`) ?? null,
        num: m.num,
        den: m.den,
        value: m.value,
      }));
    }
    return { ok: true, data: { lastDate: last.data[0]?.match_date ?? '', series: out } };
  } catch (cause) {
    return fail(cause);
  }
}
