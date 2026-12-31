// How much care one RFI or submittal needs. Six levels, and what sorts them
// is whether the problem is an ERROR OR OMISSION IN SETTY'S OWN DOCUMENTS
// (the user, 2026-12-27/28: "clear errors and omissions are the main risk
// categorizer"; red is "really expensive items that are our issues", where
// Setty may have liability exposure). The top three need designError: true.
//   critical (red)    our error: a large cost, or a life-safety problem
//   high (orange)     our error: a moderate cost, or a delay to the job
//   elevated (yellow) our error: a small cost, or any other flag marked ours
//   medium (blue, "Moderate")  not our error, but it needs a careful read: a
//                     life-safety flag, a moderate or large cost, a delay, a
//                     Rejected stamp
//   caution (teal, "Minor items")  not our error and small: small costs, an
//                     agency flag (reviews use it for any spec miss by the
//                     contractor), comments, a Revise and Resubmit stamp, and
//                     what the item's own wording suggests
//   low (green)       sign off after a double check
// "high", "medium", "caution" and "low" keep their stored names so older
// reviews still read; a cost flag with no size counts as small.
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
// get tells a person nothing, and the top three mean Setty's own exposure.
//
// Import-free and erasable-syntax TS so the test runs it with plain Node.

export const CA_RISK_LEVELS = ["critical", "high", "elevated", "medium", "caution", "low"] as const;
export const CA_COST_SIZES = ["small", "moderate", "large"] as const;
// Where the lines between the sizes are (the user's choice, 2026-12-28): the
// construction cost to put the problem right, not Setty's fee. One place, read
// by save_ca_review, record_qa_findings and the packet note.
export const CA_COST_SIZE_LIMITS = { moderateFrom: 5000, largeOver: 50000 } as const;
export const CA_COST_SIZE_GUIDE =
  "small: under $5,000 to put right (a device, a fitting, a few hours of labor). " +
  "moderate: $5,000 to $50,000 (one piece of equipment, a feeder, a run of duct or pipe). " +
  "large: over $50,000 (rework across a floor or a system, or re-ordered long-lead equipment). " +
  "The amount is the construction cost to put it right, not Setty's fee. The documents seldom give a figure: estimate one, pick the size from it, " +
  "and state the estimate and what it rests on, so a person can correct it.";
export type CaRiskLevel = (typeof CA_RISK_LEVELS)[number];
export type CaRiskSignal = { key: string; label: string };

// Where construction stands on what the item is about (the user, 2026-12-31:
// "highest risk over time, lower risk at the beginning before anything has been
// purchased or installed"). Installed raises the level one step, not ordered
// lowers it one step. A step stays on its own side of the line: ours runs
// elevated < high < critical, not ours low < caution < medium. Life safety is
// never lowered, and "low" (nothing to raise it) is never raised.
export const CA_STAGES = ["not-ordered", "ordered", "installed", "unknown"] as const;
export type CaStage = (typeof CA_STAGES)[number];
export const CA_STAGE_GUIDE =
  "Where construction stands on the equipment or work the item is about. installed: the item, a photo, a site report or an email shows it is in, even partly (pipe run, breaker set, unit on the roof). " +
  "ordered: its submittal is approved (packet.stage.approvedSubmittals) or a record says it was released or ordered, and nothing shows it installed. " +
  "not-ordered: its submittal is not approved yet and nothing shows it bought or built. unknown: the records do not say. " +
  "Approved is not proof of an order, and long-lead equipment is sometimes released early: say what you relied on.";
const STAGE_WORDS: Record<CaStage, string> = { "not-ordered": "not ordered yet", ordered: "ordered", installed: "installed", unknown: "unknown" };
const LADDERS: CaRiskLevel[][] = [["elevated", "high", "critical"], ["low", "caution", "medium"]];

const DISCIPLINE_DIVISION: Array<[RegExp, string]> = [[/fire alarm/i, "28"], [/fire prot|sprinkler/i, "21"], [/plumb/i, "22"], [/mech|hvac/i, "23"], [/elec/i, "26"]];
export function caDivisionOf(item: any): string {
  const spec = String(item?.specSection ?? "").replace(/\D/g, "");
  if (spec.length >= 2) return spec.slice(0, 2);
  const numbered = /^(\d{6})-\d/.exec(String(item?.number ?? "").trim());
  if (numbered) return numbered[1].slice(0, 2);
  return DISCIPLINE_DIVISION.find(([re]) => re.test(String(item?.discipline ?? "")))?.[1] ?? "";
}

// What this project's submittal log says about the item's trade. An item of no
// known trade is compared with every submittal.
export function caStageEvidence(submittals: any, item: any): { loggedInTrade: number; approved: any[] } {
  const div = caDivisionOf(item);
  const trade = (Array.isArray(submittals) ? submittals : [])
    .filter((s: any) => s && String(s.status) !== "Void" && (!div || caDivisionOf(s) === div));
  const approved = trade.filter((s: any) => /^approved/i.test(String(s.stamp ?? "")))
    .map((s: any) => ({ number: s.number ?? null, title: flat(s.title || s.description).slice(0, 120), stamp: s.stamp,
      date: s.dateReturned || s.dateResponded || s.dateReceived || null }))
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return { loggedInTrade: trade.length, approved: approved.slice(0, 40) };
}

// The stage as it is saved. "Not ordered" on a project that logs no submittals
// for the trade only means nothing was logged: it counts as unknown.
export function caCheckedStage(stated: { status?: unknown; why?: unknown } | null | undefined, evidence: { loggedInTrade: number }): { status: CaStage; why: string } | null {
  if (!stated || !(CA_STAGES as readonly string[]).includes(String(stated.status))) return null;
  const status = String(stated.status) as CaStage;
  if (status === "not-ordered" && !evidence.loggedInTrade) return { status: "unknown", why: "no submittals are logged for this trade, so the log cannot show it was not ordered" };
  return { status, why: flat(stated.why).slice(0, 200) };
}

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
  "What sorts them is whether the problem is an error or omission in SETTY'S OWN documents (designError: true on the flag): that is where Setty carries the exposure. " +
  "Ours and large (costSize: 'large'), or ours and life safety, is critical; ours and a moderate cost, or ours and a delay (scheduleImpact: true), is high; ours and small is elevated. " +
  "A problem that is NOT ours never goes above medium: a life-safety flag, a moderate or large cost, a delay or a Rejected stamp is medium; small costs, an agency flag, an rfi-bait or polish flag, " +
  "an unconfirmed selection and a Revise and Resubmit stamp are caution; nothing to raise it is low. The saved level cannot be lower than the flags imply. " +
  "On EVERY red flag say designError (true only when the documents show the error is ours, with the sheet or section in evidence), on every cost flag say costSize, " +
  "and say scheduleImpact wherever a delay is real: a flag that does not say designError is treated as not ours, which hides a real exposure. " +
  "Cost sizes: " + CA_COST_SIZE_GUIDE + " " +
  "Also pass stage {status, why} on every full review: the PMS raises the level a step when the work is installed and lowers it a step when nothing is ordered, " +
  "so do not adjust risk.level or costSize for timing yourself. " + CA_STAGE_GUIDE + " " +
  "Write the response for that stage: when the work is installed, look first for a correction that keeps what is in place; if it must be replaced, say what that disturbs. When ordered, say whether the order must change.";


// The level for a finished review. `stated` is the review's own call.
export function rateCaRisk(a: {
  type: "rfi" | "submittal";
  redFlags?: Array<{ severity?: unknown; title?: unknown; designError?: unknown; costSize?: unknown; scheduleImpact?: unknown }> | null;
  suggestedStamp?: unknown;
  markedSelection?: { confirmed?: unknown } | null;
  signals?: CaRiskSignal[] | null;
  stated?: { level?: unknown; why?: unknown } | null;
  stage?: { status?: unknown; why?: unknown } | null;
}): { level: CaRiskLevel; reasons: string[]; statedLevel?: CaRiskLevel } {
  const reasons: string[] = [];
  let level: CaRiskLevel = "low";
  const raise = (to: CaRiskLevel, why: string) => { if (RANK[to] > RANK[level]) level = to; if (!reasons.includes(why)) reasons.push(why); };
  const flags = Array.isArray(a.redFlags) ? a.redFlags : [];
  // Errors and omissions sort the levels (see the header). History: with
  // every agency and cost flag high, 92 of 97 reviews were high; with four
  // levels 60 of 80 open items were orange (41 on cost flags with no size, 26
  // on a Revise and Resubmit stamp); with six levels sorted by size alone a
  // TAB qualifications return came out Moderate on two "agency" flags that
  // were the contractor's missing certificates, nothing of ours.
  const pl = (n: number) => (n === 1 ? "" : "s");
  const ours = (f: any) => f?.designError === true;
  const sev = (f: any) => String(f?.severity);
  const sizeOf = (f: any) => (["moderate", "large"].includes(String(f?.costSize)) ? String(f.costSize) : "small");
  const n = (pred: (f: any) => boolean) => flags.filter(pred).length;
  const OURS = " from an error or omission in our documents";
  const said = (k: number, what: string, tail = "") => `${k} ${what}${pl(k)}${tail}`;
  const add = (to: CaRiskLevel, k: number, what: string, tail = "") => { if (k) raise(to, said(k, what, tail)); };
  // Ours.
  add("critical", n((f) => ours(f) && sev(f) === "life-safety"), "life-safety flag", OURS);
  add("critical", n((f) => ours(f) && sev(f) === "cost" && sizeOf(f) === "large"), "large cost flag", OURS);
  add("high", n((f) => ours(f) && sev(f) === "cost" && sizeOf(f) === "moderate"), "moderate cost flag", OURS);
  add("high", n((f) => ours(f) && f?.scheduleImpact === true), "flag", " from our documents that would delay the job");
  add("elevated", n((f) => ours(f) && sev(f) === "cost" && sizeOf(f) === "small"), "small cost flag", OURS);
  add("elevated", n((f) => ours(f) && !["cost", "life-safety"].includes(sev(f)) && f?.scheduleImpact !== true), "other flag", OURS);
  // Not ours: never above medium.
  add("medium", n((f) => !ours(f) && sev(f) === "life-safety"), "life-safety red flag");
  add("medium", n((f) => !ours(f) && sev(f) === "cost" && sizeOf(f) === "large"), "large cost flag");
  add("medium", n((f) => !ours(f) && sev(f) === "cost" && sizeOf(f) === "moderate"), "moderate cost flag");
  add("medium", n((f) => !ours(f) && f?.scheduleImpact === true), "flag", " that would delay the job");
  const stamp = String(a.suggestedStamp ?? "");
  if (a.type === "submittal" && stamp === "Rejected") raise("medium", "suggested stamp is Rejected");
  add("caution", n((f) => !ours(f) && sev(f) === "cost" && sizeOf(f) === "small"), "small cost flag");
  if (a.type === "submittal" && stamp === "Revise and Resubmit") raise("caution", "suggested stamp is Revise and Resubmit");
  for (const k of ["agency", "rfi-bait", "polish"]) add("caution", n((f) => !ours(f) && sev(f) === k), `${k} red flag`);
  if (a.type === "submittal" && a.markedSelection && a.markedSelection.confirmed === false) raise("caution", "the marked selection could not be confirmed on the cut sheet");
  for (const s of Array.isArray(a.signals) ? a.signals : []) {
    const short: Record<string, string> = {
      "life-safety-system": "a life-safety system", substitution: "reads as a substitution or deviation",
      cost: "mentions cost, scope or schedule", "field-condition": "a field condition or trade conflict", "late-round": "a late resubmission",
    };
    if (short[s?.key]) raise("caution", short[s.key]);
  }
  const statedLevel = (CA_RISK_LEVELS as readonly string[]).includes(String(a.stated?.level)) ? (String(a.stated?.level) as CaRiskLevel) : undefined;
  const why = flat(a.stated?.why).slice(0, 300);
  if (statedLevel && RANK[statedLevel] > RANK[level]) { level = statedLevel; reasons.unshift(why ? `review: ${why}` : "the review rated it higher"); }
  else if (statedLevel && why && statedLevel === level) reasons.unshift(`review: ${why}`);
  else if (statedLevel && RANK[statedLevel] < RANK[level]) reasons.push(`the review rated it ${statedLevel}; kept at ${level} by rule`);
  if (!reasons.length) reasons.push("no red flags and nothing in the item that raises it");
  // The stage moves the finished level, the review's own call included.
  const stage = (CA_STAGES as readonly string[]).includes(String(a.stage?.status)) ? (String(a.stage?.status) as CaStage) : "unknown";
  if (stage !== "unknown") {
    const lifeSafety = flags.some((f) => sev(f) === "life-safety") || (a.signals ?? []).some((s) => s?.key === "life-safety-system");
    const step = stage === "installed" ? (level === "low" ? 0 : 1) : stage === "not-ordered" ? (lifeSafety ? 0 : -1) : 0;
    const ladder = LADDERS.find((l) => l.includes(level))!;
    const moved = ladder[Math.max(0, Math.min(ladder.length - 1, ladder.indexOf(level) + step))];
    const effect = moved !== level ? (step > 0 ? ": raised one level" : ": lowered one level")
      : stage === "not-ordered" && lifeSafety ? ": life safety is not lowered" : "";
    level = moved;
    const basis = flat(a.stage?.why).slice(0, 200);
    reasons.unshift(`stage: ${STAGE_WORDS[stage]}${basis ? ` (${basis})` : ""}${effect}`);
  }
  return { level, reasons: reasons.slice(0, 6), ...(statedLevel ? { statedLevel } : {}) };
}
