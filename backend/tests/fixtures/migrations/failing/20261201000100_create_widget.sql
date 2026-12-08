CREATE TABLE "migration_test"."widget" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "widget_name_idx" ON "migration_test"."widget" ("name");
