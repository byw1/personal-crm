CREATE TABLE `file_data` (
	`file_id` text PRIMARY KEY NOT NULL,
	`thumb` blob,
	`data` blob NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text,
	`note_id` text,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`has_thumb` integer DEFAULT false NOT NULL,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "files_one_home" CHECK(("files"."person_id" is null) <> ("files"."note_id" is null))
);
--> statement-breakpoint
CREATE INDEX `files_person_idx` ON `files` (`person_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `files_note_idx` ON `files` (`note_id`);