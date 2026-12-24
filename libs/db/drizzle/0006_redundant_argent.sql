ALTER TABLE `user` ADD `telegram_chat_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `user_telegram_chat_uidx` ON `user` (`telegram_chat_id`);