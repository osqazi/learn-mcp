-- Enable pgvector so Postgres can store and compare embeddings.
CREATE EXTENSION IF NOT EXISTS vector;

-- One row per policy document. The company is part of the key.
CREATE TABLE policy_documents (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  document_id text NOT NULL CHECK (length(trim(document_id)) > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  file text,
  PRIMARY KEY (org_id, document_id)
);

-- One row per passage (one rule). The company and the embedding share a row,
-- so a search can narrow by company before it searches by meaning.
CREATE TABLE policy_passages (
  org_id text NOT NULL CHECK (length(trim(org_id)) > 0),
  document_id text NOT NULL CHECK (length(trim(document_id)) > 0),
  line integer NOT NULL CHECK (line > 0),
  content text NOT NULL CHECK (length(trim(content)) > 0),
  embedding_model text NOT NULL,
  embedding vector(1024) NOT NULL,
  content_sha256 bytea NOT NULL,
  embedded_sha256 bytea NOT NULL,
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id)
    REFERENCES policy_documents (org_id, document_id)
    ON DELETE CASCADE,
  CONSTRAINT embedding_matches_content
    CHECK (embedded_sha256 = content_sha256)
);

-- A plain sentence per sample product, so products can be searched by meaning.
ALTER TABLE products ADD COLUMN description text;
ALTER TABLE products ADD COLUMN description_embedding vector(1024);

-- Descriptions are product facts shared by every company, so update every row
-- regardless of the tenant set for this migration.
SET LOCAL row_security = off;
UPDATE products
SET description = CASE product_id
  WHEN 'prod-coffee' THEN 'Ground coffee in a 500 gram bag, roasted for everyday brewing.'
  WHEN 'prod-sugar' THEN 'Brown sugar in a 2 kilogram bag for baking and sweetening.'
  WHEN 'prod-rice' THEN 'Basmati rice in a 5 kilogram bag with long grains.'
  WHEN 'prod-tea' THEN 'Spiced chai tea in a 500 gram pack with warm spices.'
  WHEN 'prod-flour' THEN 'Whole wheat flour in a 10 kilogram bag for baking.'
  WHEN 'prod-lentils' THEN 'Red lentils in a 2 kilogram bag for cooking.'
  WHEN 'prod-oil' THEN 'Sunflower oil in a 3 litre bottle for cooking.'
  WHEN 'prod-soap' THEN 'Dish soap in a 1 litre bottle for cleaning dishes.'
  WHEN 'prod-hamper' THEN 'A seasonal gift hamper with assorted items.'
  ELSE description
END
WHERE description IS NULL;

-- Row-level security, exactly like step 6: forced, with USING and WITH CHECK.
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_documents
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_passages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_passages
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Connector role: read and write business rows, no BYPASSRLS.
GRANT SELECT, INSERT, UPDATE, DELETE ON policy_documents, policy_passages
  TO stockroom_connector;

-- Vector index for when a company grows. At this size the database does an
-- exact scan; the index is ready for later.
CREATE INDEX policy_passages_embedding
  ON policy_passages USING hnsw (embedding vector_cosine_ops);