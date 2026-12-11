export const QUESTION_CATEGORIES = [
  'definition',
  'how_to',
  'pricing',
  'comparison',
  'integration',
  'escalation',
  'general',
];

export const QUESTION_CHANNELS = ['live_call', 'website_chat', 'api'];

// Checked in order: the first match wins, so more specific intents come first.
const CATEGORY_PATTERNS = [
  ['pricing', /\b(price|pricing|cost|costs|plan|plans|quote|billing|discount|subscription|fee)\b/i],
  ['comparison', /\b(vs\.?|versus|compare|comparison|difference between|better than|alternative)\b/i],
  ['integration', /\b(integrat\w*|api|webhook|sdk|connect (to|with)|compatib\w*|plugin)\b/i],
  ['how_to', /\b(how (do|can|to|does)|steps? to|walk me through|set ?up|configure|install)\b/i],
  ['definition', /\b(define|definition|meaning|mean|what is|what's|what are|what does|what do|explain|describe|tell me about)\b/i],
];

/**
 * Put a visitor's question into a coarse category for reporting.
 */
export function classifyQuestion(question) {
  for (const [category, pattern] of CATEGORY_PATTERNS) {
    if (pattern.test(question)) return category;
  }
  return 'general';
}

// Small talk that carries no question ("ok thanks", "hi", "yes please").
const SMALL_TALK_WORDS = new Set([
  'hi', 'hello', 'hey', 'yes', 'yeah', 'yep', 'yup', 'no', 'nope', 'ok', 'okay', 'sure', 'thanks',
  'thank', 'you', 'great', 'cool', 'bye', 'goodbye', 'alright', 'right', 'got', 'it', 'sounds',
  'good', 'perfect', 'nice', 'awesome', 'fine', 'so', 'much', 'very', 'please', 'mm', 'hmm', 'uh', 'um',
]);

export function isSmallTalk(text) {
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  return !text.includes('?') && words.every((word) => SMALL_TALK_WORDS.has(word));
}

// Below this best-match similarity the knowledge base most likely did not cover
// the question. Calibrated on crawled-site data: questions the site answers
// scored ~0.75+, on-topic questions it could not answer ~0.58-0.64.
export const LOW_CONFIDENCE_THRESHOLD = 0.7;

// Replies where the agent admits it does not know (curly quotes normalised first).
const DECLINED_ANSWER =
  /\b(i'?m sorry|i am sorry|i'?m not (sure|certain)|i am not (sure|certain)|i (do not|don't) (have|know)|not (enough|sufficient) information|(does|do) not (include|contain|mention|cover)|unable to (answer|find|confirm|provide)|can(not|'t) (answer|find|confirm|provide)|no (information|details) (about|on))\b/i;

export function isDeclinedAnswer(text) {
  return Boolean(text) && DECLINED_ANSWER.test(text.replace(/[‘’]/g, "'"));
}

/**
 * Judge whether the agent answered. A question needs review when the agent said
 * it did not know, or when it searched the knowledge base and found nothing
 * relevant. `searched: false` means the agent answered from its own context
 * (no search), so only its reply can be judged.
 */
export function evaluateAnswerQuality(matches = [], answerText, { searched = true } = {}) {
  const matchCount = matches.length;
  const topSimilarity = matchCount
    ? Math.max(...matches.map((match) => Number(match.similarity) || 0))
    : null;
  const weakKnowledge = searched && (topSimilarity === null || topSimilarity < LOW_CONFIDENCE_THRESHOLD);
  const needsReview = weakKnowledge || isDeclinedAnswer(answerText);
  const replied = Boolean(answerText?.trim());
  return { matchCount, topSimilarity, wasAnswered: replied && !needsReview, needsReview };
}
