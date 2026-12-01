// Cookie del equipo elegido en el selector (/elegir): la leen todas las interfaces y el header.
// Sin cookie, o con un valor que no es un id de club, se muestra Boca.
export const TEAM_COOKIE = 'equipo';
export const BOCA_UID = 'arg-boca-juniors';
export const CLUB_UID_RE = /^[a-z]{3}-[a-z0-9-]{1,80}$/;

/** Id de partido o jugador: número en Boca (Supabase), texto de la fuente en el resto de los clubes. */
export type Id = number | string;

/** Id de una URL ya decodificada: los solo dígitos son número, así Boca y Bzzoiro coinciden. */
export const toId = (raw: string): Id => (/^\d{1,9}$/.test(raw) ? Number(raw) : raw);

/** Ids aceptados en la URL: números, ids de fuente (`ss123`, `egdchha`) y claves por nombre (`agustin rossi`). */
export const ID_RE = /^[\p{L}\p{N} ._|'-]{1,120}$/u;
