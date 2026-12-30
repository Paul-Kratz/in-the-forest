-- Pause old writers before running this migration. Keep the source tables for rollback.
-- JSON would silently encode nonfinite scores as strings.
DO $$
BEGIN
  IF EXISTS (SELECT FROM scores WHERE score IN ('NaN', 'Infinity', '-Infinity') OR NOT isfinite(scored_at))
    OR EXISTS (SELECT FROM shoot_participants WHERE NOT isfinite(joined_at)) THEN
    RAISE EXCEPTION 'Cannot convert nonfinite scores or timestamps to JSONB';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "shoots" ADD COLUMN "participants" jsonb;
--> statement-breakpoint
SET LOCAL extra_float_digits = 3;
--> statement-breakpoint
UPDATE shoots AS shoot SET participants = (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'userId', p.user_id,
    'guestName', p.guest_name,
    'guestNameNormalized', p.guest_name_normalized,
    'pegColor', p.peg_color,
    'joinedAt', to_char(p.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scores', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'roundNumber', s.round_number,
        'score', s.score,
        'scoredAt', to_char(s.scored_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) ORDER BY s.position), '[]'::jsonb)
      FROM scores s WHERE s.participant_id = p.id
    )
  ) ORDER BY p.position), '[]'::jsonb)
  FROM shoot_participants p WHERE p.shoot_id = shoot.id
);
--> statement-breakpoint
ALTER TABLE "shoots" ALTER COLUMN "participants" SET NOT NULL;
--> statement-breakpoint
-- Retired participant rows must not prevent account deletion.
ALTER TABLE "shoot_participants" DROP CONSTRAINT "shoot_participants_user_id_users_id_fk";
