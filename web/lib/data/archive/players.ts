import 'server-only';

import { cache } from 'react';
import { z } from 'zod';

import { getClubContext, nameMatcher, norm, readScoped, type ClubContext } from '@/lib/data/parquet';
import type { ProfileRow, RawRow, SheetRow } from '@/lib/stats/player-match';
import { toId } from '@/lib/team-cookie';

// Lectores del archivo abierto (Parquet) para Jugadores, la ficha y Comparar de cualquier club. Las filas se
// traducen a la forma de lib/stats/player-match.ts; la unión y la agregación son puras y están allá.
// pyarrow escribe los enteros como INT64 y hyparquet los devuelve como bigint; el faltante sigue null.
const num = z.union([z.number(), z.bigint().transform(Number)]).nullable();
const text = z.string().nullable();

// Planilla pública de Promiedos por jugador y partido.
const lineSchema = z.object({
  match_date: z.string(),
  team_name: z.string(),
  player_key: z.string(),
  player_name: z.string(),
  position: text,
  age: num.optional(),
  started: z.boolean(),
  minutes_played: num,
  goals: num.optional(),
  goal_assist: num.optional(),
  yellow_card: num.optional(),
  red_card: num.optional(),
  competition_uid: text.optional(),
});

// Perfil de temporada (jugadores con 450 minutos o más): `per90_<campo de Bzzoiro>` y `pct_<campo>`.
const profileSchema = z
  .object({
    player_id: z.string().nullish(),
    player_name: z.string(),
    team_name: z.string(),
    position: text,
    minutes: num,
    matches: num,
    competition_uid: text.optional(),
    country_code: text.optional(),
  })
  .catchall(num);

const projectionSchema = z.object({ player_id: z.string(), team_name: z.string(), stat_id: z.string(), value: num });

// Crudo privado de Bzzoiro o ScoutingStats: los campos numéricos varían por fuente.
const rawSchema = z
  .object({
    match_date: z.string(),
    player_id: z.union([z.string(), num]),
    player_name: z.string(),
    team_name: z.string(),
    position: text.optional(),
    competition_uid: text.optional(),
  })
  .catchall(z.unknown());

const NOT_STATS = new Set(['event_id', 'player_id', 'season_year', 'team_id']);

async function contextOf(uid: string): Promise<ClubContext | null> {
  const ctx = await getClubContext(uid);
  if (!ctx.ok) throw new Error(ctx.detail);
  return ctx.data;
}

/** Perfiles de temporada del país del club y de las copas, una vez por pedido. */
const profileRows = cache(async (uid: string): Promise<ProfileRow[]> =>
  (await readScoped(uid, 'league_player_profile', profileSchema, { cups: true })).map(({ row, league }) => ({
    competitionCode: league ?? row.competition_uid ?? 'liga',
    // Los archivos viejos no traen el id: queda uno por nombre, como la clave de la planilla.
    playerId: toId(row.player_id ?? norm(row.player_name)),
    name: row.player_name,
    team: row.team_name,
    position: row.position,
    minutes: row.minutes ?? 0,
    matches: row.matches ?? 0,
    per90: Object.fromEntries(
      Object.entries(row).flatMap(([k, v]) =>
        k.startsWith('per90_') && typeof v === 'number' ? [[k.slice(6), v]] : [],
      ),
    ),
  })),
);

/** Perfiles de la liga del club (todos los clubes) y cómo reconocer los del club. null si el archivo no lo conoce. */
export const loadLeagueProfiles = cache(
  async (uid: string): Promise<{ profiles: ProfileRow[]; isOwn: (team: string) => boolean } | null> => {
    const ctx = await contextOf(uid);
    if (!ctx?.league) return null;
    const profiles = await profileRows(uid);
    return { profiles: profiles.filter((p) => p.competitionCode === ctx.league), isOwn: nameMatcher(ctx.names) };
  },
);

/** Crudo privado del club; [] sin token o si el archivo privado falla (se cae a lo público). */
async function rawRows(uid: string, isMine: (team: string) => boolean, league: string | null): Promise<RawRow[]> {
  if (!process.env.HF_TOKEN) return [];
  try {
    const rows = await readScoped(uid, 'league_player_match', rawSchema, { cups: true, priv: true, league });
    return rows.flatMap(({ row, league }): RawRow[] => {
      if (!isMine(row.team_name)) return [];
      const raw: Record<string, number> = {};
      for (const [k, v] of Object.entries(row)) {
        const n = typeof v === 'bigint' ? Number(v) : v;
        if (typeof n === 'number' && Number.isFinite(n) && !NOT_STATS.has(k)) raw[k] = n;
      }
      return [
        {
          date: row.match_date,
          competitionCode: league ?? row.competition_uid ?? 'liga',
          playerId: toId(String(row.player_id)),
          name: row.player_name,
          position: row.position ?? null,
          raw,
        },
      ];
    });
  } catch (cause) {
    console.error('PEL-ARC-001 archivo privado de jugadores:', cause);
    return [];
  }
}

export interface ClubPlayers {
  ctx: ClubContext;
  raw: RawRow[];
  sheets: SheetRow[];
  profiles: ProfileRow[];
  /** Métricas propias por jugador (`league_player_projection`): {id: {stat_id: valor}}. */
  projection: Record<string, Record<string, number>>;
}

/** Todo lo de los jugadores del club en el archivo (liga, copas nacionales y CONMEBOL). null si no está. */
export const loadClubPlayers = cache(async (uid: string): Promise<ClubPlayers | null> => {
  const ctx = await contextOf(uid);
  if (!ctx) return null;
  const isMine = nameMatcher(ctx.names);
  const [lines, profiles, projection, raw] = await Promise.all([
    readScoped(uid, 'league_player_line', lineSchema, { cups: true, league: ctx.league }),
    profileRows(uid),
    readScoped(uid, 'league_player_projection', projectionSchema, { league: ctx.league }),
    rawRows(uid, isMine, ctx.league),
  ]);
  const metrics: Record<string, Record<string, number>> = {};
  for (const { row } of projection) {
    if (!isMine(row.team_name) || row.value === null) continue;
    metrics[row.player_id] = { ...metrics[row.player_id], [row.stat_id]: row.value };
  }
  return {
    ctx,
    raw,
    sheets: lines.flatMap(({ row, league }): SheetRow[] =>
      isMine(row.team_name)
        ? [
            {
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
            },
          ]
        : [],
    ),
    profiles: profiles.filter((p) => isMine(p.team)),
    projection: metrics,
  };
});
