-- Search everything: what you wrote about calls and meetings, reminders, email
-- subjects and things to bring up join people, companies and notes.
--
-- `search_index` becomes an ordinary table with an index on (kind, ref_id), so
-- replacing one record's row no longer reads the whole index. The full-text
-- index over it is `search_fts`, kept current by the three `search_fts_*`
-- triggers. The triggers from 0002 that write people, companies and notes are
-- untouched: they name the table, not what kind of table it is. That is also
-- what lets the undo work, since an undo can't contain a trigger.
--
-- To make something else searchable, add triggers that keep one row per record
-- in `search_index`, and a line for its kind in packages/db/src/search.ts.
DROP TABLE `search_index`;
--> statement-breakpoint
CREATE TABLE `search_index` (
	`id` integer PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ref_id` text NOT NULL,
	`parent_id` text,
	`title` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `search_index_ref_idx` ON `search_index` (`ref_id`,`kind`);
--> statement-breakpoint
CREATE INDEX `search_index_parent_idx` ON `search_index` (`parent_id`);
--> statement-breakpoint
CREATE VIRTUAL TABLE `search_fts` USING fts5(
	title,
	body,
	content = 'search_index',
	content_rowid = 'id',
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '1 2 3'
);
--> statement-breakpoint
-- Every word in the index, for finding the ones a typo was close to.
CREATE VIRTUAL TABLE `search_words` USING fts5vocab('search_fts', 'row');
--> statement-breakpoint
CREATE TRIGGER `search_fts_insert` AFTER INSERT ON `search_index` BEGIN
  INSERT INTO search_fts (rowid, title, body) VALUES (new.id, new.title, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_update` AFTER UPDATE ON `search_index` BEGIN
  INSERT INTO search_fts (search_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO search_fts (rowid, title, body) VALUES (new.id, new.title, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_fts_delete` AFTER DELETE ON `search_index` BEGIN
  INSERT INTO search_fts (search_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_touches_insert` AFTER INSERT ON `touches` WHEN trim(coalesce(new.body, '')) <> '' BEGIN
  INSERT INTO search_index (kind, ref_id, body) VALUES ('touch', new.id, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_touches_update` AFTER UPDATE OF `body` ON `touches` BEGIN
  DELETE FROM search_index WHERE kind = 'touch' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, body)
    SELECT 'touch', new.id, new.body WHERE trim(coalesce(new.body, '')) <> '';
END;
--> statement-breakpoint
CREATE TRIGGER `search_touches_delete` AFTER DELETE ON `touches` BEGIN
  DELETE FROM search_index WHERE kind = 'touch' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_reminders_insert` AFTER INSERT ON `reminders` BEGIN
  INSERT INTO search_index (kind, ref_id, parent_id, title)
    VALUES ('reminder', new.id, coalesce(new.person_id, new.company_id), new.title);
END;
--> statement-breakpoint
CREATE TRIGGER `search_reminders_update` AFTER UPDATE OF `title`, `person_id`, `company_id` ON `reminders` BEGIN
  DELETE FROM search_index WHERE kind = 'reminder' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title)
    VALUES ('reminder', new.id, coalesce(new.person_id, new.company_id), new.title);
END;
--> statement-breakpoint
CREATE TRIGGER `search_reminders_delete` AFTER DELETE ON `reminders` BEGIN
  DELETE FROM search_index WHERE kind = 'reminder' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_talking_points_insert` AFTER INSERT ON `talking_points` BEGIN
  INSERT INTO search_index (kind, ref_id, parent_id, body)
    VALUES ('point', new.id, new.person_id, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_talking_points_update` AFTER UPDATE OF `body`, `person_id` ON `talking_points` BEGIN
  DELETE FROM search_index WHERE kind = 'point' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, body)
    VALUES ('point', new.id, new.person_id, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_talking_points_delete` AFTER DELETE ON `talking_points` BEGIN
  DELETE FROM search_index WHERE kind = 'point' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_email_insert` AFTER INSERT ON `email_messages` BEGIN
  INSERT INTO search_index (kind, ref_id, title, body)
    VALUES ('email', new.id, coalesce(new.subject, ''), coalesce(new.snippet, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_email_update` AFTER UPDATE OF `subject`, `snippet` ON `email_messages` BEGIN
  DELETE FROM search_index WHERE kind = 'email' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, title, body)
    VALUES ('email', new.id, coalesce(new.subject, ''), coalesce(new.snippet, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `search_email_delete` AFTER DELETE ON `email_messages` BEGIN
  DELETE FROM search_index WHERE kind = 'email' AND ref_id = old.id;
END;
--> statement-breakpoint
-- Fill it from what's already here.
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p;
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'company', c.id, NULL, c.name, trim(coalesce(c.domain,'') || ' ' || coalesce(c.summary,'') || ' ' || coalesce(c.city,'') || ' ' || coalesce(c.region,'') || ' ' || coalesce(c.country,'')) FROM companies c;
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'note', n.id, coalesce(n.person_id, n.company_id), '', n.body FROM notes n;
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, body)
  SELECT 'touch', id, body FROM touches WHERE trim(coalesce(body, '')) <> '';
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, parent_id, title)
  SELECT 'reminder', id, coalesce(person_id, company_id), title FROM reminders;
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, parent_id, body)
  SELECT 'point', id, person_id, body FROM talking_points;
--> statement-breakpoint
INSERT INTO search_index (kind, ref_id, title, body)
  SELECT 'email', id, coalesce(subject, ''), coalesce(snippet, '') FROM email_messages;
