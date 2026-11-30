-- Amplia os tipos aceitos sem modificar documentos ou verificações existentes.
ALTER TABLE verifications DROP CONSTRAINT verifications_document_type_check;
ALTER TABLE verifications
  ADD CONSTRAINT verifications_document_type_check CHECK (document_type IN ('identity', 'cnh', 'cnpj', 'address_proof', 'certificate'));
