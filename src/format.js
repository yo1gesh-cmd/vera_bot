function pct(x, { signed = false } = {}) {
  if (typeof x !== "number" || Number.isNaN(x)) return "";
  const v = Math.round(x * 1000) / 10;
  const s = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return (signed && v > 0 ? "+" : "") + s + "%";
}

function rupees(n) {
  const num2 = Number(n);
  if (!Number.isFinite(num2)) return String(n);
  return "₹" + num2.toLocaleString("en-IN");
}

function num(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-IN") : String(n);
}

function humanize(s) {
  return String(s).replace(/:(\w+)/, " ($1)").replace(/_/g, " ").replace(/\b(\d+)day\b/g, "$1-day").trim();
}

function prettyDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function monthsBetween(fromIso, toDate) {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return null;
  const days = (toDate - from) / 86400000;
  return Math.max(0, Math.round(days / 30.4));
}

function daysBetween(fromDate, toIso) {
  const to = new Date(toIso);
  if (Number.isNaN(to.getTime())) return null;
  return Math.round((to - fromDate) / 86400000);
}

function extractNumbers(text) {
  const out = [];
  const re = /\d[\d,]*(?:\.\d+)?/g;
  let m;
  while (m = re.exec(String(text))) {
    out.push(normaliseNumber(m[0]));
  }
  return out;
}

function normaliseNumber(s) {
  const n = Number(String(s).replace(/,/g, ""));
  return Number.isFinite(n) ? String(n) : String(s);
}

function normaliseText(s) {
  return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

module.exports = {
  pct,
  rupees,
  num,
  humanize,
  prettyDate,
  monthsBetween,
  daysBetween,
  extractNumbers,
  normaliseNumber,
  normaliseText
};
