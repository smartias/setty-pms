// caRiskProvisional.js: a PROVISIONAL colour for an open RFI or submittal that
// has no Claude review yet (the user, 2026-12-30: give them a provisional
// colour). Loaded by SettyPMS.html and RFISubmittalSync_Preview.html as a plain
// <script src>: bump CA_RISK_PROVISIONAL_VERSION and the ?v= in both together.
//
// It reads the item's OWN words, the way the connector's caRiskSignals does
// before a review (supabase/functions/pms-mcp/caRisk.ts; the test fails if the
// patterns here differ from that file). No document is read, so it can only
// say two things, the same ceiling the connector keeps for signals alone:
//   caution (teal, "Minor items")  something in the text says look harder
//   none    (grey, "Not reviewed") nothing in the text stands out. Not green:
//           the user, 2026-12-30, after all six unreviewed items came out
//           "Routine?", one of them about a stairwell's fire rating.
// It is never stored, never counted with the reviewed levels, and it is drawn
// dashed and marked "?" so nobody takes it for a review. It must not hide or
// reorder an item, and it is no reason to skip the review.
(function (root) {
  var CA_RISK_PROVISIONAL_VERSION = "2026-12-30b";

  var LIFE_SAFETY_RE = /\b(fire alarm|sprinklers?|standpipes?|fire pumps?|fire (?:and |\/ ?)?smoke dampers?|smoke (?:dampers?|control|exhaust|purge|detect\w*)|fire dampers?|fire ?stop\w*|stair(?:well)? pressuri[sz]\w*|emergency (?:power|generator|lighting|responder)|egress|life[- ]safety|fuel gas|natural gas|gas piping|carbon monoxide|refrigerant (?:detect\w*|monitor\w*|relief)|medical gas)\b/i
  var SUBSTITUTION_RE = /\b(substitut\w+|or[- ]equal|in lieu of|alternate (?:manufacturer|product|equipment|material)|value[- ]engineer\w*|deviat\w+ from|not (?:the )?basis[- ]of[- ]design|equal to (?:the )?specified)\b/i;
  var COST_RE = /\b(change orders?|additional costs?|added costs?|cost (?:impact|increase|proposal)|credit|pco|extra work|not in (?:our )?(?:contract|scope)|out of scope|additional services?|schedule (?:impact|delay))\b/i;
  var FIELD_RE = /\b(existing conditions?|field conditions?|as[- ]built|does not fit|do not fit|will not fit|no (?:room|space|clearance)|clash\w*|conflicts? with|in conflict|interfer\w+|discrepanc\w+|not shown|cannot be installed|unforeseen)\b/i;

  function flat(s) { return String(s == null ? "" : s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); }
  // The office's standing RFI paragraphs mention cost and conflicts on every item.
  function textOf(item) {
    var parts = [item && item.title, item && item.description, item && item.fullDescription, item && item.question, item && item.notes, item && item.response, item && item.comments];
    return flat(parts.map(function (x) { return String(x == null ? "" : x); }).filter(function (x) { return x.trim(); }).join(" \n "))
      .replace(/this rfi, rfi response, and related correspondence.*?accepted change order \(aco\)\.?/gi, " ")
      .replace(/if the contractor believes an rfi response has materially changed.*?prior to acting upon the rfi response\.?/gi, " ")
      .replace(/\s+/g, " ").trim();
  }
  function round(number) { var m = /-(\d{1,3})-(\d{1,2})$/.exec(String(number == null ? "" : number).trim()); return m ? +m[2] : null; }

  // Short reasons for the chip's tooltip, in the connector's order.
  function signals(item, isRFI) {
    var out = [], text = textOf(item);
    var div = String((item && item.specSection) || "").replace(/\D/g, "").slice(0, 2);
    var disc = String((item && item.discipline) || "").toLowerCase();
    if (div === "21" || div === "28" || /fire (?:protection|alarm)/.test(disc) || LIFE_SAFETY_RE.test(text)) out.push({ key: "life-safety-system", label: "a life-safety system" });
    if (SUBSTITUTION_RE.test(text)) out.push({ key: "substitution", label: "reads as a substitution or deviation" });
    if (COST_RE.test(text)) out.push({ key: "cost", label: "mentions cost, scope or schedule" });
    if (isRFI && FIELD_RE.test(text)) out.push({ key: "field-condition", label: "a field condition or a conflict between trades" });
    var r = isRFI ? null : round(item && item.number);
    if (r != null && r >= 2) out.push({ key: "late-round", label: "resubmission number " + r });
    return out;
  }

  // The pages call this only for an OPEN item with no saved level: a review's
  // colour always wins.
  function of(item, isRFI) {
    if (!item) return null;
    var s = signals(item, isRFI);
    return {
      level: s.length ? "caution" : "none",
      keys: s.map(function (x) { return x.key; }),
      why: s.length
        ? "Provisional, from the item's own words (" + s.map(function (x) { return x.label; }).join("; ") + "). No Claude review yet: this is not a review."
        : "Not reviewed yet. Nothing in the item's own words stands out, but no document was read: send it to Claude for a level.",
    };
  }

  root.CaRiskProvisional = {
    VERSION: CA_RISK_PROVISIONAL_VERSION, of: of, signals: signals, textOf: textOf,
    patterns: { LIFE_SAFETY_RE: LIFE_SAFETY_RE, SUBSTITUTION_RE: SUBSTITUTION_RE, COST_RE: COST_RE, FIELD_RE: FIELD_RE },
  };
})(typeof window !== "undefined" ? window : globalThis);
