CREATE TABLE "scoring_formats" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"organization" text,
	"rules" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shoots" ADD COLUMN "scoringFormat" jsonb;