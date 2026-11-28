# API legada (`/api/...`) e equivalente v1

Mantida para o frontend atual: respostas cruas, erros `{ "detail": ... }`, valores em reais, datas ISO `-03:00`, cookies `agenda_session` (profissional)
e `agenda_client_session` (cliente), ambos `HttpOnly; SameSite=Strict`. Sem CSRF por token (a Origin é verificada). Login bloqueia após 5 falhas (429).
Novos clientes devem usar `/api/v1`.

| Legado | v1 |
|---|---|
| `POST /auth/register`, `/client/auth/register` | `POST /v1/auth/register` (+ criação de perfil no catálogo) |
| `POST /auth/login`, `/client/auth/login` | `POST /v1/auth/login` |
| `POST /auth/logout`, `/auth/recover`, `/auth/reset` | `/v1/auth/logout`, `/v1/auth/password/forgot`, `/v1/auth/password/reset` |
| `PUT /profile`, `/services` | catálogo v1 (`docs/flows/catalog.md`) |
| `PUT /schedule`, `/blocks` | `PUT /v1/agendas/:id/schedule`, `/v1/agendas/:id/blocks` |
| `GET/POST /appointments`, `PATCH /appointments/:id/status` | `/v1/providers/:id/appointments`, `/v1/appointments/:id/{confirm,decline,complete,no-show,cancel}` |
| `GET /clients`, `/reports` | módulo financeiro v1 |
| `GET /explore`, `/public/:slug` | busca/catálogo v1 |
| `GET /public/:slug/slots`, `POST /public/:slug/bookings` | `GET /v1/booking/slots`, `POST /v1/appointments` |
| `GET /reservations/:token`, `POST …/cancel`, `GET /history/:token` | links privados de convidado: só no legado (v1 exige conta) |

Diferenças deliberadas: bloqueio de login persistente por conta/IP; recuperação de senha revoga **todas** as sessões; e-mail igual entre profissional e
cliente é o mesmo usuário (o login do cliente aceita a senha dessa conta); `/auth/login` recusa usuários sem perfil profissional.
