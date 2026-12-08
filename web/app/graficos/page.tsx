import type { Metadata } from 'next';

import { Landing } from '@/components/charts/landing';
import { getChartCatalog } from '@/lib/data/charts';
import { getLandingData } from '@/lib/data/landing';
import { ErrorNotice } from '@/components/error-notice';
import { getSelectedSeason } from '@/lib/selected-season';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';

export const metadata: Metadata = {
  description: `El club elegido en la temporada ${String(SEASON)} en más de 90 gráficos por categoría: forma, goles, xG, posesión, defensa, pelota parada, jugadores, competición, métricas propias y proyección.`,
};

export default async function Page() {
  const [team, season] = await Promise.all([getSelectedTeam(), getSelectedSeason()]);
  const [data, charts] = await Promise.all([
    getLandingData(team),
    getChartCatalog(team.isBoca ? undefined : team.name),
  ]);
  // Sin datos del club, cada tarjeta muestra su «sin datos»; el aviso es solo para una fuente caída.
  if (!data || !charts.ok) {
    return <ErrorNotice code={team.isBoca || !charts.ok ? 'PEL-DB-001' : 'PEL-ARC-001'} />;
  }
  return <Landing data={data} charts={charts.data} season={season} />;
}
