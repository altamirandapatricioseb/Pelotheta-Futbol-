import { clubRedirect } from '@/lib/club-redirect';

/** /club/<uid>/partido/<id>: elige el club y abre la ficha de partido de siempre. */
// Next ya entrega el parámetro decodificado.
export async function GET(request: Request, { params }: { params: Promise<{ uid: string; mid: string }> }) {
  const { uid, mid } = await params;
  return clubRedirect(request, uid, (id = '') => `/partido/${encodeURIComponent(id)}`, mid);
}
