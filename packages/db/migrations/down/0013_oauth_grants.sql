-- loses: One-click connections to Claude (Claude Code, web and phone). Connect again after coming back. Your people and notes stay.
UPDATE `api_keys` SET `revoked_at` = cast(unixepoch('subsec') * 1000 as integer) WHERE `revoked_at` IS NULL AND `id` IN (SELECT `key_id` FROM `oauth_grants`);
DROP TABLE `oauth_grants`;
