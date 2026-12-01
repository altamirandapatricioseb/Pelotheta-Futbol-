import { type Id, ID_RE, toId } from '@/lib/team-cookie';

/** Id de jugador de una URL: decodificado, validado con ID_RE y con los solo dígitos como número; si no, null. */
export function parseId(raw: string | null | undefined): Id | null {
  if (!raw) return null;
  try {
    const id = decodeURIComponent(raw);
    return ID_RE.test(id) ? toId(id) : null;
  } catch {
    return null; // %E0 suelto: no es un id
  }
}
