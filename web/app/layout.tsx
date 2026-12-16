import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Montserrat, Noto_Sans } from 'next/font/google';
import { cookies } from 'next/headers';
import Link from 'next/link';

import { SystemMark, TeamMark } from '@/components/header/brand-marks';
import { SeasonPicker } from '@/components/header/season-picker';
import { SiteHeader } from '@/components/header/site-header';
import { MotionProvider } from '@/components/motion-provider';
import { listSeasons, seasonGapsOf } from '@/lib/data/parquet';
import { getSelectedSeason } from '@/lib/selected-season';
import { SEASON } from '@/lib/season';
import { getSelectedTeam } from '@/lib/selected-team';
import { THEME_COOKIE } from '@/lib/theme';
import { siteDescription, SYSTEM_NAME } from '@/config/brand';

import './globals.css';

// next/font descarga las fuentes en el build y las sirve desde el propio sitio:
// no hay requests a Google desde el navegador del visitante (privacidad y CSP 'self').
const montserrat = Montserrat({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-montserrat',
  display: 'swap',
});

// Respaldo solo para letras griegas (Θ del nombre, α, β y λ de las métricas).
const greek = Noto_Sans({
  subsets: ['greek'],
  weight: ['400', '700', '800'],
  variable: '--font-greek',
  display: 'swap',
});

// Render dinámico en todas las páginas: lo exige el nonce de la CSP, que cambia en cada
// request. Los datos igual se cachean 6 horas (ver lib/supabase/server.ts).
export const dynamic = 'force-dynamic';

// El enlace compartido de una página sin metadata propia describe al club elegido.
export async function generateMetadata(): Promise<Metadata> {
  const team = await getSelectedTeam();
  return { ...metadata, description: siteDescription(team.name) };
}

const metadata: Metadata = {
  title: SYSTEM_NAME,
  icons: {
    // El PNG es para los navegadores sin favicon SVG.
    icon: [
      { url: '/brand/pelotheta-futbol.svg', type: 'image/svg+xml' },
      { url: '/brand/pelotheta-futbol.png', type: 'image/png', sizes: '64x64' },
    ],
  },
  robots: { index: true, follow: true },
};

// Las temporadas salen de leer los partidos de años pasados: llegan después, sin frenar la página.
async function Seasons({ uid, selected }: { uid: string; selected: number }) {
  // Sin el archivo (caído), el selector no aparece: queda la temporada en curso.
  const [seasons, gaps] = await Promise.all([
    listSeasons(uid).catch(() => []),
    seasonGapsOf(uid).catch(() => ({})),
  ]);
  return <SeasonPicker seasons={seasons} selected={selected} gaps={gaps} />;
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Tema elegido con el botón del header; sin cookie, manda la preferencia del sistema.
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = saved === 'dark' || saved === 'light' ? saved : undefined;
  const team = await getSelectedTeam();
  const season = await getSelectedSeason();
  return (
    <html lang="es-AR" className={`${montserrat.variable} ${greek.variable}`} data-theme={theme}>
      <body className="antialiased">
        <a href="#contenido" className="skip-link">
          Saltar al contenido
        </a>
        <MotionProvider>
          <SiteHeader
            teamMark={<TeamMark name={team.name} />}
            systemMark={<SystemMark />}
            past={season !== SEASON}
            seasonPicker={
              <Suspense>
                <Seasons uid={team.uid} selected={season} />
              </Suspense>
            }
          />
          <main id="contenido" className="page" tabIndex={-1}>
            {children}
          </main>
        </MotionProvider>
        <footer className="page pt-0 pb-10 text-sm text-muted">
          Proyecto de portfolio sin fines comerciales. Datos de partidos: Promiedos (estadísticas de Opta) y, en las
          ligas que no cubre, Wikipedia y Comunidad FUTVE. Las interfaces se publican por etapas.{' '}
          <Link href="/privacidad" className="focus-ring underline">
            Privacidad
          </Link>{' '}
          ·{' '}
          <Link href="/estado" className="focus-ring underline">
            Estado
          </Link>{' '}
          ·{' '}
          <Link href="/api-docs" className="focus-ring underline">
            API
          </Link>{' '}
          ·{' '}
          <Link href="/soporte" className="focus-ring underline">
            Soporte
          </Link>
        </footer>
      </body>
    </html>
  );
}
