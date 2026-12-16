CREATE TABLE `auto_touches` (
	`source` text NOT NULL,
	`key` text NOT NULL,
	`person_id` text,
	`touch_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`source`, `key`),
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`touch_id`) REFERENCES `touches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `auto_touches_touch_idx` ON `auto_touches` (`touch_id`);--> statement-breakpoint
CREATE TABLE `comm_days` (
	`handle` text NOT NULL,
	`day` text NOT NULL,
	`channel` text NOT NULL,
	`inbound` integer DEFAULT 0 NOT NULL,
	`outbound` integer DEFAULT 0 NOT NULL,
	`seconds` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`handle`, `day`, `channel`)
);
--> statement-breakpoint
CREATE INDEX `comm_days_day_idx` ON `comm_days` (`day`);--> statement-breakpoint
CREATE TABLE `comm_threads` (
	`handle` text PRIMARY KEY NOT NULL,
	`last_in_at` integer,
	`last_out_at` integer,
	`last_in_kind` text,
	`last_in_preview` text,
	`dismissed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comm_threads_in_idx` ON `comm_threads` (`last_in_at`);