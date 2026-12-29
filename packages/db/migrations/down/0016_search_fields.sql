-- loses: nothing
DROP TRIGGER `search_custom_values_insert`;
DROP TRIGGER `search_custom_values_update`;
DROP TRIGGER `search_custom_values_delete`;
DROP TRIGGER `search_custom_fields_update`;
DELETE FROM search_index WHERE kind = 'field';
