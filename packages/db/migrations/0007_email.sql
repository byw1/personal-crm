CREATE TABLE `email_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`thread_key` text NOT NULL,
	`direction` text NOT NULL,
	`from_email` text NOT NULL,
	`from_name` text,
	`subject` text,
	`snippet` text,
	`sent_at` integer NOT NULL,
	`touch_id` text,
	`handled_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`touch_id`) REFERENCES `touches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_messages_message_id_idx` ON `email_messages` (`message_id`);--> statement-breakpoint
CREATE INDEX `email_messages_thread_idx` ON `email_messages` (`thread_key`,`sent_at`);--> statement-breakpoint
CREATE INDEX `email_messages_sent_idx` ON `email_messages` (`sent_at`);--> statement-breakpoint
CREATE TABLE `email_people` (
	`email_id` text NOT NULL,
	`person_id` text NOT NULL,
	`role` text NOT NULL,
	PRIMARY KEY(`email_id`, `person_id`),
	FOREIGN KEY (`email_id`) REFERENCES `email_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `email_people_person_idx` ON `email_people` (`person_id`);