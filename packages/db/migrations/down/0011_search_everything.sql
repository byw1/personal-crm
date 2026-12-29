-- loses: nothing
DROP TRIGGER `search_touches_insert`;
DROP TRIGGER `search_touches_update`;
DROP TRIGGER `search_touches_delete`;
DROP TRIGGER `search_reminders_insert`;
DROP TRIGGER `search_reminders_update`;
DROP TRIGGER `search_reminders_delete`;
DROP TRIGGER `search_talking_points_insert`;
DROP TRIGGER `search_talking_points_update`;
DROP TRIGGER `search_talking_points_delete`;
DROP TRIGGER `search_email_insert`;
DROP TRIGGER `search_email_update`;
DROP TRIGGER `search_email_delete`;
DROP TABLE `search_words`;
DROP TABLE `search_index`;
DROP TABLE `search_fts`;
CREATE VIRTUAL TABLE `search_index` USING fts5(
	kind UNINDEXED,
	ref_id UNINDEXED,
	parent_id UNINDEXED,
	title,
	body,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'person', p.id, NULL, trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'') || ' ' || coalesce(p.nickname,'')), trim(coalesce(p.summary,'') || ' ' || coalesce(p.city,'') || ' ' || coalesce(p.region,'') || ' ' || coalesce(p.country,'') || ' ' || coalesce(p.how_we_met,'') || ' ' || coalesce((select group_concat(cm.value, ' ') from contact_methods cm where cm.person_id = p.id),'') || ' ' || coalesce((select group_concat(c.name || ' ' || coalesce(po.title,''), ' ') from positions po join companies c on c.id = po.company_id where po.person_id = p.id),'')) FROM people p;
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'company', c.id, NULL, c.name, trim(coalesce(c.domain,'') || ' ' || coalesce(c.summary,'') || ' ' || coalesce(c.city,'') || ' ' || coalesce(c.region,'') || ' ' || coalesce(c.country,'')) FROM companies c;
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'note', n.id, coalesce(n.person_id, n.company_id), '', n.body FROM notes n;
