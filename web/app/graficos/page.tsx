import type { Metadata } from 'next';

import { Landing } from '@/components/charts/landing';
import { getChartCatalog } from '@/lib/data/charts';
import { getClubLandingData, getLandingData } from '@/lib/data/landing';
import { ErrorNotice } from '@/components/error-notice';
import { ClubInterface } from '@/components/club/club-interface';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';

export const metadata: Metadata = {
  description: `Boca Juniors ${String(SEASON)} en más de 90 gráficos por categoría: forma, goles, xG, posesión, defensa, pelota parada, jugadores, competición, métricas propias y proyección.`,
};

export default async function Page() {
  const team = await getSelectedTeam();
  if (!team.isBoca) {
    const [club, charts] = await Promise.all([getClubLandingData(team.uid, team.name), getChartCatalog()]);
    // Sin partidos con estadísticas en el archivo, quedan los datos de temporada de su ficha.
    if (!club || !charts.ok) return <ClubInterface view="graficos" uid={team.uid} />;
    return <Landing data={club} charts={charts.data} />;
  }
  const [data, charts] = await Promise.all([getLandingData(), getChartCatalog()]);
  if (!data || !charts.ok) {
    return <ErrorNotice code={'PEL-DB-001'} />;
  }
  return <Landing data={data} charts={charts.data} />;
}
