import 'server-only';

import { cookies } from 'next/headers';
import { cache } from 'react';

import { parseSeason, SEASON_COOKIE } from '@/lib/season';

/** La temporada elegida en el selector (cookie); la en curso si no hay o fuera de un pedido (tests). */
export const getSelectedSeason = cache(async (): Promise<number> => {
  try {
    return parseSeason((await cookies()).get(SEASON_COOKIE)?.value);
  } catch {
    return parseSeason(null);
  }
});
