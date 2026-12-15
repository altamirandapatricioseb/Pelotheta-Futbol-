# Pedidos de permiso y cuentas (9-dic-2026)

Los manda o los hace el dueño. Ninguno cuesta plata ni pide tarjeta.

## 1. TheSportsDB: fechas de Brasil Série B

**Ya casi no hace falta (15-dic)**: Wikipedia en español tiene Série B 2017–2026 con fecha. El permiso solo
serviría para 2014–2016.

Por qué: Wikipedia (pt y en) trae los 380 marcadores de cada Série B en una matriz, pero sin fecha. Sin
fecha no se puede publicar `league_result`. La API gratis de TheSportsDB (clave pública `123`, 30
consultas por minuto, sin cuenta) da los partidos de cada fecha con su día (`eventsround.php`, 10
partidos por fecha; probado con 2026). Sus términos (docs_terms_of_use.php, 4-dic-2026) dejan copiar lo
que devuelve la API, pero dicen que el plan gratis es para desarrollo y pruebas. Por eso el pedido.

Para: el correo de contacto de https://www.thesportsdb.com/docs_terms_of_use.php

> Subject: Permission to republish Brazil Série B fixtures from the free API (non-commercial open dataset)
>
> Hello,
>
> I run Pelotheta, a free, non-commercial football statistics project. It publishes an open dataset on
> Hugging Face (pelotheta/pelotheta-futbol). I would like to use your free API (eventsround.php) to get
> the date, round and score of Brazil Série B matches. That is about 40 requests per season, well under
> your rate limit. These facts would be republished in the dataset with credit to TheSportsDB. No images
> would be used and the API would not be resold.
>
> Your terms allow copying content returned by the API, and the free tier is described as being for
> development and testing. Could you confirm in writing that this use is fine? If you prefer other
> conditions, please tell me.
>
> Thank you,
> Patricio Altamiranda — Pelotheta

Si dicen que sí: se arma un lector de `eventsround.php` para `bra-serie-b` y se cruzan sus marcadores
con la matriz de Wikipedia.

## 2. API-Football: jugadores 2022–2024 (cuenta nueva del dueño)

1. Entrar a https://dashboard.api-football.com/register y crear la cuenta con tu correo. El plan Free no
   pide tarjeta. No elijas ningún plan pago.
2. Confirmar el correo. En el panel, en «Account → My Access», copiar la API key. No la pegues en el
   chat.
3. En GitHub, en el repo: Settings → Secrets and variables → Actions → New repository secret. Nombre:
   `API_FOOTBALL_KEY`. Pegar la clave ahí.
4. Hecho: la clave ya estaba cargada y «Historial» la usa desde el 9-dic (ver 9f en el plan).

Los términos de API-Football no dan licencia para publicar: el crudo queda en el privado y al público
van solo los cálculos propios, igual que con Bzzoiro. Bzzoiro ya da jugadores desde 2018 con la clave
actual, y «Historial» los suma solo cada día: 2022–2024 se completa sin API-Football en unas semanas.
API-Football queda de respaldo para lo que Bzzoiro no tenga.

## 3. RSSSF: Argentina 1985–1997 (y el ascenso antes de 2011)

Revisado hoy: los artículos de Wikipedia en español de 1985 a 1997 traen solo tablas y finales, sin
partidos. Lo que falta está en RSSSF (por medio de `futbol-argentino-data`).

Para: el contacto de https://www.rsssf.org/ (sección «About RSSSF»)

> Subject: Permission to republish Argentine league results (1985–1997) in a free open dataset
>
> Dear RSSSF team,
>
> I run Pelotheta, a free, non-commercial football statistics project with an open dataset on Hugging
> Face (pelotheta/pelotheta-futbol). I would like to include the match results and scorers of the
> Argentine Primera División from 1985 to 1997, and of the second tier before 2011, taken from RSSSF
> pages. Every row would credit RSSSF and the author of the page.
>
> Your site says the material is free to copy with proper acknowledgement. Since this would be a
> database, I prefer to ask first: may I republish these results with that credit? If an author must be
> asked separately, please tell me who.
>
> Thank you,
> Patricio Altamiranda — Pelotheta

## 4. worldfootball.net (alternativa a RSSSF)

Mandar por el formulario de contacto del sitio.

> Subject: Permission request — Argentine league results 1985–1997 for a non-commercial open dataset
>
> Hello,
>
> I run Pelotheta, a free, non-commercial football statistics project with an open dataset. I would like
> to republish the match results and goalscorers of the Argentine Primera División from 1985 to 1997,
> with a credit and a link to worldfootball.net for every season. Your terms do not allow automated
> copying without permission, so I am asking for it in writing. I would make a small number of slow
> requests, at a time of your choice.
>
> Thank you,
> Patricio Altamiranda — Pelotheta
