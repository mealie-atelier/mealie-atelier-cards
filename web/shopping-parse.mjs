/** Rules for turning a typed shopping line into a structured item with Mealie's ingredient parser. */
export const PARSER = "nlp";
/** Same bound as Home Assistant core (MINIMUM_PARSER_CONFIDENCE). */
export const PARSE_THRESHOLD = 0.98;
export const PARSE_TIMEOUT_MS = 4000;
export const QTY_MAX = 100000;
export const NOTE_MAX = 250;
const ID = /^[A-Za-z0-9_-]{1,150}$/;
const isNumber = (x) => typeof x === "number" && Number.isFinite(x);
const isId = (x) => typeof x === "string" && ID.test(x);
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/**
 * Reads a parser answer. Returns {foodId, unitId, quantity, note, labelId} (null for an absent
 * unit or label) or null when the typed text must stay as it is.
 */
export function acceptParsed(response) {
  if (!isObject(response)) return null;
  const average = isObject(response.confidence) ? response.confidence.average : null;
  if (!isNumber(average) || average < PARSE_THRESHOLD) return null;
  const ingredient = response.ingredient;
  if (!isObject(ingredient)) return null;
  const food = ingredient.food;
  if (!isObject(food) || !isId(food.id)) return null;
  const unit = ingredient.unit ?? null;
  if (unit !== null && (!isObject(unit) || !isId(unit.id))) return null;
  const quantity = ingredient.quantity ?? 0;
  if (!isNumber(quantity) || quantity < 0 || quantity > QTY_MAX) return null;
  const note = typeof ingredient.note === "string" ? ingredient.note.trim() : "";
  if (note.length > NOTE_MAX) return null;
  return {
    foodId: food.id,
    unitId: unit ? unit.id : null,
    quantity,
    note,
    labelId: isId(food.labelId) ? food.labelId : null,
  };
}
