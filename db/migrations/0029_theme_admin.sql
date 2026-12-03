-- 0029 · Theme administration (/admin/tematicas). Additive only: every existing
-- theme stays active and keeps its order. An archived theme is hidden from the
-- store and from new designs; designs that have it, and numbering history, keep it.
-- Reverse: ALTER TABLE design_themes DROP COLUMN active, DROP COLUMN updated_at;

ALTER TABLE design_themes
  ADD COLUMN active     boolean     NOT NULL DEFAULT true,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
