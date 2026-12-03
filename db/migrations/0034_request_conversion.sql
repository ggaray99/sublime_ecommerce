-- 0034 · One-time conversion of an accepted custom request into an order
-- (docs/admin-requests-operations.md, "Conversion to an order"). The order links
-- to the request and the quote version it was made from; the link is unique, so
-- a request becomes at most one order. Its line has no catalog variant, stock or
-- reservation, and its money stays in custom_request_payments.
-- Additive: no existing row or value changes.
-- Reverse (only while no request was converted; converted orders have no catalog
-- line to fall back to and would have to be removed by hand first):
--   ALTER TABLE order_items DROP CONSTRAINT order_items_custom_line_check, ALTER COLUMN variant_id SET NOT NULL;
--   ALTER TABLE orders DROP CONSTRAINT orders_custom_quote_fk, DROP CONSTRAINT orders_custom_request_check,
--     DROP COLUMN custom_quote_version, DROP COLUMN custom_request_id;
--   ALTER TABLE custom_requests DROP CONSTRAINT custom_requests_converted_check, DROP COLUMN converted_at;

ALTER TABLE custom_requests
  -- Set in the statement that creates the order. It lives on the request row so
  -- that a payment, cancel or delivery racing the conversion sees it under the row lock.
  ADD COLUMN converted_at timestamptz,
  ADD CONSTRAINT custom_requests_converted_check CHECK (
    converted_at IS NULL OR status IN ('accepted', 'in_production', 'delivered', 'cancelled'));

ALTER TABLE orders
  ADD COLUMN custom_request_id    uuid UNIQUE REFERENCES custom_requests (id),
  ADD COLUMN custom_quote_version integer,
  ADD CONSTRAINT orders_custom_request_check CHECK ((custom_request_id IS NULL) = (custom_quote_version IS NULL)),
  ADD CONSTRAINT orders_custom_quote_fk FOREIGN KEY (custom_request_id, custom_quote_version)
    REFERENCES custom_request_quotes (request_id, version);

-- A made-to-order line has no catalog product; catalog lines keep their variant.
ALTER TABLE order_items
  ALTER COLUMN variant_id DROP NOT NULL,
  ADD CONSTRAINT order_items_custom_line_check CHECK (variant_id IS NOT NULL OR (product_legacy_id = '' AND design_id IS NULL));
