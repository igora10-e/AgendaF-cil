import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalStorage } from '../src/utils/storage.js';
import { sniffMime } from '../src/services/fileService.js';
import { listMigrations } from '../src/database/migrate.js';
import { application, errorCode, makeAdmin, ok, signUp } from './helpers.js';
import { jpeg, makeProvider, pdf, png, upload } from './helpers.catalog.js';

test('upload válido: tipo real, metadados, nome aleatório e download público seguro', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  const f = ok(await upload(client, 'avatar', png(100), 'image/png', { 'X-File-Name': 'minha foto.png' }), 201);
  assert.match(f.id, /^[0-9a-f-]{36}$/);
  assert.equal(f.url, `/api/v1/files/${f.id}`);
  assert.equal(f.mimeType, 'image/png');
  assert.equal(f.visibility, 'public');
  const row = await s.db.one('SELECT * FROM files WHERE id=$1', [f.id]);
  assert.ok(row.storage_key.includes(f.id));
  assert.ok(!row.storage_key.includes('minha'));
  assert.ok(existsSync(join(s.ctx.config.storageDir, row.storage_key)));
  const anon = s.newClient();
  const dl = await anon.get(f.url);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'image/png');
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  assert.match(dl.headers.get('content-disposition'), /^inline; filename="arquivo-[0-9a-f-]+\.png"$/);
  assert.equal(ok(await upload(client, 'cover', jpeg(), 'image/jpeg', { 'X-File-Name': 'a.JPEG' }), 201).mimeType, 'image/jpeg');
});

test('upload rejeita conteúdo falso, tipos proibidos e extensões incoerentes', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  assert.equal(errorCode(await upload(client, 'avatar', html, 'image/png', { 'X-File-Name': 'x.png' }), 415), 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal(errorCode(await upload(client, 'avatar', png(), 'image/jpeg'), 415), 'MIME_MISMATCH');
  assert.equal(errorCode(await upload(client, 'avatar', png(), 'image/png', { 'X-File-Name': 'x.php' }), 422), 'EXTENSION_MISMATCH');
  assert.equal(errorCode(await upload(client, 'avatar', pdf(), 'application/pdf'), 415), 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal((await upload(client, 'verification_document', pdf(), 'application/pdf')).status, 201);
  assert.equal((await upload(client, 'avatar', html, 'text/html')).status >= 400, true);
  assert.equal((await upload(client, 'inexistente', png())).status, 422);
  assert.equal(errorCode(await upload(client, 'avatar', Buffer.alloc(0), 'image/png'), 422) !== undefined, true);
  // SVG (script) e executáveis nunca passam
  assert.equal((await upload(client, 'avatar', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'image/svg+xml')).status >= 400, true);
  // somente o PDF válido (verification_document) foi gravado
  assert.equal((await s.db.one('SELECT count(*)::int n FROM files')).n, 1);
  assert.equal((await readdir(s.ctx.config.storageDir)).length, 1);
});

test('upload exige login e limita tamanho (413) e quantidade', async (t) => {
  const s = await application(t, { env: { MAX_UPLOAD_MB: '1' }, rateLimits: true });
  assert.equal((await upload(s.newClient(), 'avatar', png())).status, 401);
  const { client } = await signUp(s);
  const big = Buffer.concat([png(), Buffer.alloc(1024 * 1024 + 10, 3)]);
  assert.equal(errorCode(await upload(client, 'avatar', big), 413), 'PAYLOAD_TOO_LARGE');
  for (let i = 0; i < 60; i++) assert.equal((await upload(client, 'avatar', png())).status, 201);
  assert.equal(errorCode(await upload(client, 'avatar', png()), 429), 'RATE_LIMITED');
});

test('path traversal: nome do cliente nunca vira caminho; storage rejeita chaves ruins', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  const f = ok(await upload(client, 'avatar', png(), 'image/png', { 'X-File-Name': '../../etc/passwd.png' }), 201);
  const row = await s.db.one('SELECT storage_key, original_name FROM files WHERE id=$1', [f.id]);
  assert.match(row.storage_key, /^[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f-]{36}\.png$/);
  assert.equal(row.original_name, 'passwd.png');
  const dl = await s.newClient().get(f.url);
  assert.ok(!dl.headers.get('content-disposition').includes('passwd'));
  assert.equal((await s.newClient().get('/api/v1/files/..%2F..%2Fetc%2Fpasswd')).status, 422);
  const storage = createLocalStorage(s.ctx.config.storageDir);
  for (const key of ['../../x.png', '/etc/passwd', 'ab/cd/../../x.png', 'ab/cd/not-a-uuid.png'])
    await assert.rejects(storage.get(key), /inválida|fora/);
  // não sobrescreve
  await assert.rejects(storage.put(row.storage_key, Buffer.from('x')), /EEXIST/);
  assert.equal(sniffMime(Buffer.from('MZ\x90\x00')), null);
});

test('documentos privados: só dono e admin; terceiros recebem 404; remoção', async (t) => {
  const s = await application(t);
  const owner = await makeProvider(s);
  const other = await signUp(s);
  const admin = await signUp(s);
  await makeAdmin(s, admin.user.id);
  const doc = ok(await upload(owner.client, 'verification_document', pdf(), 'application/pdf'), 201);
  assert.equal(doc.visibility, 'private');
  const dl = await owner.client.get(doc.url);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('cache-control'), 'private, no-store');
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
  assert.equal((await s.newClient().get(doc.url)).status, 404);
  assert.equal((await other.client.get(doc.url)).status, 404);
  assert.equal((await admin.client.get(doc.url)).status, 200);
  assert.equal((await other.client.delete(doc.url)).status, 404);

  // verificação
  const id = owner.provider.id;
  const png1 = ok(await upload(owner.client, 'avatar', png()), 201);
  assert.equal(errorCode(await owner.client.post(`/api/v1/providers/${id}/verification`, { documentType: 'identity', fileId: png1.id }), 422), 'INVALID_FILE');
  assert.equal(errorCode(await other.client.post(`/api/v1/providers/${id}/verification`, { documentType: 'identity', fileId: doc.id }), 404), 'NOT_FOUND');
  const v = ok(await owner.client.post(`/api/v1/providers/${id}/verification`, { documentType: 'identity', fileId: doc.id }), 201);
  assert.equal(v.status, 'pending');
  assert.equal(errorCode(await owner.client.post(`/api/v1/providers/${id}/verification`, { documentType: 'identity', fileId: doc.id }), 409), 'VERIFICATION_PENDING');
  const st = ok(await owner.client.get(`/api/v1/providers/${id}/verification`));
  assert.equal(st.verified, false);
  assert.equal(st.requests.length, 1);
  assert.equal(errorCode(await other.client.get(`/api/v1/providers/${id}/verification`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await owner.client.delete(doc.url), 409), 'FILE_IN_USE');
  // prestador não consegue se auto-verificar
  assert.equal((await owner.client.patch(`/api/v1/providers/${id}/profile`, { verifiedAt: 'x' })).status, 422);
  assert.equal((await s.db.one('SELECT verified_at FROM providers WHERE id=$1', [id])).verified_at, null);
});

test('remover arquivo limpa vínculos e some do disco', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const f = ok(await upload(p.client, 'avatar', png()), 201);
  ok(await p.client.patch(`/api/v1/providers/${p.provider.id}/profile`, { avatarFileId: f.id }));
  const key = (await s.db.one('SELECT storage_key FROM files WHERE id=$1', [f.id])).storage_key;
  assert.equal((await p.client.delete(f.url)).status, 204);
  assert.equal(existsSync(join(s.ctx.config.storageDir, key)), false);
  assert.equal((await s.newClient().get(f.url)).status, 404);
  assert.equal((await s.db.one('SELECT avatar_file_id FROM providers WHERE id=$1', [p.provider.id])).avatar_file_id, null);
});

test('CNH: migração preserva verificações anteriores; upload privado e aprovação administrativa', async (t) => {
  const s = await application(t);
  const previous = await makeProvider(s);
  const previousFile = ok(await upload(previous.client, 'verification_document', pdf(), 'application/pdf'), 201);
  const previousRequest = ok(await previous.client.post(`/api/v1/providers/${previous.provider.id}/verification`, { documentType: 'identity', fileId: previousFile.id }), 201);
  const snapshot = await s.db.one('SELECT * FROM verifications WHERE id=$1', [previousRequest.id]);
  // Reproduz a restrição anterior somente no banco de teste em memória.
  await s.db.exec("ALTER TABLE verifications DROP CONSTRAINT verifications_document_type_check; ALTER TABLE verifications ADD CONSTRAINT verifications_document_type_check CHECK (document_type IN ('identity', 'cnpj', 'address_proof', 'certificate'));");
  const migration = (await listMigrations()).find((m) => m.name === '003_verification_cnh.sql');
  await s.db.tx((db) => db.exec(migration.sql));
  assert.deepEqual(await s.db.one('SELECT * FROM verifications WHERE id=$1', [previousRequest.id]), snapshot);

  const admin = await signUp(s);
  await makeAdmin(s, admin.user.id);
  const other = await signUp(s);
  for (const [content, mime, filename] of [[pdf(), 'application/pdf', 'cnh-teste.pdf'], [png(), 'image/png', 'cnh-teste.png']]) {
    const owner = await makeProvider(s);
    const file = ok(await upload(owner.client, 'verification_document', content, mime, { 'X-File-Name': filename }), 201);
    assert.equal(file.visibility, 'private');
    const request = ok(await owner.client.post(`/api/v1/providers/${owner.provider.id}/verification`, { documentType: 'cnh', fileId: file.id }), 201);
    assert.equal(request.documentType, 'cnh');
    assert.equal(request.status, 'pending');
    assert.equal((await other.client.get(file.url)).status, 404);
    assert.equal((await admin.client.get(file.url)).status, 200);
    const pending = ok(await admin.client.get('/api/v1/admin/verifications'));
    assert.equal(pending.find((v) => v.id === request.id).documentType, 'cnh');
    assert.equal((await owner.client.post(`/api/v1/admin/verifications/${request.id}/decision`, { decision: 'approve' })).status, 403);
    const decision = ok(await admin.client.post(`/api/v1/admin/verifications/${request.id}/decision`, { decision: 'approve' }));
    assert.equal(decision.status, 'approved');
    const status = ok(await owner.client.get(`/api/v1/providers/${owner.provider.id}/verification`));
    assert.equal(status.verified, true);
    assert.equal(status.requests[0].documentType, 'cnh');
    assert.equal(status.requests[0].status, 'approved');
    const saved = await s.db.one('SELECT document_type, status, reviewed_by FROM verifications WHERE id=$1', [request.id]);
    assert.deepEqual(saved, { document_type: 'cnh', status: 'approved', reviewed_by: admin.user.id });
  }
  assert.deepEqual(await s.db.one('SELECT * FROM verifications WHERE id=$1', [previousRequest.id]), snapshot);
});
