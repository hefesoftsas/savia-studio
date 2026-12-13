CREATE TABLE `user_dashboard_layouts` (
  `principal_id` TEXT NOT NULL,
  `tenant_id` INTEGER NOT NULL,
  `layout` TEXT NOT NULL,
  `revision` INTEGER NOT NULL DEFAULT 1,
  `updated_at` TEXT NOT NULL,
  PRIMARY KEY (`principal_id`, `tenant_id`),
  FOREIGN KEY (`principal_id`) REFERENCES `identity_principal`(`id`)
    ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`)
    ON UPDATE no action ON DELETE restrict
);
