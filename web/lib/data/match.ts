import 'server-only';

import { z } from 'zod';

import { getClubSituationMatches } from '@/lib/data/archive/situations';
import { loadClub, type ArchiveResultRow, type ClubArchive } from '@/lib/data/archive/team';
import { getCatalog } from '@/lib/data/catalog';
import { nameMatcher, readScoped } from '@/lib/data/parquet';
import { getClubPlayerData, type DataResult } from '@/lib/data/players';
import { getTeamMatches } from '@/lib/data/team';
import {
  crossMatches,
  eventGoals,
  eventIncidents,
  matchGoals,
  neighbors,
  sameName,
  sheetLines,
  shotPoint,
  sideMomentum,
  tablePositions,
  type CrossMatch,
  type Goal,
  type Incident,
  type SheetLine,
} from '@/lib/match/match';
import { forTeam } from '@/lib/situations/board';
import { situationMembers } from '@/lib/situations/compute';
import type { StatDef, TeamMatchRow } from '@/lib/stats/catalog';
import { goalMinutes } from '@/lib/stats/team-rows';
import { plain, type StandingRowView } from '@/lib/stats/team-standings';
import type { SelectedTeam } from '@/lib/selected-team';
import { createApiClient } from '@/lib/supabase/server';
import type { Id } from '@/lib/team-cookie';

const PAGE = 1000;
const DAY_MS = 86_400_000;

function fail(cause: unknown): { ok: false; code: 'PEL-DB-001'; detail: string } {
  return { ok: false, code: 'PEL-DB-001', detail: cause instanceof Error ? cause.message : String(cause) };
}

export interface LineupPlayer {
  /** Número en Boca; en el resto, el mismo id que su ficha (Bzzoiro, ScoutingStats o la clave de Promiedos). */
  playerId: Id;
  name: string;
  position: string | null;
  shirt: number | null;
  started: boolean;
  /** null si la fuente no dice quién llevó la cinta. */
  captain: boolean | null;
  minuteIn: number | null;
  minuteOut: number | null;
  /** Claves base del jugador en el partido (goals, passes, rating...). */
  keys: Record<string, number>;
}

export interface MatchShot {
  x: number;
  y: number;
  /** null si la fuente no da el xG del remate. */
  xg: number | null;
  goal: boolean;
  boca: boolean;
  minute: number | null;
  player: string | null;
}

export interface MatchPage {
  /** Equipo elegido: el partido se cuenta desde su lado. */
  teamName: string;
  match: TeamMatchRow;
  round: string | null;
  /** Fecha y hora ISO (Boca). */
  kickoff: string | null;
  /** Hora «HH:MM» como la publica la fuente, cuando no hay `kickoff` (archivo abierto). */
  time: string | null;
  penalties: { for: number; against: number } | null;
  season: TeamMatchRow[];
  teamCatalog: StatDef[];
  playerCatalog: StatDef[];
  lineup: LineupPlayer[];
  goals: Goal[];
  /** Tarjetas, cambios, VAR, palos y penales errados de los dos, con minuto. */
  incidents: Incident[];
  shots: MatchShot[];
  momentum: { minute: number; value: number }[];
  formation: { boca: string | null; rival: string | null } | null;
  absences: { name: string; reason: string | null }[];
  weather: { temperature: number | null; rain: number | null; wind: number | null; place: string | null } | null;
  /** DT de cada equipo y capacidad del estadio (ELNINE en Boca; Promiedos en el archivo). */
  context: { bocaCoach: string | null; rivalCoach: string | null; capacity: number | null } | null;
  situations: { cardId: string; title: string; param: string }[];
  prev: { id: Id; label: string } | null;
  next: { id: Id; label: string } | null;
  /** Del archivo abierto, cuando lo tiene (cualquier club, Boca incluido): planilla de los dos. */
  sheet: SheetLine[];
  /** Puesto de los dos en la tabla de la liga del club. */
  positions: { table: string; rows: StandingRowView[] } | null;
  /** Otros partidos entre los dos en el archivo abierto. */
  headToHead: CrossMatch[];
}

type Extras = Pick<MatchPage, 'sheet' | 'positions' | 'headToHead'>;
const NO_EXTRAS: Extras = { sheet: [], positions: null, headToHead: [] };

/** Planilla, puesto en la tabla y cruces de un partido del club en `league_result`. */
function extrasOf(club: ClubArchive, result: ArchiveResultRow, linkable: boolean): Extras {
  const home = club.isMine(result.home_team);
  return {
    sheet: sheetLines(result, home),
    positions: tablePositions(club.standings, home ? result.away_team : result.home_team),
    headToHead: crossMatches(
      club.results.map((r) => r.row),
      result,
      linkable,
    ),
  };
}

// Tablas nuevas del archivo (docs/formato-parquet.md). Todo opcional: una tabla o columna que todavía no
// se exportó deja la ficha con su estado vacío.
const num = z
  .union([z.number(), z.bigint().transform(Number)])
  .nullable()
  .optional();
const text = z.string().nullable().optional();
const bool = z.boolean().nullable().optional();
const matchKeys = { ext_id: text, match_date: z.string(), home_team: text, away_team: text };

const eventSchema = z.object({
  ...matchKeys,
  team: text,
  minute: num,
  added_minute: num,
  period: num,
  kind: z.string(),
  player_name: text,
  other_name: text,
});
const infoSchema = z.object({
  ...matchKeys,
  kickoff: text,
  stadium: text,
  capacity: num,
  city: text,
  referee: text,
  home_coach: text,
  away_coach: text,
  home_formation: text,
  away_formation: text,
  pen_home: num,
  pen_away: num,
  temperature_c: num,
  rain_mm: num,
  // Fuera del contrato hoy: si el pipeline lo suma, la ficha lo muestra.
  wind_kmh: num,
});
const absenceSchema = z.object({ ...matchKeys, team: text, player_name: z.string(), reason: text });
const lineExtraSchema = z.object({
  ext_id: text,
  match_date: z.string(),
  team_name: z.string(),
  player_key: z.string(),
  player_name: z.string(),
  shirt: num,
  captain: bool,
  minute_in: num,
  minute_out: num,
});
const momentumSchema = z.object({ ...matchKeys, minute: num, value: num });
const shotSchema = z.object({
  ...matchKeys,
  team: text,
  player_name: text,
  minute: num,
  x: num,
  y: num,
  xg: num,
  outcome: text,
});
type LineExtra = z.infer<typeof lineExtraSchema>;

/** Lo de un partido en las tablas por evento del archivo, desde el lado del club. */
interface ArchiveDetail {
  goals: Goal[];
  incidents: Incident[];
  info: z.infer<typeof infoSchema> | null;
  /** El club es local en el archivo (null si no se sabe). */
  home: boolean | null;
  absences: { name: string; reason: string | null }[];
  lines: LineExtra[];
  momentum: { minute: number; value: number }[];
  shots: MatchShot[];
}
const NO_DETAIL: ArchiveDetail = {
  goals: [],
  incidents: [],
  info: null,
  home: null,
  absences: [],
  lines: [],
  momentum: [],
  shots: [],
};

/**
 * Eventos, ficha, bajas, planilla con dorsales y (con token) momentum y remates de un partido del club.
 * El partido se reconoce por el id de la fuente o por la fecha (±1 día por el huso) y el club en la fila.
 */
async function archiveDetail(
  club: ClubArchive,
  id: string | null,
  date: string,
  opponent: string,
): Promise<ArchiveDetail> {
  const { uid, league } = club.ctx;
  // Bzzoiro y ScoutingStats escriben los nombres a su manera: con reconocer a uno de los dos alcanza.
  const isRival = nameMatcher([opponent]);
  const day = Date.parse(date);
  const near = (d: string) => Math.abs(Date.parse(d) - day) <= DAY_MS;
  type Keyed = { ext_id?: string | null; match_date: string; home_team?: string | null; away_team?: string | null };
  // Por el id de la fuente si alguna fila lo trae; si no (crudo privado sin id), por fecha y nombres.
  const pick = <R extends Keyed>(rows: readonly R[]): R[] => {
    const byId = id === null ? [] : rows.filter((r) => r.ext_id === id);
    return byId.length
      ? byId
      : rows.filter(
          (r) =>
            near(r.match_date) &&
            (club.isMine(r.home_team) || club.isMine(r.away_team) || isRival(r.home_team) || isRival(r.away_team)),
        );
  };
  // Una tabla que falta o falla no tapa el resto de la ficha.
  const read = <T>(tabla: string, schema: z.ZodType<T>, priv = false) =>
    priv && !process.env.HF_TOKEN
      ? Promise.resolve([] as T[])
      : readScoped(uid, tabla, schema, { cups: true, league, priv })
          .then((rows) => rows.map((r) => r.row))
          .catch(() => [] as T[]);
  const [events, infos, absences, lines, momentum, shots] = await Promise.all([
    read('league_match_event', eventSchema),
    read('league_match_info', infoSchema),
    read('league_match_absence', absenceSchema),
    read('league_player_line', lineExtraSchema),
    read('league_match_momentum', momentumSchema, true),
    read('league_match_shot', shotSchema, true),
  ]);
  const info = pick(infos)[0] ?? null;
  const own = (team: string | null | undefined) => club.isMine(team);
  const matchEvents = pick(events).map((e) => ({
    team: e.team ?? null,
    minute: e.minute ?? null,
    added: e.added_minute ?? null,
    period: e.period ?? null,
    kind: e.kind,
    player: e.player_name ?? null,
    other: e.other_name ?? null,
  }));
  const momentumRows = pick(momentum);
  const shotRows = pick(shots);
  // Lado del club en la fila: por su nombre o, si no, por el del rival.
  const sideOf = (r: { home_team?: string | null; away_team?: string | null } | undefined) =>
    r === undefined
      ? null
      : own(r.home_team) || isRival(r.away_team)
        ? true
        : own(r.away_team) || isRival(r.home_team)
          ? false
          : null;
  const momentumHome = sideOf(momentumRows[0]);
  const shotHome = sideOf(shotRows[0]);
  return {
    goals: eventGoals(matchEvents, own),
    incidents: eventIncidents(matchEvents, own),
    info,
    home: sideOf(info ?? undefined),
    absences: pick(absences)
      .filter((a) => own(a.team))
      .map((a) => ({ name: a.player_name, reason: a.reason ?? null })),
    lines: lines.filter((l) => own(l.team_name) && ((id !== null && l.ext_id === id) || near(l.match_date))),
    momentum:
      momentumHome === null
        ? []
        : sideMomentum(
            momentumRows.map((m) => ({ minute: m.minute ?? null, value: m.value ?? null })),
            momentumHome,
          ),
    shots:
      shotHome === null
        ? []
        : shotRows.flatMap((r): MatchShot[] => {
            if (r.x == null || r.y == null) return [];
            const side = shotHome ? r.home_team : r.away_team;
            return [
              {
                ...shotPoint(r.x, r.y),
                xg: r.xg ?? null,
                goal: r.outcome === 'gol',
                boca: plain(r.team ?? '') === plain(side ?? ''),
                minute: r.minute ?? null,
                player: r.player_name ?? null,
              },
            ];
          }),
  };
}

/** Lo de la ficha que sale de `league_match_info`, desde el lado del club. */
function infoFacts(d: ArchiveDetail) {
  const i = d.info;
  if (!i || d.home === null) return null;
  const mine = d.home;
  const pick = <T>(h: T, a: T): [T, T] => (mine ? [h, a] : [a, h]);
  const [coach, rivalCoach] = pick(i.home_coach ?? null, i.away_coach ?? null);
  const [form, rivalForm] = pick(i.home_formation ?? null, i.away_formation ?? null);
  const [penFor, penAgainst] = pick(i.pen_home ?? null, i.pen_away ?? null);
  return {
    time: i.kickoff ?? null,
    venue: i.stadium ?? null,
    referee: i.referee ?? null,
    penalties: penFor !== null && penAgainst !== null ? { for: penFor, against: penAgainst } : null,
    formation: form || rivalForm ? { boca: form, rival: rivalForm } : null,
    context:
      coach || rivalCoach || i.capacity != null ? { bocaCoach: coach, rivalCoach, capacity: i.capacity ?? null } : null,
    // Open-Meteo a la hora del partido.
    weather:
      i.temperature_c != null || i.rain_mm != null
        ? {
            temperature: i.temperature_c ?? null,
            rain: i.rain_mm ?? null,
            wind: i.wind_kmh ?? null,
            place: i.city ?? null,
          }
        : null,
  };
}

/** Dorsal, capitán y minutos de entrada y salida de la planilla de Promiedos, por id o por nombre. */
function withLineExtras(lineup: LineupPlayer[], lines: readonly LineExtra[]): LineupPlayer[] {
  if (!lines.length) return lineup;
  return lineup.map((p) => {
    const l = lines.find((x) => x.player_key === String(p.playerId)) ?? sameName(p.name, lines, (x) => x.player_name);
    return l
      ? {
          ...p,
          shirt: p.shirt ?? l.shirt ?? null,
          captain: p.captain ?? l.captain ?? null,
          minuteIn: p.minuteIn ?? l.minute_in ?? null,
          minuteOut: p.minuteOut ?? l.minute_out ?? null,
        }
      : p;
  });
}

/** Boca en el archivo abierto: el partido de la Liga Profesional o de copa del mismo día (±1 por la zona horaria). */
async function bocaExtras(team: SelectedTeam, date: string): Promise<Extras & { detail: ArchiveDetail }> {
  try {
    const club = await loadClub(team.uid);
    if (!club) return { ...NO_EXTRAS, detail: NO_DETAIL };
    const day = Date.parse(date);
    const found = club.results
      .map((r) => r.row)
      .filter((r) => club.isMine(r.home_team) || club.isMine(r.away_team))
      .find((r) => Math.abs(Date.parse(r.match_date) - day) <= DAY_MS);
    const detail = await archiveDetail(
      club,
      found?.ext_id ?? null,
      found?.match_date ?? date,
      found ? (club.isMine(found.home_team) ? found.away_team : found.home_team) : '',
    );
    // Los ids del archivo no son los de Supabase: los cruces de Boca van sin enlace.
    return { ...(found ? extrasOf(club, found, false) : NO_EXTRAS), detail };
  } catch {
    return { ...NO_EXTRAS, detail: NO_DETAIL }; // el archivo caído no tapa la ficha de Boca
  }
}

const isBocaName = nameMatcher(['Boca Juniors', 'Boca', 'CA Boca Juniors', 'Club Atlético Boca Juniors']);

/**
 * Un club contra Boca: Supabase ya tiene ese partido del lado de Boca. Momentum con el signo dado vuelta,
 * los remates (los de Boca pasan a ser del rival), la formación, el clima y el DT del club.
 */
async function againstBoca(date: string): Promise<Partial<MatchPage>> {
  try {
    const api = createApiClient();
    const from = new Date(Date.parse(date) - DAY_MS).toISOString().slice(0, 10);
    const to = new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10);
    const { data: found, error } = await api
      .from('boca_match')
      .select('match_id')
      .gte('match_date', from)
      .lte('match_date', to)
      .limit(1);
    const id = found?.[0]?.match_id;
    if (error || id == null) return {};
    const [momentum, shots, formation, weather, ctx] = await Promise.all([
      api.from('boca_momentum').select('minute, boca_value').eq('match_id', id).order('minute'),
      api.from('boca_shot').select('minute, outcome, player_name, boca_shot, x, y, xg').eq('match_id', id),
      api.from('boca_formation').select('boca_formation, opponent_formation').eq('match_id', id).limit(1),
      api.from('boca_weather').select('temperature_c, precipitation_mm, wind_kmh, place').eq('match_id', id).limit(1),
      api.from('match_context').select('boca_coach, rival_coach, stadium_capacity').eq('match_id', id).limit(1),
    ]);
    const f = formation.data?.[0];
    const w = weather.data?.[0];
    const c = ctx.data?.[0];
    return {
      momentum: (momentum.data ?? []).flatMap((m) =>
        m.minute === null || m.boca_value === null ? [] : [{ minute: m.minute, value: -m.boca_value }],
      ),
      shots: (shots.data ?? []).flatMap((s): MatchShot[] =>
        s.x === null || s.y === null
          ? []
          : [
              {
                x: s.x,
                y: s.y,
                xg: s.xg,
                goal: s.outcome === 'goal',
                boca: !(s.boca_shot ?? false),
                minute: s.minute,
                player: s.player_name,
              },
            ],
      ),
      formation: f ? { boca: f.opponent_formation, rival: f.boca_formation } : null,
      weather: w ? { temperature: w.temperature_c, rain: w.precipitation_mm, wind: w.wind_kmh, place: w.place } : null,
      context: c ? { bocaCoach: c.rival_coach, rivalCoach: c.boca_coach, capacity: c.stadium_capacity } : null,
    };
  } catch {
    return {}; // sin Supabase la ficha del club sale igual
  }
}

/** Tarjetas de Situaciones en las que entra un partido de otro club (las mismas cuentas que /situaciones). */
async function clubMatchSituations(team: SelectedTeam, id: string): Promise<MatchPage['situations']> {
  try {
    const archive = await getClubSituationMatches(team.uid);
    if (!archive.ok || !archive.data) return [];
    const { members } = situationMembers(archive.data.matches, { ...archive.data.ctx, team: team.name });
    const mine = members.filter((m) => m.id === id);
    if (!mine.length) return [];
    const { data, error } = await createApiClient()
      .from('situational_catalog')
      .select('card_id, title_es, sort_order')
      .in('card_id', [...new Set(mine.map((m) => m.card))]);
    if (error) return [];
    const titleOf = new Map(data.map((t) => [t.card_id ?? '', t]));
    const sortOf = (card: string) => titleOf.get(card)?.sort_order ?? 0;
    return mine
      .toSorted((a, b) => sortOf(a.card) - sortOf(b.card) || a.param.localeCompare(b.param))
      .map((m) => ({
        cardId: m.card,
        title: forTeam(titleOf.get(m.card)?.title_es ?? m.card, team.name),
        param: forTeam(m.param, team.name),
      }));
  } catch {
    return [];
  }
}

/** Todo lo de un partido del equipo elegido. null si el partido no existe o no se jugó. */
export async function getMatchPage(team: SelectedTeam, matchId: Id): Promise<DataResult<MatchPage> | null> {
  if (!team.isBoca) return clubMatchPage(team, String(matchId));
  if (typeof matchId !== 'number') return null;
  try {
    const api = createApiClient();
    const [teams, teamCatalog, playerCatalog, head, lineup, shots, momentum, formation, absences, weather, situ, ctx] =
      await Promise.all([
        getTeamMatches(team),
        getCatalog('team'),
        getCatalog('player'),
        api
          .from('team_match_master')
          .select('match_id, round_label, kickoff_at, penalties_for, penalties_against')
          .eq('match_id', matchId)
          .maybeSingle(),
        api
          .from('match_lineup')
          .select('player_id, player_name, position, shirt_number, started, minute_in, minute_out')
          .eq('match_id', matchId),
        api
          .from('boca_shot')
          .select('minute, outcome, player_name, boca_shot, penalty, x, y, xg')
          .eq('match_id', matchId)
          .order('minute'),
        api.from('boca_momentum').select('minute, boca_value').eq('match_id', matchId).order('minute'),
        api.from('boca_formation').select('boca_formation, opponent_formation').eq('match_id', matchId).limit(1),
        api.from('boca_absence').select('player_name, reason, boca_absence').eq('match_id', matchId),
        api
          .from('boca_weather')
          .select('temperature_c, precipitation_mm, wind_kmh, place')
          .eq('match_id', matchId)
          .limit(1),
        api.from('situational_match').select('card_id, param_value').eq('match_id', matchId).limit(500),
        api.from('match_context').select('boca_coach, rival_coach, stadium_capacity').eq('match_id', matchId).limit(1),
      ]);
    if (!teams.ok) return teams;
    if (!teamCatalog.ok) return teamCatalog;
    if (!playerCatalog.ok) return playerCatalog;
    for (const r of [head, lineup, shots, momentum, formation, absences, weather, situ, ctx]) {
      if (r.error) return fail(r.error.message);
    }
    const match = teams.data.find((m) => m.matchId === matchId);
    if (!match || !head.data) return null;
    const extrasP = bocaExtras(team, match.date);

    // Valores base de los jugadores en el partido, de a 1000 filas (el tope de la Data API).
    const keys = new Map<number, Record<string, number>>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await api
        .from('player_match_value')
        .select('player_id, key, value')
        .eq('match_id', matchId)
        .order('player_id')
        .order('key')
        .range(from, from + PAGE - 1);
      if (error) return fail(error.message);
      for (const r of data) {
        if (r.player_id === null || r.key === null || r.value === null) continue;
        const own = keys.get(r.player_id) ?? {};
        own[r.key] = r.value;
        keys.set(r.player_id, own);
      }
      if (data.length < PAGE) break;
    }

    // Títulos de las tarjetas de Situaciones donde aparece el partido.
    const cardIds = [...new Set((situ.data ?? []).flatMap((s) => (s.card_id ? [s.card_id] : [])))];
    const titles = cardIds.length
      ? await api.from('situational_catalog').select('card_id, title_es, sort_order').in('card_id', cardIds)
      : null;
    if (titles?.error) return fail(titles.error.message);
    const titleOf = new Map((titles?.data ?? []).map((t) => [t.card_id ?? '', [t.title_es ?? '', t.sort_order ?? 0]]));

    const order = teams.data.map((m, i) => ({ matchId: m.matchId, kickoff: String(i).padStart(4, '0') }));
    const around = neighbors(order, matchId);
    const label = (id: Id | null) => {
      const m = teams.data.find((x) => x.matchId === id);
      return m ? { id: m.matchId, label: `${m.home ? 'vs' : 'en'} ${m.opponent}` } : null;
    };
    const f = (formation.data ?? [])[0];
    const w = (weather.data ?? [])[0];
    const c = (ctx.data ?? [])[0];
    const shotRows = shots.data ?? [];
    // Lo que Supabase no tiene (ELNINE bloqueado, partidos sin StrikerAPI) sale del archivo abierto.
    const { detail, ...extras } = await extrasP;
    const facts = infoFacts(detail);
    const shotGoals = matchGoals(
      shotRows.map((s) => ({
        minute: s.minute,
        outcome: s.outcome,
        playerName: s.player_name,
        boca: s.boca_shot ?? false,
        penalty: s.penalty ?? false,
      })),
      team.name,
    );
    const bocaAbsences = (absences.data ?? []).flatMap((a) =>
      a.boca_absence && a.player_name ? [{ name: a.player_name, reason: a.reason }] : [],
    );

    return {
      ok: true,
      data: {
        teamName: team.name,
        match,
        round: head.data.round_label,
        kickoff: head.data.kickoff_at,
        time: head.data.kickoff_at ? null : (facts?.time ?? null),
        penalties:
          head.data.penalties_for !== null && head.data.penalties_against !== null
            ? { for: head.data.penalties_for, against: head.data.penalties_against }
            : (facts?.penalties ?? null),
        season: teams.data,
        teamCatalog: teamCatalog.data,
        playerCatalog: playerCatalog.data,
        lineup: withLineExtras(
          (lineup.data ?? []).flatMap((l): LineupPlayer[] =>
            l.player_id === null
              ? []
              : [
                  {
                    playerId: l.player_id,
                    name: l.player_name ?? 'Jugador',
                    position: l.position,
                    shirt: l.shirt_number,
                    started: l.started ?? false,
                    captain: null,
                    minuteIn: l.minute_in,
                    minuteOut: l.minute_out,
                    keys: keys.get(l.player_id) ?? {},
                  },
                ],
          ),
          detail.lines,
        ),
        goals: shotGoals.length ? shotGoals : detail.goals,
        incidents: detail.incidents,
        shots: shotRows.flatMap((s): MatchShot[] =>
          s.x === null || s.y === null
            ? []
            : [
                {
                  x: s.x,
                  y: s.y,
                  xg: s.xg,
                  goal: s.outcome === 'goal',
                  boca: s.boca_shot ?? false,
                  minute: s.minute,
                  player: s.player_name,
                },
              ],
        ),
        momentum: (momentum.data ?? []).flatMap((m) =>
          m.minute === null || m.boca_value === null ? [] : [{ minute: m.minute, value: m.boca_value }],
        ),
        formation:
          f || facts?.formation
            ? {
                boca: f?.boca_formation ?? facts?.formation?.boca ?? null,
                rival: f?.opponent_formation ?? facts?.formation?.rival ?? null,
              }
            : null,
        absences: bocaAbsences.length ? bocaAbsences : detail.absences,
        // Campo por campo: ELNINE bloqueado deja la fila sin DT.
        context:
          c || facts?.context
            ? {
                bocaCoach: c?.boca_coach ?? facts?.context?.bocaCoach ?? null,
                rivalCoach: c?.rival_coach ?? facts?.context?.rivalCoach ?? null,
                capacity: c?.stadium_capacity ?? facts?.context?.capacity ?? null,
              }
            : null,
        weather: w
          ? { temperature: w.temperature_c, rain: w.precipitation_mm, wind: w.wind_kmh, place: w.place }
          : (facts?.weather ?? null),
        situations: (situ.data ?? [])
          .flatMap((s) =>
            s.card_id && s.param_value
              ? [{ cardId: s.card_id, title: String(titleOf.get(s.card_id)?.[0] ?? s.card_id), param: s.param_value }]
              : [],
          )
          .sort(
            (a, b) =>
              Number(titleOf.get(a.cardId)?.[1] ?? 0) - Number(titleOf.get(b.cardId)?.[1] ?? 0) ||
              a.param.localeCompare(b.param),
          ),
        prev: label(around.prev),
        next: label(around.next),
        ...extras,
      },
    };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * Un partido de otro club desde el archivo abierto (id de la fuente): marcador y estadísticas de
 * `league_team_match` o `league_result`; goles, tarjetas, cambios, ficha y bajas de las tablas por evento
 * (Promiedos); los jugadores del club ese día (crudo privado si hay token, si no la planilla de Promiedos);
 * con token, momentum y remates. Contra Boca, lo que falte sale de Supabase. Lo que no hay queda vacío.
 */
async function clubMatchPage(team: SelectedTeam, id: string): Promise<DataResult<MatchPage> | null> {
  try {
    const [club, teamCatalog, playerCatalog, players] = await Promise.all([
      loadClub(team.uid),
      getCatalog('team'),
      getCatalog('player'),
      // Sin jugadores la ficha igual sale: la tabla de jugadores queda vacía.
      getClubPlayerData(team).catch(() => null),
    ]);
    if (!teamCatalog.ok) return teamCatalog;
    if (!playerCatalog.ok) return playerCatalog;
    const found = club?.matches.find((m) => m.matchId === id);
    if (!club || !found) return null;
    const result = club.results.find((r) => r.row.ext_id === id)?.row ?? null;
    const stage = club.teamMatches.find((t) => t.row.ext_id === id)?.row.stage ?? result?.stage ?? null;
    const [detail, vsBoca, situations] = await Promise.all([
      archiveDetail(club, id, found.date, found.opponent),
      isBocaName(found.opponent) ? againstBoca(found.date) : Promise.resolve({} as Partial<MatchPage>),
      clubMatchSituations(team, id),
    ]);
    const facts = infoFacts(detail);
    const match = {
      ...found,
      venue: found.venue ?? facts?.venue ?? null,
      referee: found.referee ?? facts?.referee ?? null,
    };
    // Sin eventos, los minutos de `league_result` sin goleador.
    const goals: Goal[] = detail.goals.length
      ? detail.goals
      : result
        ? [
            ...goalMinutes(result.home_goal_minutes).map((minute) => ({ minute, home: true })),
            ...goalMinutes(result.away_goal_minutes).map((minute) => ({ minute, home: false })),
          ]
            .toSorted((a, b) => a.minute - b.minute)
            .map((g) => ({ minute: g.minute, player: null, boca: g.home === match.home, penalty: false }))
        : [];
    const order = club.matches.map((m, i) => ({ matchId: m.matchId, kickoff: String(i).padStart(4, '0') }));
    const around = neighbors(order, id);
    const label = (other: string | null) => {
      const m = club.matches.find((x) => x.matchId === other);
      return m ? { id: m.matchId, label: `${m.home ? 'vs' : 'en'} ${m.opponent}` } : null;
    };
    const momentum = detail.momentum.length ? detail.momentum : (vsBoca.momentum ?? []);
    const shots = detail.shots.length ? detail.shots : (vsBoca.shots ?? []);
    return {
      ok: true,
      data: {
        teamName: team.name,
        match,
        round: stage,
        kickoff: null,
        time: facts?.time ?? null,
        penalties: facts?.penalties ?? null,
        season: club.matches,
        teamCatalog: teamCatalog.data,
        playerCatalog: playerCatalog.data,
        // Los que jugaron (titulares o que entraron), con las mismas filas e ids que la ficha del jugador.
        lineup: withLineExtras(
          (players?.lines ?? []).flatMap((l): LineupPlayer[] =>
            l.date === match.date && (l.started === true || (l.stats.minutes ?? 0) > 0)
              ? [
                  {
                    playerId: l.playerId,
                    name: l.name,
                    position: l.position,
                    shirt: null,
                    started: l.started === true,
                    captain: null,
                    minuteIn: null,
                    minuteOut: null,
                    keys: l.stats,
                  },
                ]
              : [],
          ),
          detail.lines,
        ),
        goals,
        incidents: detail.incidents,
        shots,
        momentum,
        formation: facts?.formation ?? vsBoca.formation ?? null,
        absences: detail.absences,
        weather: facts?.weather ?? vsBoca.weather ?? null,
        context: facts?.context ?? vsBoca.context ?? null,
        situations,
        prev: label(around.prev),
        next: label(around.next),
        ...(result ? extrasOf(club, result, true) : NO_EXTRAS),
      },
    };
  } catch (cause) {
    return { ok: false, code: 'PEL-ARC-001', detail: cause instanceof Error ? cause.message : String(cause) };
  }
}
