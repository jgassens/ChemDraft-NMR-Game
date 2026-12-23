import {
  cardCanBeInAnswerBeforeDeal, confirmedAnswerBeforeDeal, dealHasSpareCard, interchangeableCards, type FragmentCheck
} from "./fragmentCheck";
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

/** Whether a card is nothing but hydrogens (H or D) and its open valences. */
const bareHydrogen = (template: FragmentTemplate) =>
  template.atoms.every(atom => atom.element === OPEN_VALENCE || atom.element === "H" || atom.element === "D");

/** How a confirmed answer is found, and whether a card can be in one: fragmentCheck.ts, by default. */
export interface AnswerChecks {
  confirmedAnswer(targetSmiles: string, templates: readonly FragmentTemplate[]): readonly number[] | null;
  cardCanBeInAnswer(targetSmiles: string, templates: readonly FragmentTemplate[], card: number): FragmentCheck;
}

/** Both cached with the deal's check (checkBeforeDeal); the search made to use a card stops at START_CHECK_MS. */
const DEFAULT_CHECKS: AnswerChecks = { confirmedAnswer: confirmedAnswerBeforeDeal, cardCanBeInAnswer: cardCanBeInAnswerBeforeDeal };

/**
 * The build area's start card (assembly.ts `buildAnchor`), in dealt order; null for an empty deal. The suggested
 * start (suggestedStartFragment), or, when that is null or a bare hydrogen, the first card that is not a bare
 * hydrogen, else card 0. When the deal has a spare card (dealHasSpareCard) the start card must also be able to be
 * part of an answer, so no problem is made unsolvable by it: it is kept when the confirmed answer uses it or a card
 * interchangeable with it (interchangeableCards: one SMILES with other fixed hydrogens is another card), or when a
 * bounded search that must use it finds an answer; else the largest card of the confirmed answer (most atoms; the
 * first of those) is taken. With no confirmed answer (undecided) it is kept.
 */
export function buildAreaStart(
  problem: MarkProblem, templates: readonly FragmentTemplate[], suggested = suggestedStartFragment(problem, templates), checks = DEFAULT_CHECKS
): number | null {
  if (templates.length === 0) return null;
  let start = suggested !== null && Number.isInteger(suggested) && suggested >= 0 && suggested < templates.length ? suggested : null;
  if (start === null || bareHydrogen(templates[start])) {
    const first = templates.findIndex(template => !bareHydrogen(template));
    start = first >= 0 ? first : 0;
  }
  if (bareHydrogen(templates[start]) || !dealHasSpareCard(problem.smiles, templates)) return start;
  const answer = checks.confirmedAnswer(problem.smiles, templates);
  if (!answer || answer.length === 0) return start;
  const chosen = templates[start];
  if (answer.some(card => card === start || (templates[card] !== undefined && interchangeableCards(templates[card], chosen)))) return start;
  if (checks.cardCanBeInAnswer(problem.smiles, templates, start).status === "buildable") return start;
  const size = (card: number) => templates[card].atoms.filter(atom => atom.element !== OPEN_VALENCE).length;
  return answer.reduce((best, card) => (size(card) > size(best) ? card : best), answer[0]);
}
