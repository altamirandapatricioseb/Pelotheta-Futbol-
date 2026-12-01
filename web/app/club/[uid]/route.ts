import { clubRedirect } from '@/lib/club-redirect';

/** /club/<uid>: elige el club y abre Equipo, la misma interfaz de todos los clubes. */
export async function GET(request: Request, { params }: { params: Promise<{ uid: string }> }) {
  const { uid } = await params;
  return clubRedirect(request, uid, () => '/equipo');
}
