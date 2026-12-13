// What the one "next step" card on the home screen should say. Pure so the
// ordering is easy to test: a person always sees the single most useful
// thing to do next, and nothing once they are set up.

export type NextStepId = "camera" | "rule" | "ai";

export interface NextStepInput {
  isAdmin: boolean;
  camerasLoaded: boolean;
  cameraCount: number;
  /** null while unknown: never nag before the answer is in. */
  hasRule: boolean | null;
  hasAiProvider: boolean | null;
}

export function pickNextStep(i: NextStepInput): NextStepId | null {
  // Only administrators can set the installation up.
  if (!i.isAdmin || !i.camerasLoaded) return null;
  if (i.cameraCount === 0) return "camera";
  if (i.hasRule === false) return "rule";
  if (i.hasAiProvider === false) return "ai";
  return null;
}
