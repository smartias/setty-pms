// How much care one RFI or submittal needs. Four levels, the user's colours
// (2026-12-27): high (red) = a larger cost or a schedule problem, or life
// safety; medium (orange) = some cost or a potential issue, or a submittal
// going back (Rejected, Revise and Resubmit) for the contractor's reasons;
// caution (yellow) = minor coordination items or comments; low (green) =
// straightforward, sign off after a double check. "medium" keeps its stored
// name so reviews saved before the fourth level still read correctly.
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
// High by rule is narrow on purpose (see rateCaRisk): a level most items get
// tells a person nothing.
//
// Import-free and erasable-syntax TS so the test runs it with plain Node.

export const CA_RISK_LEVELS = ["high", "medium", "caution", "low"] as const;
export const CA_COST_SIZES = ["small", "moderate", "large"] as const;
export type CaRiskLevel = (typeof CA_RISK_LEVELS)[number];
export type CaRiskSignal = { key: string; label: string };

const RANK: Record<string, number> = { low: 0, caution: 1, medium: 2, high: 3 };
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
  "so a person knows which returns to read hard. Four levels: high (red), medium (orange), caution (yellow), low (green). The level cannot be lower than what the red flags you save imply: a life-safety flag is high; a cost flag is high when it comes from an error or omission in Setty's own documents " +
  "(designError: true) AND is moderate or large, or when it is large whatever the cause (costSize: 'large'); a small cost from our own error is medium, " +
  "shown orange; a flag of any kind that would " +
  "delay the job (scheduleImpact: true) is high; any other cost flag, an agency flag, and a Rejected or Revise and Resubmit stamp are medium (orange: some cost or a potential issue, " +
  "not from our error); an rfi-bait or polish flag, an unconfirmed selection or a trade conflict is caution (yellow: minor coordination items or comments); " +
  "nothing to raise it is low (green: straightforward, sign off after a double check). " +
  "On every cost flag say designError and costSize, and say scheduleImpact wherever a delay is real: a flag that says none of them is treated as medium, which understates a real exposure.";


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
  // High by rule: a life-safety flag, or a cost flag that
  // says WHY it is costly: the cost comes from an error or omission in Setty's
  // own documents (designError) and is moderate or large, it is large
  // whatever the cause (costSize), or the flag would
  // delay the job (scheduleImpact, any severity). The user's rule,
  // 2026-12-27: a cost change due to an error is high, and the more expensive
  // the higher. A cost flag that says neither is medium, and so is an agency
  // flag. Measured on the 97 reviews saved by that date: with every agency and
  // cost flag counting as high, 92 came out high (88 carried a cost flag), so
  // the level said nothing.
  const count = (sev: string) => flags.filter((f) => String(f?.severity) === sev).length;
  const said = (n: number, sev: string) => `${n} ${sev} red flag${n === 1 ? "" : "s"}`;
  if (count("life-safety")) raise("high", said(count("life-safety"), "life-safety"));
  const costFlags = flags.filter((f) => String(f?.severity) === "cost");
  // An error in our documents is high only when it is not small (the user,
  // 2026-12-27, after a diffuser return came out high on two small ones: "none
  // looks super serious", it should be a midrange caution). On the 24 reviews
  // saved under the first rule 12 were high, 5 of them for this reason. A
  // small or unsized one is medium and says so.
  const isBig = (f: any) => ["moderate", "large"].includes(String(f?.costSize));
  const errors = costFlags.filter((f) => f?.designError === true && isBig(f)).length;
  const smallErrors = costFlags.filter((f) => f?.designError === true && !isBig(f)).length;
  const large = costFlags.filter((f) => String(f?.costSize) === "large").length;
  if (errors) raise("high", `${errors} moderate or large cost flag${errors === 1 ? "" : "s"} from an error or omission in our documents`);
  if (smallErrors) raise("medium", `${smallErrors} small cost flag${smallErrors === 1 ? "" : "s"} from an error or omission in our documents`);
  if (large) raise("high", `${large} large cost flag${large === 1 ? "" : "s"}`);
  // A delay is its own reason, on a flag of any severity (the user, 2026-12-27).
  const late = flags.filter((f) => f?.scheduleImpact === true).length;
  if (late) raise("high", `${late} flag${late === 1 ? "" : "s"} that would delay the job`);
  const stamp = String(a.suggestedStamp ?? "");
  // Orange: some cost or a potential issue, or a submittal going back. A
  // Rejected stamp was high until the user's colours (2026-12-27): "rejected
  // resubmit but not due to any error on our part" is orange; when it IS our
  // error, or large, or late, the flags above already made it high.
  if (a.type === "submittal" && stamp === "Rejected") raise("medium", "suggested stamp is Rejected");
  if (a.type === "submittal" && stamp === "Revise and Resubmit") raise("medium", "suggested stamp is Revise and Resubmit");
  for (const sev of ["agency", "cost"]) if (count(sev)) raise("medium", said(count(sev), sev));
  // Yellow: minor coordination items and comments.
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
