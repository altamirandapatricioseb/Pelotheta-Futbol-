import { StatsLab } from '@/components/stats/stats-lab';
import { styleAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';

import { ErrorNotice } from '@/components/error-notice';
import { AlternativesView } from '@/components/models/alternatives-view';
import { ModelHeader } from '@/components/models/common';
import { getAlternatives, getMarketValues, getModelRun } from '@/lib/data/models';
import { getCatalog } from '@/lib/data/catalog';
import { getPlayerMaster } from '@/lib/data/players';
import { parseId } from '@/lib/models/ids';
import { playerFacts } from '@/lib/models/styles';
import { getSelectedTeam } from '@/lib/selected-team';
import { requireLiveSeason } from '@/lib/selected-season';

export const metadata: Metadata = {
  description:
    'Alternativas para cada jugador con K-means: de otro club 1 a 1, en dupla o dentro del plantel, de la más parecida a la menos.',
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AlternativasPage({ searchParams }: PageProps) {
  await requireLiveSeason();
  const [team, raw] = await Promise.all([getSelectedTeam(), searchParams]);
  const requested = parseId(Array.isArray(raw.jugador) ? raw.jugador[0] : raw.jugador);
  const [run, data, values, master, catalog] = await Promise.all([
    getModelRun(team, 'alternativas'),
    getAlternatives(team),
    getMarketValues(team),
    getPlayerMaster(team, 'todas'),
    getCatalog('player'),
  ]);
  const facts = playerFacts(
    data.ok ? data.data.styles : [],
    master.ok ? master.data : [],
    values.ok ? values.data.rows : [],
    !team.isBoca,
  );
  // Nombres de las estadísticas: las del perfil público (resto de los clubes) vienen en el run; el catálogo manda en Boca.
  const features = (run.ok && Array.isArray(run.data?.params.features) ? run.data.params.features : []) as {
    id: string;
    label: string;
  }[];
  const labels = {
    ...Object.fromEntries(features.map((f) => [f.id, f.label])),
    ...Object.fromEntries((catalog.ok ? catalog.data : []).map((s) => [s.id, s.short || s.name])),
  };
  return (
    <div className="grid gap-6">
      <ModelHeader title="Alternativas" subtitle={`${team.name} · elegí un jugador y mirá quién juega parecido`} />
      {!run.ok ? (
        <ErrorNotice code={run.code} />
      ) : !data.ok ? (
        <ErrorNotice code={data.code} />
      ) : (
        <AlternativesView
          key={requested === null ? 'inicio' : String(requested)}
          team={team.name}
          run={run.data}
          {...data.data}
          initialPlayer={requested}
          facts={facts}
        />
      )}
      <StatsLab analyses={styleAnalyses(data.ok ? data.data.styles : [], labels)} />
    </div>
  );
}
