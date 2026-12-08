import 'server-only';

import { cookies } from 'next/headers';
import { cache } from 'react';

import { COUNTRIES, listClubs } from '@/lib/data/parquet';
import { SEASON } from '@/lib/season';
import { getSelectedSeason } from '@/lib/selected-season';
import { BOCA_UID, CLUB_UID_RE, TEAM_COOKIE } from '@/lib/team-cookie';

export interface SelectedTeam {
  uid: string;
  name: string;
  /** País del club, para el encabezado de las interfaces. */
  country: string | null;
  /** Boca lee su detalle de Supabase; el resto de los clubes, del archivo abierto en Parquet. Misma forma. */
  isBoca: boolean;
}

export const BOCA: SelectedTeam = { uid: BOCA_UID, name: 'Boca Juniors', country: 'Argentina', isBoca: true };

/** El equipo elegido en el selector (cookie), con su nombre del archivo abierto. En una temporada pasada
 * Boca también lee el archivo abierto: Supabase guarda solo la en curso. */
export const getSelectedTeam = cache(async (): Promise<SelectedTeam> => {
  const raw = (await cookies()).get(TEAM_COOKIE)?.value;
  const team = !raw || raw === BOCA_UID || !CLUB_UID_RE.test(raw) ? BOCA : await teamFromUid(raw);
  return team.isBoca && (await getSelectedSeason()) !== SEASON ? { ...team, isBoca: false } : team;
});

/** El club de un id estable (`bra-flamengo`); Boca si el archivo no lo conoce. */
export async function teamFromUid(uid: string): Promise<SelectedTeam> {
  if (uid === BOCA_UID) return BOCA;
  const code = uid.slice(0, 3).toUpperCase();
  const country = COUNTRIES[code] ?? null;
  const clubs = await listClubs(code);
  if (!clubs.ok) return { uid, name: uid, country, isBoca: false }; // archivo caído: la página muestra el error
  const found = clubs.data.find((c) => c.uid === uid);
  return found ? { uid, name: found.name, country, isBoca: false } : BOCA;
}
