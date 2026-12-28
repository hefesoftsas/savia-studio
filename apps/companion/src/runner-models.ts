// A local choice is separate from the server's legacy request.model field.
// Keep these choices aligned with the native OpenCode Go allowlists.
export const agentModels = [
  "muse-ember-1.1",
  "gpt-6-luna",
  "gpt-5.6-luna",
] as const;
export const transcriptionModels = [
  "muse-ember-1.1",
  "gemini-4-argon",
] as const;

export type RunnerModels = Readonly<{
  agent: (typeof agentModels)[number];
  transcription: (typeof transcriptionModels)[number];
}>;
export type RunnerModel = RunnerModels[keyof RunnerModels];

export const modelNames: Record<RunnerModel, string> = {
  "muse-ember-1.1": "Muse Ember 1.1",
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-5.6-luna": "GPT-5.6 Luna",
  "gemini-4-argon": "Gemini 4 Argon",
};
export const defaultModels: RunnerModels = {
  agent: "muse-ember-1.1",
  transcription: "muse-ember-1.1",
};

export function readRunnerModels(value: unknown): RunnerModels {
  // A missing preference is an older keychain entry. Never silently replace
  // an explicit but unsupported model, especially on automatic startup.
  if (value === undefined) return defaultModels;
  if (
    !value ||
    typeof value !== "object" ||
    !("agent" in value) ||
    !("transcription" in value)
  )
    throw new Error("Invalid Runner model preference");
  const agent = agentModels.find((id) => id === value.agent);
  const transcription = transcriptionModels.find(
    (id) => id === value.transcription,
  );
  if (!agent || !transcription)
    throw new Error("Invalid Runner model preference");
  return { agent, transcription };
}
