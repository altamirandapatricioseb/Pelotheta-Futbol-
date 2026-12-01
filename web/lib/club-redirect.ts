import 'server-only';

import { NextResponse } from 'next/server';

import { teamFromUid } from '@/lib/selected-team';
import { CLUB_UID_RE, ID_RE, TEAM_COOKIE } from '@/lib/team-cookie';

// Las direcciones viejas de la ficha de club (/club/<uid>/…) ya no tienen páginas propias: eligen el club
// (la misma cookie que el selector) y llevan a la interfaz única, que muestra los datos de ese club.
export async function clubRedirect(request: Request, uid: string, path: (id?: string) => string, id?: string) {
  const valid = CLUB_UID_RE.test(uid) && (id === undefined || ID_RE.test(id));
  if (!valid) return new NextResponse('Dirección inválida', { status: 404 });
  const team = await teamFromUid(uid);
  // 307 y sin caché: una redirección permanente quedaría guardada en el navegador y la próxima visita no
  // volvería a fijar el club.
  const url = new URL(path(id), request.url);
  if (url.pathname !== '/equipo') url.searchParams.set('club', team.uid); // fichas: el club va en la URL
  const response = NextResponse.redirect(url, 307);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(TEAM_COOKIE, team.uid, { path: '/', maxAge: 31_536_000, sameSite: 'lax' });
  return response;
}
