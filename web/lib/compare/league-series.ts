// Jugadores de otros clubes de la liga en Comparar (ids `liga-…`): su serie partido a partido para el
// desglose y las pruebas de dos muestras. Puro: las filas llegan ya leídas del archivo (lib/data/compare.ts).

import { searchable } from '@/lib/compare/compare';
import type { TeamMatchRow } from '@/lib/stats/catalog';
import { clubLines, type PlayerLine, type RawRow, type SheetRow } from '@/lib/stats/player-match';
import type { Id } from '@/lib/team-cookie';

export const LEAGUE_PREFIX = 'liga-';

/** Fila de la planilla o del crudo con el club que la juega. */
export type TeamSheet = SheetRow & { team: string };
export type TeamRaw = RawRow & { team: string };

export interface LeagueSources {
  profiles: readonly { playerId: Id; name: string; team: string }[];
  sheets: readonly TeamSheet[];
  raw: readonly TeamRaw[];
}

export const isLeagueId = (id: Id): id is string => typeof id === 'string' && id.startsWith(LEAGUE_PREFIX);

/**
 * Nombre y club de un id `liga-…`: `liga-<club>|<clave>` sale de la planilla (`leagueSheetRows`, ligas sin
 * perfiles); `liga-<id>`, del perfil o del crudo (id de Bzzoiro).
 */
export function whoIs(id: string, src: LeagueSources): { key: string; name: string; team: string } | null {
  const rest = id.slice(LEAGUE_PREFIX.length);
  const bar = rest.indexOf('|');
  if (bar >= 0) {
    const club = rest.slice(0, bar);
    const key = rest.slice(bar + 1);
    const hit = src.sheets.find((s) => s.playerKey === key && searchable(s.team) === club);
    return hit ? { key, name: hit.name, team: hit.team } : null;
  }
  const hit = src.profiles.find((p) => String(p.playerId) === rest) ?? src.raw.find((r) => String(r.playerId) === rest);
  return hit ? { key: rest, name: hit.name, team: hit.team } : null;
}

/**
 * Filas por partido de un jugador de otro club: el crudo con su id (si la web tiene el token) y la planilla
 * de su club con su clave o su nombre, unidas como las del plantel (`clubLines`) sobre los partidos de su club.
 */
export function rivalLines(
  who: { key: string; name: string },
  isTeam: (team: string) => boolean,
  src: LeagueSources,
  matches: readonly TeamMatchRow[],
): PlayerLine[] {
  const same = (name: string) => searchable(name) === searchable(who.name);
  const raw = src.raw.filter((r) => String(r.playerId) === who.key || (isTeam(r.team) && same(r.name)));
  const sheets = src.sheets.filter((s) => isTeam(s.team) && (s.playerKey === who.key || same(s.name)));
  return clubLines({ raw, sheets, profiles: [] }, new Map(matches.map((m) => [m.date, m])));
}
