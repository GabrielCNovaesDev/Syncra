-- Unidade 2: link público do bot, origem da conversa, autoria do catálogo e unicidade de aquisição.
ALTER TABLE bots
  ADD COLUMN IF NOT EXISTS slug_publico text,
  ADD COLUMN IF NOT EXISTS link_publico_ativo boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS bots_slug_publico_idx ON bots (slug_publico);

ALTER TABLE conversas
  ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'estudio';
CREATE INDEX IF NOT EXISTS conversas_expurgo_idx ON conversas (expurgo_em);

ALTER TABLE catalogo_itens
  ADD COLUMN IF NOT EXISTS autor_conta_id uuid REFERENCES contas (id);
CREATE UNIQUE INDEX IF NOT EXISTS catalogo_itens_versao_idx ON catalogo_itens (bot_versao_id);

CREATE UNIQUE INDEX IF NOT EXISTS aquisicoes_conta_item_idx ON aquisicoes (conta_id, catalogo_item_id);
CREATE INDEX IF NOT EXISTS assinaturas_conta_idx ON assinaturas (conta_id, estado);
