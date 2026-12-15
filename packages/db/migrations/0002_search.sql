-- Full-text search (Cmd+K, the people list, "who do I know in Austin").
--
-- One FTS5 table for people, companies and notes, kept current by triggers so
-- every writer (the app, imports, a script) stays in step without thinking
-- about it. A person's row includes their emails, phones, city and where they
-- work, so any of those finds them. Prefix indexes make search-as-you-type fast.
CREATE VIRTUAL TABLE `search_index` USING fts5(
	kind UNINDEXED,
	ref_id UNINDEXED,
	parent_id UNINDEXED,
	title,
	body,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `search_people_insert` AFTER INSERT ON `people` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_people_update` AFTER UPDATE ON `people` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_people_delete` AFTER DELETE ON `people` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_contact_methods_insert` AFTER INSERT ON `contact_methods` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_contact_methods_update` AFTER UPDATE ON `contact_methods` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_contact_methods_delete` AFTER DELETE ON `contact_methods` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = old.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = old.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_positions_insert` AFTER INSERT ON `positions` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_positions_update` AFTER UPDATE ON `positions` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = new.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = new.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_positions_delete` AFTER DELETE ON `positions` BEGIN
  DELETE FROM search_index WHERE kind = 'person' AND ref_id = old.person_id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p WHERE p.id = old.person_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_companies_insert` AFTER INSERT ON `companies` BEGIN
  DELETE FROM search_index WHERE kind = 'company' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'company', c.id, NULL, c.name, trim(coalesce(c.domain,'') || ' ' || coalesce(c.summary,'') || ' ' || coalesce(c.city,'') || ' ' || coalesce(c.region,'') || ' ' || coalesce(c.country,'')) FROM companies c WHERE c.id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_companies_update` AFTER UPDATE ON `companies` BEGIN
  DELETE FROM search_index WHERE kind = 'company' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'company', c.id, NULL, c.name, trim(coalesce(c.domain,'') || ' ' || coalesce(c.summary,'') || ' ' || coalesce(c.city,'') || ' ' || coalesce(c.region,'') || ' ' || coalesce(c.country,'')) FROM companies c WHERE c.id = new.id;
  UPDATE people SET id = id WHERE id IN (SELECT person_id FROM positions WHERE company_id = new.id) AND old.name IS NOT new.name;
END;
--> statement-breakpoint
CREATE TRIGGER `search_companies_delete` AFTER DELETE ON `companies` BEGIN
  DELETE FROM search_index WHERE kind = 'company' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_notes_insert` AFTER INSERT ON `notes` BEGIN
  DELETE FROM search_index WHERE kind = 'note' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'note', n.id, coalesce(n.person_id, n.company_id), '', n.body FROM notes n WHERE n.id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_notes_update` AFTER UPDATE ON `notes` BEGIN
  DELETE FROM search_index WHERE kind = 'note' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'note', n.id, coalesce(n.person_id, n.company_id), '', n.body FROM notes n WHERE n.id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_notes_delete` AFTER DELETE ON `notes` BEGIN
  DELETE FROM search_index WHERE kind = 'note' AND ref_id = old.id;
END;
