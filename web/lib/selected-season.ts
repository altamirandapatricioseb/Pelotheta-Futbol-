import 'server-only';

import { cookies } from 'next/headers';
import { cache } from 'react';

import { redirect } from 'next/navigation';

import { parseSeason, SEASON, SEASON_COOKIE } from '@/lib/season';

/** La temporada elegida en el selector (cookie); la en curso si no hay o fuera de un pedido (tests). */
export const getSelectedSeason = cache(async (): Promise<number> => {
  try {
    return parseSeason((await cookies()).get(SEASON_COOKIE)?.value);
  } catch {
    return parseSeason(null);
  }
});

/** Las interfaces de modelos y Actualizar son solo de la temporada en curso: con una cerrada, a Gráficos. */
export async function requireLiveSeason(): Promise<void> {
  if ((await getSelectedSeason()) !== SEASON) redirect('/graficos');
}
