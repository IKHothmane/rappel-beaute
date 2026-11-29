BEGIN;

UPDATE "Plan"
SET price = 470,
    "annualPrice" = 4700,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE code = 'INSTITUT' AND active AND currency = 'MAD';

UPDATE "PlatformConfig"
SET data = jsonb_set(
      data,
      '{billing}',
      COALESCE(data->'billing', '{}'::jsonb)
        || jsonb_build_object('price', 470, 'publicPrice', 470, 'annualPrice', 4700)
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE id = 'default';

COMMIT;
