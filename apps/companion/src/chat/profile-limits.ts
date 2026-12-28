// Portable instructions share one budget across the editor, import and restore.
export const maxProfileBytes = 128 * 1024;
export const maxProfileDescription = 1024;
export const maxProfileInstructions = 96_000;
export const maxCustomSkills = 96;
export const maxCustomAgents = 24;
export const maxActiveSkills = 32;

// Pi and the native transport bound an individual tool result to 32 KiB.
export const fitsSkillTool = (instructions: string) =>
  new TextEncoder().encode(instructions).length <= 32_768;
