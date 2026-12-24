CREATE TABLE `sso_provider` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`oidc_config` text,
	`saml_config` text,
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL UNIQUE,
	`organization_id` text,
	`domain` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sso_provider_userId_idx` ON `sso_provider` (`user_id`);
--> statement-breakpoint
CREATE INDEX `sso_provider_organizationId_idx` ON `sso_provider` (`organization_id`);
--> statement-breakpoint
CREATE INDEX `sso_provider_providerId_idx` ON `sso_provider` (`provider_id`);
