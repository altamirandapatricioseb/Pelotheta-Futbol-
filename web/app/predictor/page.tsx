import { StatsLab } from '@/components/stats/stats-lab';
import { predictorAnalyses } from '@/lib/models/analyses';
import { getTeamMatches } from '@/lib/data/team';
import type { Metadata } from 'next';

import { ErrorNotice } from '@/components/error-notice';
import { ModelHeader } from '@/components/models/common';
import { PredictorView } from '@/components/models/predictor-view';
import { getModelRun, getPredictions, getStatTests } from '@/lib/data/models';
import { getSelectedTeam } from '@/lib/selected-team';
import { SEASON } from '@/lib/season';

export const metadata: Metadata = {
  description:
    'Predictor de partidos con Poisson: probabilidad de ganar, empatar y perder, marcadores posibles, backtest y pruebas de hipótesis.',
};

export default async function PredictorPage() {
  const team = await getSelectedTeam();
  const [run, data, tests, matches] = await Promise.all([
    getModelRun(team, 'predictor_partido'),
    getPredictions(team),
    getStatTests(team),
    getTeamMatches(team),
  ]);
  return (
    <div className="grid gap-6">
      <ModelHeader title="Predictor" subtitle={`${team.name} · liga ${String(SEASON)} · modelo de Poisson`} />
      {!run.ok ? (
        <ErrorNotice code={run.code} />
      ) : !data.ok ? (
        <ErrorNotice code={data.code} />
      ) : (
        <PredictorView
          team={data.data.teamName}
          run={run.data}
          predictions={data.data.predictions}
          strengths={data.data.strengths}
          tests={tests.ok ? tests.data : []}
          nextRival={data.data.nextRival}
        />
      )}
      {matches.ok ? <StatsLab analyses={predictorAnalyses(matches.data)} /> : null}
    </div>
  );
}
