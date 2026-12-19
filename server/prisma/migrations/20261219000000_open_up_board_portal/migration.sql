-- The UP Board Class 10 portal is already published in the public exam
-- registry, but its term configuration was left in DRAFT.  That caused every
-- authenticated student request to be rejected as "portal is not open yet".
-- Open only that published portal; other board terms retain their configured
-- lifecycle state.
UPDATE "BoardTerm"
SET "settings" = jsonb_set(
  jsonb_set(COALESCE("settings", '{}'::jsonb), '{status}', '"ACTIVE"'::jsonb, true),
  '{comingSoon}', 'false'::jsonb,
  true
)
WHERE "board" = 'UP_BOARD_CLASS_10'
  AND COALESCE("settings"->>'status', 'ACTIVE') = 'DRAFT';
