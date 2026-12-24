ALTER TABLE public_form_submissions ADD COLUMN mcp_comparison_hash TEXT;
--> statement-breakpoint
ALTER TABLE public_form_submissions ADD COLUMN mcp_comparison_expires_at TEXT;
--> statement-breakpoint
CREATE INDEX public_form_submissions_mcp_comparison ON public_form_submissions(tenant_id, form_id, mcp_comparison_hash) WHERE mcp_comparison_hash IS NOT NULL;
