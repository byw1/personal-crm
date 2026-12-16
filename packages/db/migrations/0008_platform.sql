CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`key_hash` text NOT NULL,
	`scope` text DEFAULT 'write' NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `api_keys_prefix_idx` ON `api_keys` (`prefix`);--> statement-breakpoint
CREATE TABLE `events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`person_id` text,
	`subject_id` text,
	`depth` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_created_idx` ON `events` (`created_at`);--> statement-breakpoint
CREATE TABLE `rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`trigger` text NOT NULL,
	`conditions` text DEFAULT '[]' NOT NULL,
	`actions` text DEFAULT '[]' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`run_count` integer DEFAULT 0 NOT NULL,
	`last_run_at` integer,
	`last_error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`webhook_id` text NOT NULL,
	`event_seq` integer,
	`event_type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer,
	`response_code` integer,
	`error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhook_deliveries_hook_idx` ON `webhook_deliveries` (`webhook_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhook_deliveries_due_idx` ON `webhook_deliveries` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`description` text,
	`event_types` text DEFAULT '[]' NOT NULL,
	`secret` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_by` text DEFAULT 'manual' NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER `events_person_created` AFTER INSERT ON `people` WHEN (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('person.created', new.id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_person_deleted` AFTER UPDATE OF deleted_at ON `people` WHEN old.deleted_at IS NULL AND new.deleted_at IS NOT NULL AND (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('person.deleted', new.id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_person_restored` AFTER UPDATE OF deleted_at ON `people` WHEN old.deleted_at IS NOT NULL AND new.deleted_at IS NULL AND (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('person.restored', new.id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_touch_logged` AFTER INSERT ON `touch_people` WHEN (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('touch.logged', new.person_id, new.touch_id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_note_created` AFTER INSERT ON `notes` WHEN (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('note.created', new.person_id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_reminder_created` AFTER INSERT ON `reminders` WHEN (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('reminder.created', new.person_id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_reminder_completed` AFTER UPDATE OF done_at ON `reminders` WHEN old.done_at IS NULL AND new.done_at IS NOT NULL AND (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('reminder.completed', new.person_id, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER `events_tag_added` AFTER INSERT ON `person_tags` WHEN (EXISTS (SELECT 1 FROM api_keys WHERE revoked_at IS NULL) OR EXISTS (SELECT 1 FROM webhooks WHERE enabled = 1) OR EXISTS (SELECT 1 FROM rules WHERE enabled = 1)) BEGIN
  INSERT INTO events (type, person_id, subject_id) VALUES ('tag.added', new.person_id, new.tag_id);
END;
