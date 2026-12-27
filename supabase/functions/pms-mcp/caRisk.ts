// How much care one RFI or submittal needs. Six levels (the user, late
// 2026-12-27: red is for the most severe only, "really expensive items that
// are our issues", and the crowded orange was split): critical (red) = a
// large cost, or a life-safety problem, that comes from an error in our own
// documents; high (orange) = a large cost that is not our error, a moderate
// cost that is, or a delay; elevated (yellow) = a life-safety flag that is
// not our error, a moderate cost, or a Rejected stamp; medium (blue, "Moderate") = a code or owner (agency) issue (yellow until
// the user moved it down: 24 of 39 yellow items carried one), several small costs, a small cost from
// our own error, or an item that reads as life-safety, substitution or cost;
// caution (teal, "Minor items") = one small cost, coordination comments, or a
// Revise and Resubmit; low (green) = sign off after a double check.
// "high", "medium", "caution" and "low" keep their stored names so reviews
// saved under four levels still read; a cost flag with no size counts as small.
//
// Two halves. caRiskSignals reads the ITEM before anything is reviewed (what
// kind of thing it is), so the review knows where to spend its depth.
// rateCaRisk reads the FINISHED review (what it found) and gives the level the
// PMS shows next to the item, so a person can see which returns to read hard
// and which are routine.
//
// The level is a floor set by rule, never by the model alone: the review may
// state a HIGHER level with its reason, never a lower one. A review that
// found a life-safety flag cannot call the item low.
// The top levels are narrow on purpose (see rateCaRisk): a level most items
// get tells a person nothing.
//
// Import-free and erasable-syntax TS so the test runs it with plain Node.

export const CA_RISK_LEVELS = ["critical", "high", "elevated", "medium", "caution", "low"] as const;
export const CA_COST_SIZES = ["small", "moderate", "large"] as const;
export type CaRiskLevel = (typeof CA_RISK_LEVELS)[number];
export type CaRiskSignal = { key: string; label: string };

const RANK: Record<string, number> = { low: 0, caution: 1, medium: 2, elevated: 3, high: 4, critical: 5 };
const flat = (s: unknown): string => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// The office's standing RFI paragraphs talk about "additional costs", "change
// order" and "conflicts in work" on EVERY item. They say nothing about this one.
// Only those two paragraphs are removed: on the office's return form the
// contractor's question sits BETWEEN "General Notations:" and "Response:".
export function riskTextOf(parts: unknown[]): string {
  return flat(parts.map((p) => String(p ?? "")).join(" \n "))
    .replace(/this rfi, rfi response, and related correspondence.*?accepted change order \(aco\)\.?/gi, " ")
    .replace(/if the contractor believes an rfi response has materially changed.*?prior to acting upon the rfi response\.?/gi, " ")
    .replace(/\s+/g, " ").trim();
}

// The last part of "<section>-<n>-<rev>" (232116-003-2 -> 2): 0 is the first
// submission. null when the number is not in that form.
export function submittalRound(number: unknown): number | null {
  const m = /-(\d{1,3})-(\d{1,2})$/.exec(String(number ?? "").trim());
  return m ? +m[2] : null;
}

const LIFE_SAFETY_RE = /\b(fire alarm|sprinklers?|standpipes?|fire pumps?|fire (?:and |\/ ?)?smoke dampers?|smoke (?:dampers?|control|exhaust|purge|detect\w*)|fire dampers?|fire ?stop\w*|stair(?:well)? pressuri[sz]\w*|emergency (?:power|generator|lighting|responder)|egress|life[- ]safety|fuel gas|natural gas|gas piping|carbon monoxide|refrigerant (?:detect\w*|monitor\w*|relief)|medical gas)\b/i;
const SUBSTITUTION_RE = /\b(substitut\w+|or[- ]equal|in lieu of|alternate (?:manufacturer|product|equipment|material)|value[- ]engineer\w*|deviat\w+ from|not (?:the )?basis[- ]of[- ]design|equal to (?:the )?specified)\b/i;
const COST_RE = /\b(change orders?|additional costs?|added costs?|cost (?:impact|increase|proposal)|credit|pco|extra work|not in (?:our )?(?:contract|scope)|out of scope|additional services?|schedule (?:impact|delay))\b/i;
const FIELD_RE = /\b(existing conditions?|field conditions?|as[- ]built|does not fit|do not fit|will not fit|no (?:room|space|clearance)|clash\w*|conflicts? with|in conflict|interfer\w+|discrepanc\w+|not shown|cannot be installed|unforeseen)\b/i;

// The item's own words, for caRiskSignals. One list for the packet and for
// save_ca_review, so a signal the packet reported is still there when the
// review is rated.
export function caRiskItemText(item: any): string {
  return [item?.title, item?.description, item?.fullDescription, item?.question, item?.notes, item?.response, item?.comments]
    .map((x) => String(x ?? "")).filter((x) => x.trim()).join(" \n ");
}

// What the item says about itself, before any document is read.
export function caRiskSignals(a: { type: "rfi" | "submittal"; number?: unknown; specSection?: unknown; discipline?: unknown; text?: unknown }): CaRiskSignal[] {
  const out: CaRiskSignal[] = [];
  const text = riskTextOf([a.text]);
  const div = String(a.specSection ?? "").replace(/\D/g, "").slice(0, 2);
  const disc = String(a.discipline ?? "").toLowerCase();
  if (div === "21" || div === "28" || /fire (?:protection|alarm)/.test(disc) || LIFE_SAFETY_RE.test(text)) {
    out.push({ key: "life-safety-system", label: "A life-safety system (fire protection, fire alarm, smoke control, emergency power, gas): a wrong answer here is the costliest kind." });
  }
  if (SUBSTITUTION_RE.test(text)) out.push({ key: "substitution", label: "Reads as a substitution or a deviation from the specified product: compare every scheduled and specified value, not the summary." });
  if (COST_RE.test(text)) out.push({ key: "cost", label: "Mentions cost, a change order, scope or schedule: the answer can commit the owner to money." });
  if (a.type === "rfi" && FIELD_RE.test(text)) out.push({ key: "field-condition", label: "A field condition or a conflict between trades: look at the other disciplines' sheets before answering." });
  const round = a.type === "submittal" ? submittalRound(a.number) : null;
  if (round != null && round >= 2) out.push({ key: "late-round", label: `Resubmission number ${round}: read the earlier returns first and check each prior comment was answered.` });
  return out;
}

export const CA_RISK_NOTE =
  "Where to spend the depth, read off the item before any document: each signal is a reason this item can cost more than most if it is answered wrong. " +
  "With signals, check every ripple effect and say what you could not check. With none, a routine depth is right unless the documents show otherwise " +
  "(an operation and maintenance manual or a closeout document is seldom high risk). Pass risk {level, why} in save_ca_review: the PMS shows it on the item " +
  "so a person knows which returns to read hard. Six levels: critical (red), high (orange), elevated (yellow), medium (blue), caution (teal), low (green). " +
  "The level cannot be lower than what the red flags you save imply. Red is for an expensive problem of OUR OWN making: a large cost flag (costSize: 'large') or a life-safety flag " +
  "that comes from an error or omission in Setty's own documents (designError: true) is critical; a large cost that is not our error, a moderate cost that is, and a flag of any kind that would delay the job " +
  "(scheduleImpact: true) are high; a life-safety flag that is not our error, a moderate cost flag and a Rejected stamp are elevated; an agency flag, two or more small cost flags, or a small cost from our own error, " +
  "are medium; one small cost flag, an rfi-bait or polish flag, an unconfirmed selection, a trade conflict and a Revise and Resubmit stamp are caution; " +
  "nothing to raise it is low (straightforward, sign off after a double check). " +
  "On every cost flag say designError and costSize, on every life-safety flag say designError, and say scheduleImpact wherever a delay is real: a cost flag with no size is counted as small, which understates a real exposure.";


// The level for a finished review. `stated` is the review's own call.
export function rateCaRisk(a: {
  type: "rfi" | "submittal";
  redFlags?: Array<{ severity?: unknown; title?: unknown; designError?: unknown; costSize?: unknown; scheduleImpact?: unknown }> | null;
  suggestedStamp?: unknown;
  markedSelection?: { confirmed?: unknown } | null;
  signals?: CaRiskSignal[] | null;
  stated?: { level?: unknown; why?: unknown } | null;
}): { level: CaRiskLevel; reasons: string[]; statedLevel?: CaRiskLevel } {
  const reasons: string[] = [];
  let level: CaRiskLevel = "low";
  const raise = (to: CaRiskLevel, why: string) => { if (RANK[to] > RANK[level]) level = to; if (!reasons.includes(why)) reasons.push(why); };
  const flags = Array.isArray(a.redFlags) ? a.redFlags : [];
  // Critical (red): the user, 2026-12-27, "red should be really expensive
  // items that are our issues; yellow can be life safety if it's not our
  // error". So red needs designError: a large cost, or a life-safety flag,
  // that comes from Setty's own documents. High: a large cost that is not
  // ours, a moderate one that is, or a delay (any severity). History of the
  // rule: with every agency and cost flag high, 92 of 97 reviews were high;
  // with four levels, 60 of 80 open items were orange (41 of them on cost
  // flags that carried no size, 26 on a Revise and Resubmit stamp), so the
  // level said nothing. Hence the split below and "no size = small".
  const pl = (n: number) => (n === 1 ? "" : "s");
  const count = (sev: string) => flags.filter((f) => String(f?.severity) === sev).length;
  const said = (n: number, sev: string) => `${n} ${sev} red flag${n === 1 ? "" : "s"}`;
  const lsOurs = flags.filter((f) => String(f?.severity) === "life-safety" && f?.designError === true).length;
  const lsOther = count("life-safety") - lsOurs;
  if (lsOurs) raise("critical", `${lsOurs} life-safety flag${pl(lsOurs)} from an error or omission in our documents`);
  const costFlags = flags.filter((f) => String(f?.severity) === "cost");
  const sizeOf = (f: any) => (["moderate", "large"].includes(String(f?.costSize)) ? String(f.costSize) : "small");
  const largeOurs = costFlags.filter((f) => sizeOf(f) === "large" && f?.designError === true).length;
  const large = costFlags.filter((f) => sizeOf(f) === "large" && f?.designError !== true).length;
  const errors = costFlags.filter((f) => f?.designError === true && sizeOf(f) === "moderate").length;
  const moderate = costFlags.filter((f) => sizeOf(f) === "moderate" && f?.designError !== true).length;
  const smallErrors = costFlags.filter((f) => f?.designError === true && sizeOf(f) === "small").length;
  const small = costFlags.filter((f) => sizeOf(f) === "small" && f?.designError !== true).length;
  if (largeOurs) raise("critical", `${largeOurs} large cost flag${pl(largeOurs)} from an error or omission in our documents`);
  if (large) raise("high", `${large} large cost flag${pl(large)}`);
  if (errors) raise("high", `${errors} moderate cost flag${pl(errors)} from an error or omission in our documents`);
  // A delay is its own reason, on a flag of any severity.
  const late = flags.filter((f) => f?.scheduleImpact === true).length;
  if (late) raise("high", `${late} flag${pl(late)} that would delay the job`);
  const stamp = String(a.suggestedStamp ?? "");
  if (lsOther) raise("elevated", said(lsOther, "life-safety"));
  if (moderate) raise("elevated", `${moderate} moderate cost flag${pl(moderate)}`);
  if (a.type === "submittal" && stamp === "Rejected") raise("elevated", "suggested stamp is Rejected");
  if (count("agency")) raise("medium", said(count("agency"), "agency"));
  if (smallErrors) raise("medium", `${smallErrors} small cost flag${pl(smallErrors)} from an error or omission in our documents`);
  if (small >= 2) raise("medium", `${small} small cost flags`);
  // Minor: one small cost, comments, or a submittal going back for the
  // contractor's reasons (Revise and Resubmit alone was orange until the
  // user moved it down: it is the commonest stamp on an open submittal).
  if (small === 1) raise("caution", "1 small cost flag");
  if (a.type === "submittal" && stamp === "Revise and Resubmit") raise("caution", "suggested stamp is Revise and Resubmit");
  for (const sev of ["rfi-bait", "polish"]) if (count(sev)) raise("caution", said(count(sev), sev));
  if (a.type === "submittal" && a.markedSelection && a.markedSelection.confirmed === false) raise("caution", "the marked selection could not be confirmed on the cut sheet");
  for (const s of Array.isArray(a.signals) ? a.signals : []) {
    const short: Record<string, [CaRiskLevel, string]> = {
      "life-safety-system": ["medium", "a life-safety system"], substitution: ["medium", "reads as a substitution or deviation"],
      cost: ["medium", "mentions cost, scope or schedule"],
      "field-condition": ["caution", "a field condition or trade conflict"], "late-round": ["caution", "a late resubmission"],
    };
    if (short[s?.key]) raise(short[s.key][0], short[s.key][1]);
  }
  const statedLevel = (CA_RISK_LEVELS as readonly string[]).includes(String(a.stated?.level)) ? (String(a.stated?.level) as CaRiskLevel) : undefined;
  const why = flat(a.stated?.why).slice(0, 300);
  if (statedLevel && RANK[statedLevel] > RANK[level]) { level = statedLevel; reasons.unshift(why ? `review: ${why}` : "the review rated it higher"); }
  else if (statedLevel && why && statedLevel === level) reasons.unshift(`review: ${why}`);
  else if (statedLevel && RANK[statedLevel] < RANK[level]) reasons.push(`the review rated it ${statedLevel}; kept at ${level} by rule`);
  if (!reasons.length) reasons.push("no red flags and nothing in the item that raises it");
  return { level, reasons: reasons.slice(0, 6), ...(statedLevel ? { statedLevel } : {}) };
}
