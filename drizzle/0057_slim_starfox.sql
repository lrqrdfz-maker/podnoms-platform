CREATE TYPE "public"."bandwidth_direction" AS ENUM('out', 'in');--> statement-breakpoint
CREATE TYPE "public"."bandwidth_kind" AS ENUM('audio', 'hls', 'live', 'images', 'upload', 'download');--> statement-breakpoint
CREATE TABLE "bandwidth_usage" (
	"day" date NOT NULL,
	"direction" "bandwidth_direction" NOT NULL,
	"kind" "bandwidth_kind" NOT NULL,
	"showId" text,
	"userId" text,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bandwidth_usage_key" UNIQUE NULLS NOT DISTINCT("day","direction","kind","showId","userId")
);
