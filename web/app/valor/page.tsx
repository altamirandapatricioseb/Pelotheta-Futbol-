import { StatsLab } from '@/components/stats/stats-lab';
import { valueAnalyses } from '@/lib/models/analyses';
import type { Metadata } from 'next';

import { ErrorNotice } from '@/components/error-notice';
import { ModelHeader } from '@/components/models/common';
import { ValueView } from '@/components/models/value-view';
import { getMarketValues, getModelRun } from '@/lib/data/models';
import { getSelectedTeam } from '@/lib/selected-team';
import { requireLiveSeason } from '@/lib/selected-season';

export const metadata: Metadata = {
  description:
    'Valor de mercado de cada jugador contra el que espera una regresión entrenada con toda la liga (edad, posición, contrato, club) y ajustada por rendimiento.',
};

export default async function ValorPage() {
  await requireLiveSeason();
  const team = await getSelectedTeam();
  const [run, values] = await Promise.all([getModelRun(team, 'valor_mercado'), getMarketValues(team)]);
  return (
    <div className="grid gap-6">
      <ModelHeader
        title="Valor"
        subtitle={`${team.name} · lo que vale en el mercado contra lo que se esperaría por edad, contrato, club y rendimiento`}
      />
      {!run.ok ? (
        <ErrorNotice code={run.code} />
      ) : !values.ok ? (
        <ErrorNotice code={values.code} />
      ) : (
        <>
          <ValueView run={run.data} rows={values.data.rows} coefs={values.data.coefs} />
          <StatsLab analyses={valueAnalyses(values.data.rows)} />
        </>
      )}
    </div>
  );
}
