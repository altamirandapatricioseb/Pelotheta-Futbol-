"""Sección 6.1 aplicada a los datos: tasas por jugador, percentiles por posición y las cuatro
métricas de evolución y proyección, «a la fecha» del último partido cargado.

Las tasas son agregadas (suma sobre suma): un partido de 10 minutos no pesa como uno de 90.
La distribución de referencia es siempre la de temporada de los jugadores de la misma posición
con al menos `MIN_MINUTES`; al comparar bloques se usa esa misma referencia, para que la
diferencia refleje el cambio del jugador y no el del grupo.
"""

from __future__ import annotations

import statistics
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

from pipeline import projection as pj
from sources.promiedos import player_key

MIN_MINUTES = 450  # mínimo para entrar en la distribución de referencia (configurable)
MIN_GROUP = 8  # con menos jugadores en la posición, se usa el resto de los jugadores de campo

Games = Sequence[dict[str, float]]


@dataclass(frozen=True)
class Rate:
    """Una estadística como tasa sobre un grupo de partidos."""

    name: str
    compute: Callable[[Games], float | None]
    higher_is_better: bool = True


def _sum(games: Games, key: str) -> float | None:
    values = [g[key] for g in games if key in g]
    return sum(values) if values else None


def _minutes(games: Games) -> float:
    return sum(g.get("minutes", 0) for g in games)


def per90(key: str) -> Callable[[Games], float | None]:
    def rate(games: Games) -> float | None:
        # Solo los minutos de los partidos donde la fuente publicó la clave.
        covered = [g for g in games if key in g]
        mins = _minutes(covered)
        total = _sum(covered, key)
        return total * 90 / mins if total is not None and mins > 0 else None

    return rate


def ratio(num: str, den: str, min_attempts: float = 10) -> Callable[[Games], float | None]:
    def rate(games: Games) -> float | None:
        both = [g for g in games if num in g and den in g]
        attempts = sum(g[den] for g in both)
        return sum(g[num] for g in both) / attempts * 100 if attempts >= min_attempts else None

    return rate


def average(key: str) -> Callable[[Games], float | None]:
    def rate(games: Games) -> float | None:
        values = [g[key] for g in games if key in g]
        return sum(values) / len(values) if values else None

    return rate


def difference_per90(a: str, b: str) -> Callable[[Games], float | None]:
    def rate(games: Games) -> float | None:
        both = [g for g in games if a in g and b in g]
        mins = _minutes(both)
        return (sum(g[a] for g in both) - sum(g[b] for g in both)) * 90 / mins if mins > 0 else None

    return rate


def sum_per90(*keys: str) -> Callable[[Games], float | None]:
    def rate(games: Games) -> float | None:
        complete = [g for g in games if all(k in g for k in keys)]
        mins = _minutes(complete)
        return sum(g[k] for g in complete for k in keys) * 90 / mins if mins > 0 else None

    return rate


# 6.1.1: estadísticas de cada componente (por 90 salvo los porcentajes). Los pases progresivos
# no tienen fuente: el componente C se arma con lo que hay.
COMPONENTS: dict[str, list[Rate]] = {
    "A": [
        Rate("npg_90", per90("npg")),
        Rate("npxg_90", per90("npxg")),
        Rate("sot_90", per90("shots_on_target")),
        Rate("goals_per_shot", ratio("goals", "shots_total", 5)),
    ],
    "C": [
        Rate("assists_90", per90("assists")),
        Rate("key_passes_90", per90("key_passes")),
        Rate("chances_90", per90("big_chances_created")),
        Rate("xa_90", per90("xa")),
    ],
    "D": [
        Rate("tackles_won_90", per90("tackles_won")),
        Rate("interceptions_90", per90("interceptions")),
        Rate("clearances_90", per90("clearances")),
        Rate("aerial_pct", ratio("aerials_won", "aerials_total")),
        Rate("recoveries_90", per90("recoveries")),
    ],
    "E": [
        Rate("rating", average("rating")),
        Rate("goals_minus_xg_90", difference_per90("goals", "xg")),
        Rate("pass_pct", ratio("passes_accurate", "passes", 50)),
    ],
    "G": [
        Rate("save_pct", ratio("saves", "shots_on_target_faced")),
        Rate("prevented_90", difference_per90("xgot_faced", "goals_conceded")),
        Rate("conceded_90", per90("goals_conceded"), higher_is_better=False),
    ],
}
GOALKEEPER_C = [Rate("pass_pct", ratio("passes_accurate", "passes", 50))]

# 6.1.2: set de Mejoría α por posición (la calificación vale doble).
RATING = Rate("rating", average("rating"))
ALPHA_SETS: dict[str | None, list[tuple[Rate, float]]] = {
    "Delantero": [
        (Rate("npxg_xa_90", sum_per90("npxg", "xa")), 1),
        (Rate("sot_90", per90("shots_on_target")), 1),
        (Rate("dribble_pct", ratio("dribbles_successful", "dribbles_attempted")), 1),
        (RATING, 2),
    ],
    "Mediocampista": [
        (Rate("key_passes_90", per90("key_passes")), 1),
        (Rate("pass_pct", ratio("passes_accurate", "passes", 50)), 1),
        (Rate("recoveries_90", per90("recoveries")), 1),
        (Rate("tackle_pct", ratio("tackles_won", "tackles_attempted")), 1),
        (RATING, 2),
    ],
    "Defensor": [
        (Rate("def_actions_90", sum_per90("interceptions", "clearances", "blocks")), 1),
        (Rate("aerial_pct", ratio("aerials_won", "aerials_total")), 1),
        (Rate("tackle_pct", ratio("tackles_won", "tackles_attempted")), 1),
        (Rate("fouls_90", per90("fouls_committed"), higher_is_better=False), 1),
        (RATING, 2),
    ],
    "Arquero": [
        (Rate("save_pct", ratio("saves", "shots_on_target_faced")), 1),
        (Rate("prevented_90", difference_per90("xgot_faced", "goals_conceded")), 1),
        (Rate("conceded_90", per90("goals_conceded"), higher_is_better=False), 1),
        (RATING, 2),
    ],
}
ALPHA_SETS[None] = ALPHA_SETS["Mediocampista"]


@dataclass
class PlayerSeason:
    player_id: int
    position: str | None
    age: int | None
    games: list[dict[str, float]]  # partidos con minutos, en orden de fecha

    @property
    def minutes(self) -> float:
        return _minutes(self.games)


def _reference(players: Sequence[PlayerSeason], position: str | None) -> list[PlayerSeason]:
    eligible = [p for p in players if p.minutes >= MIN_MINUTES]
    same = [p for p in eligible if p.position == position]
    if len(same) >= MIN_GROUP or position == "Arquero":
        return same or [p for p in players if p.position == position]
    return [p for p in eligible if p.position != "Arquero"]


class _Reference(list[PlayerSeason]):
    """Referencia de una posición con sus distribuciones ya calculadas: se piden cientos de veces por
    jugador y la serie «a la fecha» de toda una liga no terminaba (`dists` se comparte entre clubes
    solo si la bolsa de jugadores es la misma)."""

    def __init__(self, players: Iterable[PlayerSeason], dists: dict[int, list[float]]) -> None:
        super().__init__(players)
        self.dists = dists


def _distribution(reference: Sequence[PlayerSeason], rate: Rate) -> list[float]:
    """Valores de la referencia, ordenados (el percentil cuenta los de abajo con bisección)."""
    cache = getattr(reference, "dists", None)
    if cache is not None and id(rate) in cache:
        return cache[id(rate)]
    values = sorted(v for p in reference if (v := rate.compute(p.games)) is not None)
    if cache is not None:
        cache[id(rate)] = values
    return values


def _component_values(games: Games, rates: Sequence[Rate], reference: Sequence[PlayerSeason]) -> float | None:
    percentiles = [
        pj.percentile_sorted(value, _distribution(reference, rate), rate.higher_is_better)
        for rate in rates
        if (value := rate.compute(games)) is not None and len(_distribution(reference, rate)) >= 2
    ]
    return sum(percentiles) / len(percentiles) if percentiles else None


def index_for(
    games: Games,
    player: PlayerSeason,
    reference: Sequence[PlayerSeason],
    share: float | None,
    shares: list[float],
    components_out: dict[str, float | None] | None = None,
) -> tuple[float | None, float]:
    """Índice de rendimiento de un grupo de partidos frente a la referencia de temporada.

    Si se pasa `components_out`, se completa con los componentes (percentiles de A, C, D, E y P):
    son el radar del gráfico 81.
    """
    goalkeeper = player.position == "Arquero"
    weights = pj.WEIGHTS.get(player.position, pj.WEIGHTS[None])
    components: dict[str, float | None] = {}
    for comp in weights:
        if comp == "P":
            components["P"] = (
                pj.percentile(share, shares, True) if share is not None and len(shares) >= 2 else None
            )
        elif comp == "C" and goalkeeper:
            components["C"] = _component_values(games, GOALKEEPER_C, reference)
        else:
            components[comp] = _component_values(games, COMPONENTS[comp], reference)
    if components_out is not None:
        components_out.update(components)
    return pj.performance_index(components, weights)


def _sigma(rate: Rate, player: PlayerSeason, group: Sequence[PlayerSeason]) -> float | None:
    """σ de la tasa de temporada en la posición; con menos de 5, la de sus propios partidos."""
    season = [v for p in group if p.minutes >= 90 and (v := rate.compute(p.games)) is not None]
    if len(season) >= 5:
        sigma = statistics.stdev(season)
    else:
        own = [v for g in player.games if (v := rate.compute([g])) is not None]
        sigma = statistics.stdev(own) if len(own) >= 2 else 0.0
    return sigma if sigma > 0 else None


# Campo de Bzzoiro → clave de las tasas de arriba (etapa 5i: la referencia pasa a ser toda la liga).
# Bzzoiro no informa penales: «npg» y «npxg» quedan sin dato para los de otros clubes (no en 0).
LEAGUE_KEYS = {
    "minutes_played": "minutes",
    "goals": "goals",
    "total_shots": "shots_total",
    "shots_on_target": "shots_on_target",
    "goal_assist": "assists",
    "key_pass": "key_passes",
    "big_chance_created": "big_chances_created",
    "expected_assists": "xa",
    "expected_goals": "xg",
    "won_tackle": "tackles_won",
    "total_tackle": "tackles_attempted",
    "interception": "interceptions",
    "total_clearance": "clearances",
    "aerial_won": "aerials_won",
    "ball_recovery": "recoveries",
    "outfielder_block": "blocks",
    "fouls": "fouls_committed",
    "rating": "rating",
    "accurate_pass": "passes_accurate",
    "total_pass": "passes",
    "won_contest": "dribbles_successful",
    "total_contest": "dribbles_attempted",
    "saves": "saves",
    "goals_conceded": "goals_conceded",
}
LEAGUE_POSITIONS = {"G": "Arquero", "D": "Defensor", "M": "Mediocampista", "F": "Delantero"}


def league_seasons(
    rows: Sequence[dict[str, Any]], exclude_team: str, until: str | None = None
) -> list[PlayerSeason]:
    """Temporadas de los jugadores de otros clubes (filas crudas de `pipeline.league_players`), solo
    como referencia. `until`: solo partidos hasta esa fecha (la serie «a la fecha» no ve el futuro).
    Los ids son negativos para no chocar con los de la base."""
    return _seasons(
        (r, g)
        for r in rows
        if r.get("team_name") != exclude_team
        and (until is None or r["match_date"] <= until)
        and (g := _league_game(r)) is not None
    )


def _league_game(r: dict[str, Any]) -> dict[str, float] | None:
    """Un partido crudo con las claves de las tasas; None sin minutos."""
    g = {key: float(r[field]) for field, key in LEAGUE_KEYS.items() if r.get(field) is not None}
    if r.get("aerial_won") is not None and r.get("aerial_lost") is not None:
        g["aerials_total"] = float(r["aerial_won"] + r["aerial_lost"])
    if r.get("saves") is not None and r.get("goals_conceded") is not None:
        g["shots_on_target_faced"] = float(r["saves"] + r["goals_conceded"])
    if r.get("goals_prevented") is not None and r.get("goals_conceded") is not None:
        g["xgot_faced"] = float(r["goals_prevented"] + r["goals_conceded"])
    return g if g.get("minutes", 0) > 0 else None


def _seasons(played_rows: Iterable[tuple[dict[str, Any], dict[str, float]]]) -> list[PlayerSeason]:
    games: dict[int, list[tuple[str, dict[str, float]]]] = defaultdict(list)
    positions: dict[int, list[str]] = defaultdict(list)
    ages: dict[int, list[tuple[str, int]]] = defaultdict(list)
    for r, g in played_rows:
        pid = -int(r["player_id"])
        games[pid].append((r["match_date"], g))
        if r.get("position"):
            positions[pid].append(r["position"])
        if isinstance(r.get("age"), int):
            ages[pid].append((r["match_date"], r["age"]))
    out = []
    for pid, played in games.items():
        # sorted(set) desempata la posición siempre igual; dos partidos el mismo día no comparan los dict.
        common = max(sorted(set(positions[pid])), key=positions[pid].count) if positions[pid] else None
        games_in_order = [v for _, v in sorted(played, key=lambda t: t[0])]
        age = max(ages[pid])[1] if ages[pid] else None  # la del último partido
        out.append(PlayerSeason(pid, LEAGUE_POSITIONS.get(common or ""), age, games_in_order))
    return out


def _name_keys(name: str) -> list[str]:
    """Nombre normalizado y «inicial apellido» («J. Komar» y «Juan Cruz Komar» cruzan)."""
    key = player_key(name).replace(".", "")
    parts = key.split()
    return [key, f"{parts[0][0]} {parts[-1]}"] if len(parts) > 1 else [key]


def _age_on(birth: str, today: date) -> int | None:
    try:
        born = date.fromisoformat(str(birth)[:10])
    except ValueError:
        return None
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def ages_of(people: Iterable[dict[str, Any]], today: date) -> dict[tuple[Any, str], int]:
    """Edad de cada jugador por liga y nombre, de la planilla (`league_player_line`) y el plantel
    (`league_squad`) de Promiedos: Bzzoiro no la trae. Manda la fecha de nacimiento y si no la última
    planilla. Un nombre con edades que no cierran (dos jugadores distintos) queda sin edad, no con otra."""
    seen: dict[tuple[Any, str], list[tuple[tuple[int, str], int]]] = defaultdict(list)
    for r in people:
        name = r.get("player_name")
        born = r.get("birth_date")
        age = _age_on(born, today) if born else r.get("age")
        if not name or not isinstance(age, int):
            continue
        rank = (1 if born else 0, str(r.get("match_date") or ""))
        for key in _name_keys(str(name)):
            seen[(r.get("competition_uid"), key)].append((rank, age))
    return {k: max(v)[1] for k, v in seen.items() if max(a for _, a in v) - min(a for _, a in v) <= 1}


def with_ages(raw: Iterable[dict[str, Any]], ages: Mapping[tuple[Any, str], int]) -> list[dict[str, Any]]:
    """Copia de las filas crudas con la edad cruzada por liga y nombre (el crudo publicado no cambia)."""
    out = []
    for r in raw:
        uid, name = r.get("competition_uid"), r.get("player_name")
        hit = (
            next((a for k in _name_keys(str(name)) if (a := ages.get((uid, k))) is not None), None)
            if name
            else None
        )
        out.append({**r, "age": hit} if hit is not None else r)
    return out


def projection_rows(
    players: Sequence[PlayerSeason],
    team_matches: int,
    league: Sequence[PlayerSeason] = (),
    dists: dict[str | None, dict[int, list[float]]] | None = None,
) -> list[dict[str, Any]]:
    """Filas de `core.stat_value` (ventana 'todas') con las métricas de 6.1 de cada jugador.
    `league`: jugadores de otros clubes que solo entran en la distribución de referencia. `dists`:
    distribuciones ya calculadas, para llamadas con la misma bolsa `players + league`."""
    rows: list[dict[str, Any]] = []
    shares = {p.player_id: p.minutes / (90 * team_matches) * 100 for p in players if team_matches}

    def row(stat_id: str, pid: int, value: float | None, **extra: Any) -> None:
        if value is not None:
            rows.append(
                {
                    "entity": "player",
                    "entity_id": pid,
                    "competition_code": "todas",
                    "stat_id": stat_id,
                    "value": round(value, 4),
                    **extra,
                }
            )

    pool = [*players, *league]
    refs: dict[str | None, _Reference] = {}
    for player in players:
        if player.position not in refs:
            shared = dists.setdefault(player.position, {}) if dists is not None else {}
            refs[player.position] = _Reference(_reference(pool, player.position), shared)
        reference = refs[player.position]
        ref_shares = [shares[p.player_id] for p in reference if p.player_id in shares]
        components: dict[str, float | None] = {}
        r_season, coverage = index_for(
            player.games, player, reference, shares.get(player.player_id), ref_shares, components
        )
        row(
            "rendimiento_indice",
            player.player_id,
            r_season,
            coverage=round(coverage, 4),
            detail={"componentes": {k: round(v, 2) for k, v in components.items() if v is not None}},
        )
        row("rendimiento_cobertura", player.player_id, coverage)

        # Mejoría β: últimas 10 apariciones contra las 10 anteriores (6 y 450 min por bloque).
        mej_beta = None
        recent, previous = player.games[-10:], player.games[-20:-10]
        if len(recent) >= 6 and len(previous) >= 6:
            low = min(_minutes(recent), _minutes(previous))
            if low >= 0.6 * MIN_MINUTES:
                r_recent, _ = index_for(recent, player, reference, None, ref_shares)
                r_prev, _ = index_for(previous, player, reference, None, ref_shares)
                if r_recent is not None and r_prev is not None:
                    mej_beta = pj.mejoria_beta(r_recent, r_prev)
                    row("mejoria_beta", player.player_id, mej_beta, detail={"provisional": low < MIN_MINUTES})

        # Mejoría α: últimos 5 partidos (R) contra el resto de la temporada (B, mínimo 10).
        mej_alpha = None
        window_r, window_b = player.games[-5:], player.games[:-5]
        group = [p for p in players if p.position == player.position]
        alpha_set = ALPHA_SETS.get(player.position, ALPHA_SETS[None])
        if len(window_r) >= 5 and len(window_b) >= 10:
            zs: list[tuple[float, float]] = []
            # Insumos de cada z para la hoja Proyección del Excel (fórmulas vivas).
            rates: list[dict[str, Any]] = []
            for rate, weight in alpha_set:
                rate_r, rate_b, sigma = (
                    rate.compute(window_r),
                    rate.compute(window_b),
                    _sigma(rate, player, group),
                )
                if rate_r is not None and rate_b is not None and sigma:
                    zs.append((pj.z_change(rate_r, rate_b, sigma, rate.higher_is_better), weight))
                    rates.append(
                        {
                            "tasa": rate.name,
                            "r": round(rate_r, 5),
                            "b": round(rate_b, 5),
                            "sigma": round(sigma, 5),
                            "peso": weight,
                            "mas_es_mejor": rate.higher_is_better,
                        }
                    )
            min_r, min_b = _minutes(window_r), _minutes(window_b)
            w = pj.reliability(min_r, min_b)
            mej_alpha = pj.mejoria_alpha(zs, w)
            row(
                "mejoria_alpha",
                player.player_id,
                mej_alpha,
                detail={
                    "w": round(w, 3),
                    "estadisticas": len(zs),
                    "min_r": min_r,
                    "min_b": min_b,
                    "tasas": rates,
                },
            )

        if player.age is None:
            continue
        goalkeeper = player.position == "Arquero"
        # Potencial α: nivel con reducción por muestra chica + margen por edad y tendencia.
        level_pcts = [
            pj.percentile_sorted(v, dist, rate.higher_is_better)
            for rate, _ in alpha_set
            if (v := rate.compute(player.games)) is not None
            and len(dist := _distribution(reference, rate)) >= 2
        ]
        if level_pcts:
            level_raw = sum(level_pcts) / len(level_pcts)
            level = pj.shrink(level_raw, player.minutes)
            value, low_r, high_r = pj.potencial_alpha(level, player.age, mej_alpha, goalkeeper)
            row(
                "potencial_alpha",
                player.player_id,
                value,
                low=round(low_r, 4),
                high=round(high_r, 4),
                detail={"nivel_pct": round(level_raw, 3)},
            )
        # Potencial β: nivel (R*), tendencia (Mejoría β) y edad.
        if r_season is not None:
            r_star = pj.shrink(r_season, player.minutes)
            parts = pj.potencial_beta_parts(r_star, mej_beta, player.age, goalkeeper)
            row(
                "potencial_beta",
                player.player_id,
                pj.potencial_beta(r_star, mej_beta, player.age, goalkeeper),
                detail={"partes": {k: round(v, 2) for k, v in parts.items()}},
            )
    return rows


def seasons_from(
    player_values: dict[tuple[int, int], dict[str, float]],
    match_dates: dict[int, str],
    positions: dict[int, tuple[str | None, int | None]],
) -> list[PlayerSeason]:
    """Partidos con minutos de cada jugador, en orden de fecha."""
    games: dict[int, list[tuple[str, dict[str, float]]]] = defaultdict(list)
    for (pid, mid), values in player_values.items():
        if mid in match_dates and values.get("minutes", 0) > 0:
            games[pid].append((match_dates[mid], values))
    return [
        PlayerSeason(pid, *positions.get(pid, (None, None)), [v for _, v in sorted(g, key=lambda t: t[0])])
        for pid, g in games.items()
    ]


# Métricas de 6.1 que también se guardan partido a partido (gráfico 80 y estadística desglosada).
SERIES_IDS = frozenset(
    {"rendimiento_indice", "mejoria_alpha", "mejoria_beta", "potencial_alpha", "potencial_beta"}
)


def league_series(rows: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Serie de 6.1 «a la fecha» de todos los clubes de una liga, como `own_metrics.projection_series`
    para Boca: en cada partido de un club, el valor con los partidos de la liga hasta ese día, solo para
    los jugadores que jugaron. Filas con player_id (el de la fuente), team_name, match_date, stat_id y
    value. La edad es la actual, como en la de Boca."""
    ids = {pid: i for i, pid in enumerate(sorted({str(r["player_id"]) for r in rows}), start=1)}
    back = {-i: pid for pid, i in ids.items()}
    played: list[tuple[str, str, dict[str, Any], dict[str, float]]] = []
    for r in rows:
        if r.get("match_date") and r.get("team_name") and (g := _league_game(r)) is not None:
            day = str(r["match_date"])[:10]
            light = {
                "player_id": ids[str(r["player_id"])],
                "match_date": day,
                **{k: r.get(k) for k in ("position", "age", "event_id")},
            }
            played.append((day, r["team_name"], light, g))
    on_day: dict[tuple[str, str], set[int]] = defaultdict(set)
    for day, team, light, _ in played:
        on_day[(day, team)].add(-light["player_id"])
    out: list[dict[str, Any]] = []
    for day in sorted({d for d, _, _, _ in played}):
        by_team: dict[str, list[tuple[dict[str, Any], dict[str, float]]]] = defaultdict(list)
        matches: dict[str, set[Any]] = defaultdict(set)
        for d, team, light, g in played:
            if d <= day:
                by_team[team].append((light, g))
                matches[team].add(light.get("event_id") or d)
        seasons = {team: _seasons(items) for team, items in by_team.items()}
        dists: dict[str | None, dict[int, list[float]]] = {}  # la bolsa del día es la misma para todos
        for team, own in seasons.items():
            if (day, team) not in on_day:
                continue
            others = [p for t, ps in seasons.items() if t != team for p in ps]
            out += [
                {
                    "player_id": back[r["entity_id"]],
                    "team_name": team,
                    "match_date": day,
                    "stat_id": r["stat_id"],
                    "value": r["value"],
                }
                for r in projection_rows(own, len(matches[team]), others, dists)
                if r["entity_id"] in on_day[(day, team)] and r["stat_id"] in SERIES_IDS
            ]
    return out
