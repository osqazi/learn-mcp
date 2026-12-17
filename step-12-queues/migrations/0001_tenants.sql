CREATE TABLE `tenants` (
  `org_id` text PRIMARY KEY NOT NULL,
  `tier` text NOT NULL DEFAULT 'shared',
  `db_binding` text NOT NULL DEFAULT 'HYPERDRIVE',
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tenants_tier_idx` ON `tenants` (`tier`);