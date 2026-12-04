-- 0037 · Shared catalog. Products get a type (what the buyer filters by) and the
-- same subcategories as designs (design_themes). The old products.theme column
-- stays as it is: nothing is copied from it, since every product defaulted to one.

ALTER TABLE products
  ADD COLUMN product_type text NOT NULL DEFAULT 'otro' CHECK (product_type IN ('sticker', 'remera', 'taza', 'pack', 'otro'));

-- Only the original categories say what a product is.
UPDATE products SET product_type = CASE category_id WHEN 'stickers' THEN 'sticker' WHEN 'packs' THEN 'pack' ELSE 'remera' END
WHERE category_id IN ('stickers', 'packs', 'indumentaria');

CREATE TABLE product_theme_links (
  product_id  uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  theme_id    uuid NOT NULL REFERENCES design_themes (id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, theme_id)
);

CREATE INDEX product_theme_links_theme_idx ON product_theme_links (theme_id);
