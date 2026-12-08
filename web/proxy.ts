import { NextResponse, type NextRequest } from 'next/server';

import { parseSeason, SEASON, SEASON_COOKIE } from '@/lib/season';
import { isScannerPath } from '@/lib/security/blocklist';
import { BOCA_UID, CLUB_UID_RE, TEAM_COOKIE } from '@/lib/team-cookie';
import { buildCsp, createNonce } from '@/lib/security/csp';

// El proxy (antes "middleware") agrega la CSP con nonce y corta con 404 las sondas de escáneres
// (lib/security/blocklist.ts). Ninguna protección del
// sistema depende de él: la última línea de defensa es la RLS de la base (sección 14.3,
// por vulnerabilidades como CVE-2025-29927, que permitía saltear el middleware).
// Fichas y desgloses: el id (partido, jugador) es del club elegido. El club va en la URL (`?club=`) para
// que un enlace compartido muestre lo mismo a quien lo abra, aunque tenga otro club elegido. Lo mismo la
// temporada (`?temporada=`) cuando no es la en curso: un partido de 2019 no está en los archivos de hoy.
const DETAIL = /^\/(partido|jugador|valor|alternativas|estadistica)\/[^/]+$|^\/ojeador\/informe$/;

export function proxy(request: NextRequest) {
  if (isScannerPath(request.nextUrl.pathname)) return new NextResponse(null, { status: 404 });
  const chosen = request.cookies.get(TEAM_COOKIE)?.value;
  let club: string | null = null;
  let season: string | null = null;
  if (DETAIL.test(request.nextUrl.pathname)) {
    club = request.nextUrl.searchParams.get('club');
    season = request.nextUrl.searchParams.get(SEASON_COOKIE);
    const savedSeason = parseSeason(request.cookies.get(SEASON_COOKIE)?.value);
    const missingSeason = season === null && savedSeason !== SEASON;
    if (club === null || !CLUB_UID_RE.test(club) || missingSeason) {
      const url = request.nextUrl.clone();
      if (club === null || !CLUB_UID_RE.test(club))
        url.searchParams.set('club', chosen && CLUB_UID_RE.test(chosen) ? chosen : BOCA_UID);
      if (missingSeason) url.searchParams.set(SEASON_COOKIE, String(savedSeason));
      return NextResponse.redirect(url, 307);
    }
    // Esta respuesta ya se arma con el club del enlace; la cookie lo deja elegido para el resto.
    if (club !== chosen) request.cookies.set(TEAM_COOKIE, club);
    else club = null;
    season = season === null ? null : String(parseSeason(season));
    if (season !== null && Number(season) !== savedSeason) request.cookies.set(SEASON_COOKIE, season);
    else season = null;
  }
  const nonce = createNonce();
  const supabaseOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://invalid.supabase.co').origin;
  const csp = buildCsp({ nonce, isDev: process.env.NODE_ENV === 'development', supabaseOrigin });

  // Next.js lee el nonce de la cabecera CSP del request y lo aplica a sus propios scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  if (club) response.cookies.set(TEAM_COOKIE, club, { path: '/', maxAge: 31_536_000, sameSite: 'lax' });
  if (season) response.cookies.set(SEASON_COOKIE, season, { path: '/', maxAge: 31_536_000, sameSite: 'lax' });
  return response;
}

export const config = {
  matcher: [
    {
      // Archivos estáticos e imágenes no necesitan CSP (no son documentos HTML).
      source: '/((?!_next/static|_next/image|favicon.ico|brand/).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
