import express from 'express';
import { z } from 'zod';
import { HttpError } from '../config/errors.js';
import { createFileService, PURPOSES } from '../services/fileService.js';
import { createStorage } from '../utils/storage.js';
import { uuid } from '../validators/common.js';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
const uploadQuery = z.object({ purpose: z.enum(PURPOSES).describe('Finalidade do arquivo') });
const fileParams = z.object({ id: uuid });
const SAFE_NAME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export default function fileRoutes(ctx) {
  ctx.storage ??= createStorage(ctx.config);
  const service = createFileService(ctx);
  ctx.services.files = service;
  // Exige login ANTES de ler o corpo; o corpo binário respeita o limite configurado.
  const requireAuth = (req, _res, next) =>
    req.auth ? next() : next(new HttpError(401, 'Entre na sua conta para continuar.', 'UNAUTHENTICATED'));
  const raw = express.raw({ type: TYPES, limit: ctx.config.maxUploadBytes });
  return [
    {
      method: 'POST', path: '/v1/files', tag: 'Arquivos', auth: 'user',
      summary: 'Envia um arquivo (corpo binário)',
      description: 'Envie os bytes do arquivo com `Content-Type` real (image/png, image/jpeg, image/webp; application/pdf apenas para verification_document e request_attachment). Opcional: cabeçalho `X-File-Name`. O tipo real é verificado pelo conteúdo. Retorna id e url.',
      query: uploadQuery, rawBody: TYPES, status: 201, middleware: [requireAuth, raw],
      limit: { name: 'upload', max: 60, windowMs: 3_600_000, by: 'user' },
      handler: async (req, res) => {
        res.status(201);
        return service.upload(req.auth, {
          purpose: req.valid.query.purpose,
          buffer: req.body,
          declaredMime: (req.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase(),
          originalName: req.get('X-File-Name'),
        });
      },
    },
    {
      method: 'GET', path: '/v1/files/:id', tag: 'Arquivos', auth: 'optional',
      summary: 'Baixa um arquivo', description: 'Públicos: qualquer um. Privados: somente dono, participante autorizado ou administrador com permissão de verificações.',
      params: fileParams,
      handler: async (req, res) => {
        const { file, buffer } = await service.read(req.auth, req.valid.params.id);
        const isPublic = file.visibility === 'public';
        res.set({
          'Content-Type': file.mime_type,
          'Content-Length': String(buffer.length),
          'X-Content-Type-Options': 'nosniff',
          // Nome gerado pelo servidor; o nome enviado pelo cliente nunca vai a cabeçalhos.
          'Content-Disposition': `${file.mime_type === 'application/pdf' ? 'attachment' : 'inline'}; filename="arquivo-${file.id}.${SAFE_NAME[file.mime_type]}"`,
          'Cache-Control': isPublic ? 'public, max-age=3600' : 'private, no-store',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cross-Origin-Resource-Policy': isPublic ? 'cross-origin' : 'same-site',
        });
        res.status(200).send(buffer);
      },
    },
    {
      method: 'DELETE', path: '/v1/files/:id', tag: 'Arquivos', auth: 'user', summary: 'Remove um arquivo próprio',
      description: '409 FILE_IN_USE se vinculado a uma verificação.', params: fileParams, status: 204,
      handler: async (req, res) => {
        await service.remove(req.auth, req.valid.params.id);
        res.status(204);
      },
    },
  ];
}
