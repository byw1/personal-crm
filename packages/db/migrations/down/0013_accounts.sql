-- loses: The security log, printed recovery codes, key expiry dates and who is marked private. If you have private people, every API key is revoked and webhooks are turned off, because the older version can't hide anyone from them.
UPDATE `api_keys` SET `revoked_at` = cast(unixepoch('subsec') * 1000 as integer) WHERE `revoked_at` IS NULL AND (`expires_at` <= cast(unixepoch('subsec') * 1000 as integer) OR EXISTS (SELECT 1 FROM `people` WHERE `private` = 1));
--> statement-breakpoint
UPDATE `webhooks` SET `enabled` = 0 WHERE EXISTS (SELECT 1 FROM `people` WHERE `private` = 1);
--> statement-breakpoint
DROP TABLE `security_events`;
--> statement-breakpoint
DROP TABLE `known_devices`;
--> statement-breakpoint
DROP TABLE `recovery_codes`;
--> statement-breakpoint
ALTER TABLE `api_keys` DROP COLUMN `lifetime_days`;
--> statement-breakpoint
ALTER TABLE `api_keys` DROP COLUMN `expires_at`;
--> statement-breakpoint
ALTER TABLE `people` DROP COLUMN `private`;
