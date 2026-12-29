CREATE INDEX `notes_touch_idx` ON `notes` (`touch_id`);--> statement-breakpoint
CREATE INDEX `reminders_company_idx` ON `reminders` (`company_id`);--> statement-breakpoint
CREATE INDEX `talking_points_touch_idx` ON `talking_points` (`touch_id`);--> statement-breakpoint
CREATE INDEX `sync_suggestions_person_idx` ON `sync_suggestions` (`person_id`);--> statement-breakpoint
CREATE INDEX `sync_suggestions_touch_idx` ON `sync_suggestions` (`touch_id`);--> statement-breakpoint
CREATE INDEX `open_loops_reminder_idx` ON `open_loops` (`reminder_id`);--> statement-breakpoint
CREATE INDEX `auto_touches_person_idx` ON `auto_touches` (`person_id`);--> statement-breakpoint
CREATE INDEX `email_messages_touch_idx` ON `email_messages` (`touch_id`);--> statement-breakpoint
CREATE INDEX `outbox_touch_idx` ON `outbox` (`touch_id`);