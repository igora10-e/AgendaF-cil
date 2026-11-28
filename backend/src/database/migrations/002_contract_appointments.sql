-- Vínculo opcional: preserva todos os agendamentos e contratos existentes.
ALTER TABLE appointments ADD COLUMN contract_id BIGINT REFERENCES contracts(id);
CREATE UNIQUE INDEX appointments_active_contract_key ON appointments(contract_id)
  WHERE contract_id IS NOT NULL AND status <> 'cancelled';
