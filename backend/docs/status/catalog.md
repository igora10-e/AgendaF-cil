# Status: catálogo, busca e uploads (Fork B)

## Feito
- Perfis individual/empresa (CNPJ validado), atualização com whitelist, perfil público sem dados privados, `/providers/me`.
- Equipe (membros, permissões, agenda do membro), áreas de atendimento, portfólio.
- Serviços v1 (preço fixo/inicial/hora/orçamento, modalidades, imagens) com bloqueio de exclusão com histórico.
- Categorias (leitura), busca com filtros/ordenação/paginação e sugestões, favoritos.
- Arquivos: storage local com interface trocável, validação por magic bytes, download com controle de acesso, remoção.
- Verificação (lado prestador).
- 21 endpoints em `catalogRoutes.js`, `searchRoutes.js` e `fileRoutes.js`.

## Decisões
- Busca textual usa `providers.search_text` (normalizado sem acento no app) + `LIKE` com `pg_trgm` GIN; cidade compara com `translate()` em SQL (sem `unaccent`).
- Filtros de serviço valem para o mesmo serviço via `EXISTS`; serviços da página vêm em uma única consulta.
- Upload binário puro (`express.raw`), sem multipart/multer: nenhuma dependência nova.
- Não-membro → 404 (não revela a existência); membro sem permissão → 403.

## Testes (executados)
`tests/catalog.test.js` (7), `tests/search.test.js` (5), `tests/uploads.test.js` (6): todos passaram em PGlite.

## Pendências / limitações
- Sem antivírus, sem remoção de EXIF/redimensionamento; driver S3 não implementado (apenas a interface).
- Latitude/longitude gravadas, mas ainda sem consulta por distância.
- `categories` sem CRUD aqui (Fork D). `appointments.services` precisa conter `[{ "id": <serviceId> }]` para o bloqueio de exclusão funcionar (formato legado já é assim).
- Rate limit em memória (por instância).
