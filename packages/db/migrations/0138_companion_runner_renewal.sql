ALTER TABLE companion_runner_credentials ADD COLUMN renewal_token_hash TEXT;
--> statement-breakpoint
ALTER TABLE companion_runner_credentials ADD COLUMN renewal_requested_at TEXT;
--> statement-breakpoint
ALTER TABLE companion_runner_credentials ADD COLUMN renewal_approved_at TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX companion_runner_renewal_token ON companion_runner_credentials(renewal_token_hash) WHERE renewal_token_hash IS NOT NULL;
