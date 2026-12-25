CREATE TABLE `oauth_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`key_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`access_hash` text NOT NULL,
	`access_expires_at` integer NOT NULL,
	`refresh_hash` text NOT NULL,
	`prev_refresh_hash` text,
	`refresh_expires_at` integer NOT NULL,
	`rotated_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_grants_access_hash_unique` ON `oauth_grants` (`access_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_grants_refresh_hash_unique` ON `oauth_grants` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `oauth_grants_key_idx` ON `oauth_grants` (`key_id`);--> statement-breakpoint
CREATE INDEX `oauth_grants_prev_idx` ON `oauth_grants` (`prev_refresh_hash`);