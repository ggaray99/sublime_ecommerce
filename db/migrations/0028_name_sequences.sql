-- 0028 · Automatic names by group: "Perros 04" for designs (by theme) and
-- "Remeras 01" for products (by category). See src/server/naming/ and
-- odd/tasks/auto-naming.md. Additive only: no existing row is renamed or renumbered.

-- The last number handed out per entity and group. It only goes up: archiving or
-- deleting never frees a number. A group gets its row the first time it asks for one.
CREATE TABLE name_sequences (
  entity       text        NOT NULL CHECK (entity IN ('design', 'product')),
  group_key    text        NOT NULL CHECK (length(group_key) BETWEEN 1 AND 64),  -- design_themes.id or categories.id
  last_number  integer     NOT NULL CHECK (last_number >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity, group_key)
);

-- The group and number a design got when it was created. They never change after
-- that, even when its name or themes change. Rows from before this migration have none.
ALTER TABLE designs
  ADD COLUMN name_theme_id uuid    REFERENCES design_themes (id),
  ADD COLUMN name_number   integer CHECK (name_number > 0),
  ADD COLUMN name_source   text    NOT NULL DEFAULT 'custom' CHECK (name_source IN ('auto', 'custom')),
  ADD CONSTRAINT designs_name_number_group CHECK ((name_number IS NULL) = (name_theme_id IS NULL));

-- A number is used once per group, whatever the counter says.
CREATE UNIQUE INDEX designs_name_number_uq ON designs (name_theme_id, name_number) WHERE name_number IS NOT NULL;

ALTER TABLE products
  ADD COLUMN name_category_id text    REFERENCES categories (id),
  ADD COLUMN name_number      integer CHECK (name_number > 0),
  ADD COLUMN name_source      text    NOT NULL DEFAULT 'custom' CHECK (name_source IN ('auto', 'custom')),
  ADD CONSTRAINT products_name_number_group CHECK ((name_number IS NULL) = (name_category_id IS NULL));

CREATE UNIQUE INDEX products_name_number_uq ON products (name_category_id, name_number) WHERE name_number IS NOT NULL;
