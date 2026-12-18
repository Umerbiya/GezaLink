\set VERBOSITY verbose
\echo '--- 1. forged amount (1.00 against a 100.00 posting fee), as authenticated'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"65575b8a-4666-4823-ba3a-e29b633bd6c9","role":"authenticated"}', true);
INSERT INTO orders (id, user_id, reference, subtotal, vat_amount, total, expires_at) VALUES ('11111111-1111-4111-8111-111111111111', '65575b8a-4666-4823-ba3a-e29b633bd6c9', 'ZZZZZ2', 1, 0, 1, now() + interval '3 days');
INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ('11111111-1111-4111-8111-111111111111', 'ebaa3b5c-1f2a-4d78-ac37-4aa9ef201d04', 'posting_fee', 1, 1.00);
ROLLBACK;
\echo '--- 2. the right amount, same buyer, same path (positive control, rolled back)'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"65575b8a-4666-4823-ba3a-e29b633bd6c9","role":"authenticated"}', true);
INSERT INTO orders (id, user_id, reference, subtotal, vat_amount, total, expires_at) VALUES ('22222222-2222-4222-8222-222222222222', '65575b8a-4666-4823-ba3a-e29b633bd6c9', 'ZZZZZ3', 86.96, 13.04, 100, now() + interval '3 days');
INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ('22222222-2222-4222-8222-222222222222', 'ebaa3b5c-1f2a-4d78-ac37-4aa9ef201d04', 'posting_fee', 1, 100.00) RETURNING quantity, unit_amount;
ROLLBACK;
\echo '--- 3. back-dated order (created_at 3 days ago), as authenticated'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"65575b8a-4666-4823-ba3a-e29b633bd6c9","role":"authenticated"}', true);
INSERT INTO orders (id, user_id, reference, subtotal, vat_amount, total, expires_at, created_at) VALUES ('33333333-3333-4333-8333-333333333333', '65575b8a-4666-4823-ba3a-e29b633bd6c9', 'ZZZZZ4', 86.96, 13.04, 100, now() + interval '3 days', now() - interval '3 days');
INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ('33333333-3333-4333-8333-333333333333', 'ebaa3b5c-1f2a-4d78-ac37-4aa9ef201d04', 'posting_fee', 1, 100.00);
ROLLBACK;
\echo '--- rows left behind'
SELECT count(*) AS leftover_orders FROM orders WHERE id IN ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
