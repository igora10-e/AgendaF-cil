# Núcleo (fundação)

Feito: database/, migrate, env, errors, logger, routes registry + OpenAPI, security middlewares, auth middleware,
authService/controller/routes/validators, outbox + jobs, providerService (createProvider/requireMembership),
reputationService, mailer, google verifier, rate limiter, password (scrypt+bcrypt).

Testes: tests/auth.test.js (14 passando).

Limitações conhecidas: rate limit por rota em memória (instância única); PGlite serializa conexões, então a concorrência
real entre conexões só é exercitada com `TEST_DATABASE_URL` (PostgreSQL real).
