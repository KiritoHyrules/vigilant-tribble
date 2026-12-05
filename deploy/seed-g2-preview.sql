BEGIN;

DO $seed$
DECLARE
  actor_id uuid;
  visible_case uuid := gen_random_uuid();
  hidden_case uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'trasu_g2_validation' THEN
    RAISE EXCEPTION 'Wrong database for the disposable G2 preview';
  END IF;

  SELECT a.participant_id INTO STRICT actor_id
  FROM account a
  JOIN participant_role pr ON pr.participant_id = a.participant_id
  WHERE a.login_key = 'g2-preview-analyst' AND a.disabled_at IS NULL
    AND pr.role_code = 'analyst';

  INSERT INTO identification_space(code, label)
  VALUES ('g2-preview', 'Synthetic G2 preview');

  INSERT INTO case_record(id, classification_code, operational_summary)
  VALUES (visible_case, 'ordinary', 'Expediente ficticio visible de G2'),
         (hidden_case, 'ordinary', 'Expediente ficticio fuera del alcance de G2');

  INSERT INTO case_reference(case_id, space_code, original_reference, is_primary, source_kind, source_key)
  VALUES (visible_case, 'g2-preview', 'G2-PREVIEW-VISIBLE', true, 'test_fixture', 'g2-preview'),
         (hidden_case, 'g2-preview', 'G2-PREVIEW-HIDDEN', true, 'test_fixture', 'g2-preview');

  INSERT INTO responsibility(case_id, scope, holder_id, started_at, source_kind, source_key)
  VALUES (visible_case, 'analyst', actor_id, clock_timestamp(), 'test_fixture', 'g2-preview');
END
$seed$;

COMMIT;
