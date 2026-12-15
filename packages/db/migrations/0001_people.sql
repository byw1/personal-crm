CREATE TABLE `circles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`cadence_days` integer,
	`color` text DEFAULT 'neutral' NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`domain` text,
	`website` text,
	`summary` text,
	`city` text,
	`region` text,
	`country` text,
	`archived_at` integer,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `companies_name_idx` ON `companies` ("name" collate nocase);--> statement-breakpoint
CREATE INDEX `companies_domain_idx` ON `companies` (`domain`);--> statement-breakpoint
CREATE TABLE `company_tags` (
	`company_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`company_id`, `tag_id`),
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `company_tags_tag_idx` ON `company_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `contact_methods` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text,
	`value` text NOT NULL,
	`normalized` text,
	`is_primary` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `contact_methods_person_idx` ON `contact_methods` (`person_id`);--> statement-breakpoint
CREATE INDEX `contact_methods_normalized_idx` ON `contact_methods` (`kind`,`normalized`);--> statement-breakpoint
CREATE TABLE `important_dates` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text,
	`month` integer NOT NULL,
	`day` integer NOT NULL,
	`year` integer,
	`remind_days_before` integer DEFAULT 0,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "important_dates_month" CHECK("important_dates"."month" between 1 and 12),
	CONSTRAINT "important_dates_day" CHECK("important_dates"."day" between 1 and 31)
);
--> statement-breakpoint
CREATE INDEX `important_dates_person_idx` ON `important_dates` (`person_id`);--> statement-breakpoint
CREATE INDEX `important_dates_month_day_idx` ON `important_dates` (`month`,`day`);--> statement-breakpoint
CREATE TABLE `note_mentions` (
	`note_id` text NOT NULL,
	`person_id` text,
	`company_id` text,
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "note_mentions_one_target" CHECK(("note_mentions"."person_id" is null) <> ("note_mentions"."company_id" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `note_mentions_person_uq` ON `note_mentions` (`note_id`,`person_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `note_mentions_company_uq` ON `note_mentions` (`note_id`,`company_id`);--> statement-breakpoint
CREATE INDEX `note_mentions_person_idx` ON `note_mentions` (`person_id`);--> statement-breakpoint
CREATE INDEX `note_mentions_company_idx` ON `note_mentions` (`company_id`);--> statement-breakpoint
CREATE TABLE `notes` (
	`id` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`person_id` text,
	`company_id` text,
	`touch_id` text,
	`pinned_at` integer,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`touch_id`) REFERENCES `touches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `notes_person_idx` ON `notes` (`person_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `notes_company_idx` ON `notes` (`company_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`first_name` text NOT NULL,
	`last_name` text,
	`nickname` text,
	`summary` text,
	`photo_path` text,
	`how_we_met` text,
	`met_on` text,
	`introduced_by_id` text,
	`city` text,
	`region` text,
	`country` text,
	`time_zone` text,
	`latitude` real,
	`longitude` real,
	`circle_id` text,
	`cadence_days` integer,
	`last_touch_at` integer,
	`snoozed_until` integer,
	`starred` integer DEFAULT false NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`archived_at` integer,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`introduced_by_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`circle_id`) REFERENCES `circles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `people_name_idx` ON `people` ("first_name" collate nocase,"last_name" collate nocase);--> statement-breakpoint
CREATE INDEX `people_city_idx` ON `people` ("city" collate nocase);--> statement-breakpoint
CREATE INDEX `people_circle_idx` ON `people` (`circle_id`);--> statement-breakpoint
CREATE INDEX `people_last_touch_idx` ON `people` (`last_touch_at`);--> statement-breakpoint
CREATE INDEX `people_introduced_by_idx` ON `people` (`introduced_by_id`);--> statement-breakpoint
CREATE TABLE `person_tags` (
	`person_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`person_id`, `tag_id`),
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `person_tags_tag_idx` ON `person_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `positions` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`company_id` text NOT NULL,
	`title` text,
	`started_on` text,
	`ended_on` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `positions_person_idx` ON `positions` (`person_id`);--> statement-breakpoint
CREATE INDEX `positions_company_idx` ON `positions` (`company_id`);--> statement-breakpoint
CREATE TABLE `relationships` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`related_person_id` text,
	`related_name` text,
	`kind` text NOT NULL,
	`label` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`related_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "relationships_has_other_side" CHECK("relationships"."related_person_id" is not null or "relationships"."related_name" is not null)
);
--> statement-breakpoint
CREATE INDEX `relationships_person_idx` ON `relationships` (`person_id`);--> statement-breakpoint
CREATE INDEX `relationships_related_idx` ON `relationships` (`related_person_id`);--> statement-breakpoint
CREATE TABLE `reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text,
	`company_id` text,
	`title` text NOT NULL,
	`due_on` text NOT NULL,
	`repeat` text DEFAULT 'none' NOT NULL,
	`snoozed_until` text,
	`done_at` integer,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reminders_due_idx` ON `reminders` (`done_at`,`due_on`);--> statement-breakpoint
CREATE INDEX `reminders_person_idx` ON `reminders` (`person_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'neutral' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_uq` ON `tags` ("name" collate nocase);--> statement-breakpoint
CREATE TABLE `talking_points` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`body` text NOT NULL,
	`done_at` integer,
	`touch_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`touch_id`) REFERENCES `touches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `talking_points_person_idx` ON `talking_points` (`person_id`,`done_at`);--> statement-breakpoint
CREATE TABLE `touch_people` (
	`touch_id` text NOT NULL,
	`person_id` text NOT NULL,
	PRIMARY KEY(`touch_id`, `person_id`),
	FOREIGN KEY (`touch_id`) REFERENCES `touches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `touch_people_person_idx` ON `touch_people` (`person_id`);--> statement-breakpoint
CREATE TABLE `touches` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`body` text,
	`deleted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `touches_occurred_idx` ON `touches` (`occurred_at`);--> statement-breakpoint
-- Default circles (item 10). Renamable and editable in Settings.
INSERT INTO `circles` (`id`, `name`, `cadence_days`, `color`, `sort`) VALUES
	('cir_inner', 'Inner circle', 14, 'rose', 0),
	('cir_close', 'Close', 30, 'amber', 1),
	('cir_network', 'Network', 90, 'sky', 2),
	('cir_acquaintance', 'Acquaintances', NULL, 'neutral', 3);
