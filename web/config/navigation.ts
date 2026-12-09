// Las interfaces del header: las 6 de la sección 9.1, los modelos (valor, alternativas, predictor, ojeador) y «Actualizar» (9.11).
export interface InterfaceLink {
  href: string;
  label: string;
  icon:
    | 'graficos'
    | 'equipo'
    | 'jugadores'
    | 'situaciones'
    | 'comparar'
    | 'valor'
    | 'alternativas'
    | 'predictor'
    | 'ojeador'
    | 'actualizar';
  /** Solo en la temporada en curso: los modelos y la actualización no tienen sentido en una cerrada. */
  live?: true;
}

export const INTERFACES: readonly InterfaceLink[] = [
  { href: '/graficos', label: 'Gráficos', icon: 'graficos' },
  { href: '/equipo', label: 'Equipo', icon: 'equipo' },
  { href: '/jugadores', label: 'Jugadores', icon: 'jugadores' },
  { href: '/situaciones', label: 'Situaciones', icon: 'situaciones' },
  { href: '/comparar', label: 'Comparar', icon: 'comparar' },
  { href: '/valor', label: 'Valor', icon: 'valor', live: true },
  { href: '/alternativas', label: 'Alternativas', icon: 'alternativas', live: true },
  { href: '/predictor', label: 'Predictor', icon: 'predictor', live: true },
  { href: '/ojeador', label: 'Ojeador', icon: 'ojeador', live: true },
  { href: '/actualizar', label: 'Actualizar', icon: 'actualizar', live: true },
];

/** Las pestañas de una temporada: en una cerrada, sin las `live`. */
export const interfacesFor = (past: boolean): readonly InterfaceLink[] =>
  past ? INTERFACES.filter((i) => !i.live) : INTERFACES;

/** La pestaña activa: coincidencia exacta para el inicio y por prefijo para el resto. */
export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
