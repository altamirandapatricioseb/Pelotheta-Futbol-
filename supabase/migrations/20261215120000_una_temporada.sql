-- Cambio de temporada: las vistas muestran una sola, la que está en curso. No borra nada: las anteriores
-- quedan en core y en su partición de Hugging Face. Todo lo demás (tabla maestra, situaciones, remates,
-- estadísticas) sale de api.boca_match y hereda el filtro.

-- La en curso cambia el 1 de febrero, como pipeline/season.py. Hasta el primer partido jugado sigue la
-- última con datos.
create or replace view api.boca_match
with (security_invoker = true) as
select m.match_id,
       m.match_date,
       m.kickoff_at,
       m.round_label,
       c.code      as competition_code,
       c.name_es   as competition_name,
       s.year      as season_year,
       (h.is_boca) as boca_home,
       case when h.is_boca then a.name else h.name end as opponent,
       case when h.is_boca then m.home_goals else m.away_goals end as goals_for,
       case when h.is_boca then m.away_goals else m.home_goals end as goals_against,
       m.status,
       m.venue
from core.match m
join core.season s      on s.season_id = m.season_id
join core.competition c on c.competition_id = s.competition_id
join core.team h        on h.team_id = m.home_team_id
join core.team a        on a.team_id = m.away_team_id
where (h.is_boca or a.is_boca)
  and s.year = (
    select max(s2.year)
    from core.match m2
    join core.season s2 on s2.season_id = m2.season_id
    join core.team t2   on t2.team_id in (m2.home_team_id, m2.away_team_id) and t2.is_boca
    where m2.status = 'jugado' and s2.year <= extract(year from now() - interval '1 month')
  );

create or replace view api.match_lineup
with (security_invoker = true) as
select l.match_id, l.player_id,
       coalesce(nullif(p.known_as, ''), p.full_name) as player_name,
       l.position, l.shirt_number, l.started, l.minute_in, l.minute_out
from core.lineup l
join api.boca_match bm on bm.match_id = l.match_id
join core.team t on t.team_id = l.team_id and t.is_boca
join core.player p on p.player_id = l.player_id;

create or replace view api.player_position
with (security_invoker = true) as
with counts as (
  select l.player_id, l.position, count(*) filter (where l.started) as starts, count(*) as games
  from core.lineup l
  join api.boca_match bm on bm.match_id = l.match_id
  join core.team t on t.team_id = l.team_id and t.is_boca
  where coalesce(l.position, '') <> ''
  group by l.player_id, l.position
),
best as (
  select distinct on (player_id) player_id, position, starts, games
  from counts
  order by player_id, starts desc, games desc, position
),
line as (
  select player_id, position_group
  from core.player_master_mv
  where competition_code = 'todas' and position_group is not null
)
select coalesce(b.player_id, l.player_id) as player_id,
       coalesce(b.position, l.position_group) as position_raw,
       m.zone, m.lane, m.role,
       coalesce(b.starts, 0) as starts, coalesce(b.games, 0) as games,
       case when b.player_id is not null then 'posicion' else 'linea' end as detail_level
from best b
full join line l on l.player_id = b.player_id
left join core.position_zone_map m on m.position_raw = coalesce(b.position, l.position_group);

-- Tarjetas con el año escrito a mano (sql/situational/g_disciplina.sql y h_contexto.sql).
do $$
declare v text;
begin
  foreach v in array array['core.situ_cards_g', 'core.situ_cards_h'] loop
    execute format('create or replace view %s as %s', v,
      replace(pg_get_viewdef(v::regclass), 'season = 2026', 'season = (select max(season_year) from api.boca_match)'));
  end loop;
end $$;
