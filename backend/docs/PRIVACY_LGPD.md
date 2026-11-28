# Privacidade e LGPD — mecanismos técnicos

> Este documento descreve **recursos técnicos**. Não é parecer jurídico e a implementação, por si só, **não garante conformidade** com a LGPD. Bases legais, textos de política/termos, encarregado (DPO) e prazos obrigatórios devem ser definidos com assessoria jurídica.

## Dados tratados e finalidades (registro sugerido)

| Dado | Finalidade | Onde |
|---|---|---|
| Nome, e-mail, telefone | Conta, autenticação, contato do atendimento | `users`, `provider_clients` |
| Hash de senha (scrypt) | Autenticação | `users.password_hash` (nunca exposto) |
| Sessões, IP, user-agent | Segurança, revogação de dispositivos | `sessions`, `login_attempts`, `audit_logs` |
| Conteúdo de solicitações, propostas, mensagens | Execução do contrato/serviço | tabelas do marketplace |
| Documentos de verificação | Verificação de identidade/CNPJ do prestador | `files` (privados) + `verifications` |
| Registros financeiros declarados | Gestão do prestador, obrigações legais | `financial_entries` |
| Consentimentos | Prova de aceite (termos, política, marketing, push) | `consents` |

Minimização: respostas públicas não expõem endereço, documentos nem contatos privados; telefone público só com `show_phone`.

## Direitos do titular (endpoints)

- **Acesso/portabilidade:** `GET /api/v1/me/privacy/export` (JSON com perfil, prestadores, solicitações, propostas, contratos, agendamentos, avaliações escritas, mensagens enviadas, favoritos, consentimentos, pedidos de privacidade). Exclui hashes, tokens e dados de terceiros.
- **Consentimento:** `GET/PUT/DELETE /api/v1/me/consents/:purpose` (`marketing_email`, `push_notifications`). `terms` e `privacy_policy` são registrados no cadastro (com versão).
- **Exclusão:** `POST/GET/DELETE /api/v1/me/privacy/deletion` — conta desativada imediatamente (sessões revogadas, perfis ocultos); carência `DELETION_GRACE_DAYS` (padrão 30) para arrependimento; depois o job `retention` **anonimiza**. Toda solicitação é auditada (`audit_logs.category='privacy'`).

## Anonimização (job `retention`, a cada hora)

Para cada exclusão vencida e não cancelada:
- `users`: nome “Usuário removido”, e-mail `removido-<id>@anonimizado.invalid`, telefone e hash de senha nulos, status `deleted`; identidades Google, tokens, notificações, favoritos e e-mails pendentes são apagados; sessões revogadas.
- Contatos mantidos por prestadores (`provider_clients`) viram “Cliente removido”; observações dos agendamentos são limpas; mensagens enviadas pelo usuário têm o conteúdo substituído por “[mensagem removida]”.
- Perfis de prestador: ocultos, sem telefone/contatos/foto/bio; perfis individuais perdem nome e link público. Empresas mantêm razão social/CNPJ (dado empresarial) mas ficam ocultas.
- Arquivos do usuário (incluindo documentos de verificação) são marcados `deleted_at` e removidos do storage.
- **Preservados** (integridade e obrigações): avaliações e atendimentos/contratos (autor anonimizado), registros financeiros (`financial_entries`) e auditoria — com o titular já desvinculado de seus dados pessoais.

## Política de retenção (padrões configuráveis)

| Dado | Retenção | Observação |
|---|---|---|
| `login_attempts` | `LOGIN_ATTEMPTS_RETENTION_DAYS` (30) | apagados pelo job |
| `idempotency_keys` | 24 h | |
| `auth_tokens` usados/expirados | 7 dias | |
| `sessions` expiradas/revogadas | 30 dias | |
| `outbox` enviados/locais/mortos | 90 dias | contém e-mail do destinatário |
| Registros financeiros e fiscais | **sugestão: manter pelo prazo legal aplicável (ex.: 5 anos)** — confirmar com o contador/jurídico | não são apagados pelo job |
| Auditoria (`audit_logs`) | sem expiração automática; definir política (ex.: 6 meses a 5 anos conforme a categoria) | contém IP e IDs, sem segredos |
| Backups | alinhar o ciclo de vida dos backups à política acima | |

## Limitações / pendências

- Auditoria e backups não são expurgados automaticamente (definir política e rotina).
- A exportação é um JSON síncrono; para contas muito grandes considerar geração assíncrona.
- Cookies: apenas cookies estritamente necessários (sessão e CSRF); sem rastreadores.
