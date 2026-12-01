import type { Metadata } from 'next';
import Link from 'next/link';

import { ErrorNotice } from '@/components/error-notice';
import { ModelHeader, WaitingData } from '@/components/models/common';
import { ValuePlayer } from '@/components/models/value-player';
import { getLeaguePool, getMarketValues, getModelRun } from '@/lib/data/models';
import { parseId } from '@/lib/models/ids';
import { getSelectedTeam } from '@/lib/selected-team';

export const metadata: Metadata = {
  description: 'Valor de mercado de un jugador: cuánto se esperaría y por qué, su historial y sus comparables.',
};

export default async function ValorJugadorPage({ params }: { params: Promise<{ id: string }> }) {
  const [team, { id }] = await Promise.all([getSelectedTeam(), params]);
  const playerId = parseId(id);
  const [run, values, pool] = await Promise.all([
    getModelRun(team, 'valor_mercado'),
    getMarketValues(team),
    getLeaguePool(team),
  ]);
  if (!run.ok) return <ErrorNotice code={run.code} />;
  if (!values.ok) return <ErrorNotice code={values.code} />;
  const row = playerId === null ? undefined : values.data.rows.find((r) => String(r.playerId) === String(playerId));
  if (!run.data || !row) {
    return (
      <div className="grid gap-6">
        <ModelHeader title="Valor" subtitle={team.name} />
        <WaitingData
          title="Sin datos de valor para este jugador"
          message="No tiene valor de mercado o datos completos."
        >
          <Link href="/valor" className="chip focus-ring w-fit">
            ← Volver a Valor
          </Link>
        </WaitingData>
      </div>
    );
  }
  return (
    <div className="grid gap-6">
      <ModelHeader title="Valor" subtitle={`${team.name} · ${row.name}: cuánto vale y por qué`} />
      <ValuePlayer
        run={run.data}
        row={row}
        rows={values.data.rows}
        coefs={values.data.coefs}
        pool={pool.ok ? pool.data : []}
        country={team.country}
      />
    </div>
  );
}
