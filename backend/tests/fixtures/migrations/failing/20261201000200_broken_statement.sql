ALTER TABLE "migration_test"."widget" ADD COLUMN "note" text;
--> statement-breakpoint
ALTER TABLE "migration_test"."missing_table" ADD COLUMN "x" integer;
