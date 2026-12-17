import { fragmentsSupportTarget, OPEN_VALENCE, type FragmentTemplate } from "./fragments";
import type { MarkProblem } from "./levels";

/**
 * The fragment to suggest as a place to start, in dealt order, or null when there should be no suggestion.
 * A hand-written list uses its explicit choice; a loaded list uses its first kept entry. Generated lists use
 * the largest fragment, then the one with the most open valences, without changing their dealt order.
 */
export function suggestedStartFragment(problem: MarkProblem, templates: readonly FragmentTemplate[]): number | null {
  if (templates.length <= 1 || problem.fragmentsError || problem.targetRefusal || !fragmentsSupportTarget(problem.smiles) ||
    templates.every(template => template.atoms.every(atom => atom.element === OPEN_VALENCE || atom.element === "H"))) return null;
  if (problem.suggestedStart !== undefined) {
    return Number.isInteger(problem.suggestedStart) && problem.suggestedStart >= 0 && problem.suggestedStart < templates.length
      ? problem.suggestedStart
      : null;
  }
  if (problem.fragments && problem.fragments.length > 0) return 0;

  let best = 0;
  const score = (index: number) => {
    const atoms = templates[index].atoms;
    return {
      heavy: atoms.filter(atom => atom.element !== OPEN_VALENCE && atom.element !== "H").length,
      open: atoms.filter(atom => atom.element === OPEN_VALENCE).length
    };
  };
  let bestScore = score(best);
  for (let index = 1; index < templates.length; index++) {
    const candidate = score(index);
    if (candidate.heavy > bestScore.heavy || (candidate.heavy === bestScore.heavy && candidate.open > bestScore.open)) {
      best = index;
      bestScore = candidate;
    }
  }
  return best;
}
