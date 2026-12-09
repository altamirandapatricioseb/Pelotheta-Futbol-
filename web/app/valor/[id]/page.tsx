import type { Metadata } from 'next';
import Link from 'next/link';

import { ErrorNotice } from '@/components/error-notice';
import { ModelHeader, WaitingData } from '@/components/models/common';
import { ValuePlayer } from '@/components/models/value-player';
import { getLeaguePool, getMarketValues, getModelRun, type ModelRun, type ValueRow } from '@/lib/data/models';
import { getPlayerMaster } from '@/lib/data/players';
import { parseId } from '@/lib/models/ids';
import { getSelectedTeam } from '@/lib/selected-team';
import { findByName } from '@/lib/stats/player-match';
import { requireLiveSeason } from '@/lib/selected-season';

export const metadata: Metadata = {
  description: 'Valor de mercado de un jugador: cuánto se esperaría y por qué, su historial y sus comparables.',
};

export default async function ValorJugadorPage({ params }: { params: Promise<{ id: string }> }) {
  await requireLiveSeason();
  const [team, { id }] = await Promise.all([getSelectedTeam(), params]);
  const playerId = parseId(id);
  const [run, values, pool, master] = await Promise.all([
    getModelRun(team, 'valor_mercado'),
    getMarketValues(team),
    getLeaguePool(team),
    getPlayerMaster(team, 'todas'),
  ]);
  if (!run.ok) return <ErrorNotice code={run.code} />;
  if (!values.ok) return <ErrorNotice code={values.code} />;
  const same = (x: { playerId: unknown }) => playerId !== null && String(x.playerId) === String(playerId);
  const player = master.ok ? master.data.find(same) : undefined;
  // El id puede ser el de la ficha y la fila de valor tener otro (fuentes distintas): se cruza por nombre.
  const found =
    values.data.rows.find(same) ??
    (player && !team.isBoca ? findByName(values.data.rows, player.name, (r) => r.name) : undefined);
  // Sin fila de valor, la misma pantalla con lo que se sabe del jugador y cada tarjeta con su vacío.
  const row: ValueRow | undefined =
    found ??
    (player && {
      playerId: player.playerId,
      name: player.name,
      position: player.position,
      actual: null,
      predicted: null,
      low: null,
      high: null,
      residualPct: null,
      features: {},
      detail: {
        average: null,
        market: null,
        effects: {},
        age: player.age,
        contractYears: null,
        foreign: null,
        clubRest: null,
        performance: { minutos: player.minutes },
        comparables: [],
        history: [],
      },
    });
  if (!row) {
    return (
      <div className="grid gap-6">
        <ModelHeader title="Valor" subtitle={team.name} />
        <WaitingData title="No encontramos a este jugador" message={`No está en el plantel de ${team.name}.`}>
          <Link href="/valor" className="chip focus-ring w-fit">
            ← Volver a Valor
          </Link>
        </WaitingData>
      </div>
    );
  }
  const model: ModelRun = run.data ?? {
    model: 'valor_mercado',
    status: 'sin_datos',
    n: 0,
    metrics: {},
    params: {},
    message: 'Todavía no corrió el pipeline con el paso de modelos.',
    trainedAt: null,
  };
  return (
    <div className="grid gap-6">
      <ModelHeader title="Valor" subtitle={`${team.name} · ${row.name}: cuánto vale y por qué`} />
      <ValuePlayer
        run={model}
        row={row}
        rows={values.data.rows}
        coefs={values.data.coefs}
        pool={pool.ok ? pool.data : []}
        country={team.country}
      />
    </div>
  );
}
