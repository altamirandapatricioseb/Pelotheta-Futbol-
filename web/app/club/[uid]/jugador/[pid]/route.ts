import { clubRedirect } from '@/lib/club-redirect';

/** /club/<uid>/jugador/<id>: elige el club y abre la ficha de jugador de siempre. */
// Next ya entrega el parámetro decodificado.
export async function GET(request: Request, { params }: { params: Promise<{ uid: string; pid: string }> }) {
  const { uid, pid } = await params;
  return clubRedirect(request, uid, (id = '') => `/jugador/${encodeURIComponent(id)}`, pid);
}
