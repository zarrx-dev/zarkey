import type { NameProblem } from "./move-plan";

/** The line under the name field; an empty name only disables the button. */
export function folderNameError(problem: NameProblem | "recipients"): string {
  if (problem === "recipients") return "This folder has its own keys";
  if (problem === "exists") return "Already exists";
  if (problem === "slash") return "Cannot contain a slash";
  if (problem === "invalid") return "Cannot start with a dot";
  return "";
}
