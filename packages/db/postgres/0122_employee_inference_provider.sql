ALTER TABLE assistant_virtual_employees ADD COLUMN inference_provider TEXT
  CHECK (inference_provider IN ('openrouter', 'companion-runner'));
