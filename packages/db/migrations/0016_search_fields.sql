-- Search what's filled in for custom fields: one `search_index` row per value,
-- with the field's name as its title, so "diet vegan" and "sarah diet" both work.
CREATE TRIGGER `search_custom_values_insert` AFTER INSERT ON `custom_values` BEGIN
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'field', new.id, new.person_id, f.name, new.value FROM custom_fields f WHERE f.id = new.field_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_custom_values_update` AFTER UPDATE OF `value`, `person_id`, `field_id` ON `custom_values` BEGIN
  DELETE FROM search_index WHERE kind = 'field' AND ref_id = new.id;
  INSERT INTO search_index (kind, ref_id, parent_id, title, body)
    SELECT 'field', new.id, new.person_id, f.name, new.value FROM custom_fields f WHERE f.id = new.field_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_custom_values_delete` AFTER DELETE ON `custom_values` BEGIN
  DELETE FROM search_index WHERE kind = 'field' AND ref_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_custom_fields_update` AFTER UPDATE OF `name` ON `custom_fields` WHEN new.name IS NOT old.name BEGIN
  UPDATE search_index SET title = new.name
    WHERE kind = 'field' AND ref_id IN (SELECT id FROM custom_values WHERE field_id = new.id);
END;
--> statement-breakpoint
-- Fill it from what's already here.
INSERT INTO search_index (kind, ref_id, parent_id, title, body)
  SELECT 'field', v.id, v.person_id, f.name, v.value FROM custom_values v JOIN custom_fields f ON f.id = v.field_id;
