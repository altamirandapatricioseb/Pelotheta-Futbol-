import type { Metadata } from 'next';
import Link from 'next/link';

import { ErrorNotice } from '@/components/error-notice';
import { AlternativeDetail } from '@/components/models/alternative-detail';
import { ModelHeader, WaitingData } from '@/components/models/common';
import { getAlternatives, getMarketValues, getModelRun, type StyleRow } from '@/lib/data/models';
import { getPlayerMaster } from '@/lib/data/players';
import { parseId } from '@/lib/models/ids';
import { MIN_MINUTES, playerFacts } from '@/lib/models/styles';
import { getSelectedTeam } from '@/lib/selected-team';
import { requireLiveSeason } from '@/lib/selected-season';

export const metadata: Metadata = {
  description: 'Desglose de una alternativa: perfil, qué se gana y qué se pierde, y precio contra parecido.',
};

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AlternativaPage({ params, searchParams }: PageProps) {
  await requireLiveSeason();
  const [team, { id }, raw] = await Promise.all([getSelectedTeam(), params, searchParams]);
  const playerId = parseId(id);
  const [run, data, values, master] = await Promise.all([
    getModelRun(team, 'alternativas'),
    getAlternatives(team),
    getMarketValues(team),
    getPlayerMaster(team, 'todas'),
  ]);
  if (!run.ok) return <ErrorNotice code={run.code} />;
  if (!data.ok) return <ErrorNotice code={data.code} />;
  const same = (x: { playerId: unknown }) => playerId !== null && String(x.playerId) === String(playerId);
  const player = master.ok ? master.data.find(same) : undefined;
  // Sin perfil de estilo (pocos minutos o liga sin estadísticas), la misma pantalla con lo que se sabe de él.
  const target: StyleRow | undefined =
    data.data.styles.find(same) ??
    (player && {
      playerId: player.playerId,
      name: player.name,
      position: player.position,
      cluster: -1,
      label: 'n/d',
      pc1: 0,
      pc2: 0,
      features: {},
      percentiles: {},
    });
  const options = data.data.alternatives.filter(same).sort((a, b) => b.similarity - a.similarity);
  const chosen =
    options.find((a) => a.section === first(raw.seccion) && String(a.rank) === first(raw.opcion)) ?? options[0] ?? null;
  if (!target) {
    return (
      <div className="grid gap-6">
        <ModelHeader title="Alternativas" subtitle={team.name} />
        <WaitingData title="No encontramos a este jugador" message={`No está en el plantel de ${team.name}.`}>
          <Link href="/alternativas" className="chip focus-ring w-fit">
            ← Volver a Alternativas
          </Link>
        </WaitingData>
      </div>
    );
  }
  const empty =
    run.data?.status === 'ok'
      ? `${target.name} no tiene alternativas: hacen falta ${String(MIN_MINUTES)} minutos con estadísticas para compararlo (los arqueros no entran).`
      : (run.data?.message ?? 'Todavía no corrió el pipeline con el paso de modelos.');
  const fact = playerFacts([target], master.ok ? master.data : [], values.ok ? values.data.rows : [], !team.isBoca)[
    String(target.playerId)
  ];
  return (
    <div className="grid gap-6">
      <ModelHeader title="Alternativas" subtitle={`${team.name} · ${target.name}: la comparación completa`} />
      <AlternativeDetail
        run={run.data}
        target={target}
        targetValue={fact?.value ?? null}
        targetAge={fact?.age ?? null}
        targetMinutes={fact?.minutes ?? null}
        options={options}
        chosen={chosen}
        styles={data.data.styles}
        empty={empty}
      />
    </div>
  );
}
