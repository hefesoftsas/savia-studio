ALTER TABLE public_forms ADD COLUMN agent_enabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public_forms ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public_form_submissions ADD COLUMN agent_code_hash TEXT;
--> statement-breakpoint
ALTER TABLE public_form_submissions ADD COLUMN agent_expires_at TEXT;
--> statement-breakpoint
ALTER TABLE public_form_submissions ADD COLUMN agent_payload TEXT;
--> statement-breakpoint
ALTER TABLE public_form_submissions ADD COLUMN agent_cancelled_at TEXT;
--> statement-breakpoint
CREATE INDEX public_quoters_directory ON public_forms(title, id) WHERE discoverable=1 AND agent_enabled=1 AND revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX public_form_submissions_agent_code ON public_form_submissions(form_id, agent_code_hash) WHERE agent_code_hash IS NOT NULL;
--> statement-breakpoint
CREATE INDEX public_form_submissions_agent_expiry ON public_form_submissions(agent_expires_at) WHERE agent_payload IS NOT NULL;
