CREATE SEQUENCE "public"."users_user_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1;
--> statement-breakpoint
CREATE TABLE "mongo_archive"."user_numbers" (
  "user_id" text PRIMARY KEY NOT NULL,
  "user_number" integer NOT NULL,
  "backfilled" boolean DEFAULT false NOT NULL,
  CONSTRAINT "user_numbers_user_number_unique" UNIQUE("user_number")
);
--> statement-breakpoint
ALTER TABLE "mongo_archive"."import_state" ADD COLUMN "legacy_numbering" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Retain the original staging checksum, including any pre-existing drift.
UPDATE mongo_archive.import_state SET legacy_numbering = true WHERE id = 'staged';
--> statement-breakpoint
ALTER TABLE public.users ALTER COLUMN user_number SET DEFAULT nextval('public.users_user_number_seq'::regclass);
--> statement-breakpoint
ALTER SEQUENCE public.users_user_number_seq OWNED BY public.users.user_number;
--> statement-breakpoint
-- The ALTER TABLE lock protects this allocation until the migration commits.
WITH missing AS (
  SELECT id, row_number() OVER (ORDER BY
    coalesce(created_at, CASE WHEN id ~ '^[0-9a-fA-F]{24}$'
      THEN to_timestamp(('x' || left(id, 8))::bit(32)::bigint) END) NULLS LAST,
    id COLLATE "C"
  ) AS position
  FROM public.users WHERE user_number IS NULL
)
INSERT INTO mongo_archive.user_numbers (user_id, user_number, backfilled)
SELECT u.id, coalesce(u.user_number, greatest(0, max(u.user_number) OVER ()) + m.position),
  u.user_number IS NULL
FROM public.users u LEFT JOIN missing m ON m.id = u.id;
--> statement-breakpoint
UPDATE public.users u SET user_number = n.user_number
FROM mongo_archive.user_numbers n WHERE n.user_id = u.id AND n.backfilled;
--> statement-breakpoint
ALTER TABLE public.users ALTER COLUMN user_number SET NOT NULL;
--> statement-breakpoint
SELECT setval('public.users_user_number_seq', greatest(1, max(user_number)::bigint + 1), false)
FROM public.users;
