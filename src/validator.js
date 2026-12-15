const { extractNumbers, normaliseText } = require("./format");
const GENERIC_TABOOS = ["guaranteed", "guarantee", "100% safe", "miracle", "best in city", "amazing deal", "act now", "lowest price"];
const PREAMBLES = ["hope you are doing well", "hope you're doing well", "i am reaching out", "i'm reaching out", "my name is vera", "this is vera from", "i am vera"];
const HINGLISH_MARKERS = ["hai", "hain", "aap", "aapke", "aapka", "aapki", "kar", "karein", "karu", "karoon", "doon", "ke", "ki", "ka", "ko", "mein", "ji", "haan", "nahi", "bhi", "abhi", "chahiye", "kya", "sakte", "bas", "toh", "liye", "dijiye", "lijiye", "wala", "wali", "raha", "rahi", "hoga", "hogi", "accha", "theek", "bataiye", "ready"];
const QUALIFYING = ["would you", "do you", "can you tell", "what if", "how about", "could you share", "which one"];
const ALWAYS_OK_NUMBERS = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "24"]);

function validate(body, { allowedText = "", taboos = [], language = "english", previous = [], mode = "compose", allowSlots = false, name = "", requireCta = false, maxLength = 700, slots = [] } = {}) {
  const problems = [];
  const text = String(body || "").trim();
  const lower = text.toLowerCase();
  if (!text) return ["Body is empty."];
  if (text.length > maxLength) problems.push(`Too long (${text.length} chars); keep it under ${Math.min(maxLength, 400)}.`);
  if (/(^|\s)[—–-]{1,2}\s*[A-Z][\w'.& ]{1,40}(\s*\/\s*[A-Z][\w ]+)?\s*$/m.test(text))
    problems.push("Remove the signature / sign-off line (e.g. '— Business / Name').");
  for (const slot of slots) if (!text.includes(slot)) problems.push(`Write the slot exactly as given: "${slot}".`);
  if (/https?:\/\/|www\./i.test(text)) problems.push("Remove the URL; links are not allowed.");
  for (const word of [...GENERIC_TABOOS, ...taboos]) {
    const w = String(word).toLowerCase().replace(/\s*\(.*\)\s*/, "").trim();
    if (w && lower.includes(w)) problems.push(`Remove the taboo phrase "${w}".`);
  }
  for (const p of PREAMBLES) if (lower.includes(p)) problems.push(`Remove the preamble/self-introduction ("${p}").`);
  const firstName = String(name).replace(/^Dr\.?\s*/i, "").split(" ")[0];
  if (firstName && !lower.includes(firstName.toLowerCase())) problems.push(`Address the reader by name ("${name}").`);
  const allowed = new Set([...extractNumbers(allowedText), ...ALWAYS_OK_NUMBERS]);
  const unknown = [...new Set(extractNumbers(text).filter((n) => !allowed.has(n)))];
  if (unknown.length) problems.push(`These numbers are not in the fact sheet, remove or correct them: ${unknown.join(", ")}.`);
  const replyInstructions = (lower.match(/\breply\b/g) || []).length;
  const questions = (text.match(/\?/g) || []).length;
  if (!allowSlots && replyInstructions > 1) problems.push("Use exactly one call to action (only one 'Reply ...').");
  if (questions > 2) problems.push("Too many questions; end with exactly one question/CTA.");
  if (requireCta) {
    const lastLine = text.split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
    const isCta = /\?\s*\S{0,3}$/.test(lastLine) || /\b(reply|confirm|bol dijiye|bataiye|batayein|kijiye)\b/i.test(lastLine);
    if (!isCta) problems.push("End with exactly one clear call to action as the last sentence (a question or 'Reply YES ...'); no signature after it.");
    if (/^[•\-*\d]/.test(lastLine)) problems.push("Put the call to action on its own last line, not inside a bullet.");
    const lastSentence = (lastLine.match(/[^.!?]*[.!?]*\s*$/) || [lastLine])[0];
    if (/\?/.test(lastSentence) && /\b(reply|bol dijiye)\b/i.test(lastSentence))
      problems.push("The CTA mixes a question and 'Reply YES'; use only one of them.");
  }
  const words = new Set(normaliseText(text).split(" "));
  const hits = HINGLISH_MARKERS.filter((m) => words.has(m)).length;
  if ((language === "hinglish" || language === "hindi") && hits < 2)
    problems.push("Language: the reader prefers Hindi / Hindi-English mix; write the whole message that way (Roman script).");
  if (mode === "action" && QUALIFYING.some((q) => lower.includes(q)))
    problems.push("The merchant already said yes: do not ask qualifying questions, move to action.");
  const norm = normaliseText(text);
  if (previous.some((p) => normaliseText(p) === norm)) problems.push("This message repeats an earlier one verbatim; write a new one.");
  return problems;
}

module.exports = { validate, QUALIFYING };
