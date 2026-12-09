import type { Metadata } from 'next';

import { LandingBar } from '@/components/showcase/landing-bar';
import { TeamChooser } from '@/components/showcase/team-chooser';
import { getChooserCountries } from '@/lib/data/chooser';
import { listSeasons } from '@/lib/data/parquet';
import { SEASON } from '@/lib/season';
import { CLUB_UID_RE } from '@/lib/team-cookie';

export const metadata: Metadata = {
  description: 'Elegí país, categoría, equipo y temporada para entrar a las interfaces de Pelotheta Θ.',
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// Los parámetros de la URL se resuelven en el cliente contra la lista cerrada de clubes con datos; las
// temporadas del club elegido se leen acá (el archivo de cada año pasado).
export default async function Page({ searchParams }: PageProps) {
  const { equipo } = await searchParams;
  const uid = typeof equipo === 'string' && CLUB_UID_RE.test(equipo) ? equipo : null;
  const [countries, seasons] = await Promise.all([
    getChooserCountries(),
    uid ? listSeasons(uid).catch(() => [SEASON]) : Promise.resolve([SEASON]),
  ]);
  return (
    <>
      <LandingBar back />
      <TeamChooser countries={countries} seasons={seasons} />
    </>
  );
}
