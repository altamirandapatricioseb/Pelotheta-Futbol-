import { NextResponse } from 'next/server';

import { parseSeason, SEASON_COOKIE } from '@/lib/season';
import { teamFromUid } from '@/lib/selected-team';
import { CLUB_UID_RE, TEAM_COOKIE } from '@/lib/team-cookie';

const YEAR = { path: '/', maxAge: 31_536_000, sameSite: 'lax' } as const;

/** Último paso del selector: fija club y temporada en el servidor y abre Gráficos. Es una navegación
 * completa (no del router del navegador), así ninguna página guardada del club anterior se reusa. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const uid = params.get('equipo') ?? '';
  if (!CLUB_UID_RE.test(uid)) return new NextResponse('Dirección inválida', { status: 404 });
  const team = await teamFromUid(uid);
  const response = NextResponse.redirect(new URL('/graficos', request.url), 307);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(TEAM_COOKIE, team.uid, YEAR);
  response.cookies.set(SEASON_COOKIE, String(parseSeason(params.get(SEASON_COOKIE))), YEAR);
  return response;
}
