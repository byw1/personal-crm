CREATE TABLE `open_loops` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`key` text NOT NULL,
	`title` text NOT NULL,
	`quote` text NOT NULL,
	`due_on` text,
	`found_by` text DEFAULT 'rules' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`reminder_id` text,
	`resolved_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reminder_id`) REFERENCES `reminders`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `open_loops_key_idx` ON `open_loops` (`key`);--> statement-breakpoint
CREATE INDEX `open_loops_status_idx` ON `open_loops` (`status`);--> statement-breakpoint
CREATE INDEX `open_loops_person_idx` ON `open_loops` (`person_id`);