-- Bug reports and requests become issues without an approval card; founders can turn it off per tracker.
ALTER TABLE "TrackerConnection" ALTER COLUMN "alwaysCreate" SET DEFAULT true;
UPDATE "TrackerConnection" SET "alwaysCreate" = true;
