import { ZodError } from 'zod';

/**
 * Erro de negócio com status HTTP.
 * `detail` é a mensagem (ou lista de erros de campo); `code` é um identificador estável
 * para o frontend (ex.: PROPOSAL_EXPIRED).
 */
export class HttpError extends Error {
  constructor(status, detail, code) {
    super(typeof detail === 'string' ? detail : 'Dados inválidos.');
    this.status = status;
    this.detail = detail;
    this.code = code;
  }
}

const DEFAULT_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  423: 'ACCOUNT_LOCKED',
  429: 'RATE_LIMITED',
};

export const notFound = (what = 'Recurso') => new HttpError(404, `${what} não encontrado.`, 'NOT_FOUND');
export const forbidden = (message = 'Você não tem permissão para esta ação.') =>
  new HttpError(403, message, 'FORBIDDEN');

const isV1 = (req) => req.originalUrl?.startsWith('/api/v1');

/** Converte ZodError em lista de problemas por campo. */
export function zodDetails(error) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(corpo)',
    message: issue.message,
  }));
}

export function errorHandler(logger) {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = 500;
    let message = 'Não foi possível concluir a ação. Tente novamente.';
    let code = 'INTERNAL_ERROR';
    let details;
    if (error instanceof HttpError) {
      status = error.status;
      code = error.code ?? DEFAULT_CODES[status] ?? 'ERROR';
      if (Array.isArray(error.detail)) {
        message = 'Dados inválidos.';
        details = error.detail;
      } else message = error.message;
    } else if (error instanceof ZodError) {
      status = 422;
      code = 'VALIDATION_ERROR';
      message = 'Dados inválidos.';
      details = zodDetails(error);
    } else if (error.type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Dados enviados excedem o limite permitido.';
    } else if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      status = 400;
      code = 'INVALID_JSON';
      message = 'JSON inválido.';
    } else if (error.status === 404) {
      status = 404;
      code = 'NOT_FOUND';
      message = 'Arquivo não encontrado.';
    } else {
      logger?.error('Erro não tratado', {
        requestId: req.id,
        path: req.path,
        method: req.method,
        error: error.message,
        stack: error.stack?.split('\n').slice(0, 4).join(' | '),
      });
    }
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    if (isV1(req)) {
      return res.status(status).json({ error: { code, message, details, requestId: req.id } });
    }
    // Compatibilidade com os endpoints legados: { detail }
    return res.status(status).json({ detail: details ?? message });
  };
}

export function positiveId(value) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    throw new HttpError(422, 'Identificador inválido.', 'VALIDATION_ERROR');
  return Number(value);
}
