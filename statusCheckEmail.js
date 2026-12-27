// statusCheckEmail.js: the proposal status check-in email ("✉ Status"), for the
// Marketing Suite's pipeline (SettyMarketing.html).
//
// The PMS pipeline board has the same button, and the wording is Sara's,
// supplied word for word on 2026-07-28. Everything below the marker line is a
// copy of the two functions in SettyPMS.html, and statusCheckEmail.test.mjs
// fails if the two differ: change the wording in BOTH files in the same PR.
// It opens a mailto: draft (nothing is sent by the page) and needs
// greetingFirstName from greetingName.js, loaded before it.
//
// A plain <script src>, not a module. Bump STATUS_CHECK_EMAIL_VERSION and the
// ?v= in SettyMarketing.html together.
var STATUS_CHECK_EMAIL_VERSION = "2026-12-27";
// ---- copied from SettyPMS.html ----
function buildStatusCheckEmail(project) {
  const pocs = ((project.projectContacts || {}).proposal || [])
    .filter(p => p && (p.name || p.email));
  const toEmails = pocs.map(p => (p.email || "").trim()).filter(Boolean);

  // Greet by first name only when we're writing to exactly one person; a named
  // greeting on a multi-recipient nudge reads as a mail merge.
  const firstNames = pocs.map(p => greetingFirstName(p.name)).filter(Boolean);
  const greeting = firstNames.length === 1 ? "Hi " + firstNames[0] + "," : "Hello,";

  const proj = project.name || "the project";
  const num = project.projectNumber ? " (" + project.projectNumber + ")" : "";

  // "submitted in June" — the month, not a full date. The year is appended only
  // when it isn't the current one, so a pursuit from last June doesn't read as
  // this June. With no proposalDueDate the date reference drops out entirely
  // rather than being invented.
  let whenPhrase = "the proposal we submitted for " + proj;
  let opener = "Hope things are going well.";
  if (project.proposalDueDate) {
    const [yy, mm] = String(project.proposalDueDate).split("-");
    const months = ["January","February","March","April","May","June",
                    "July","August","September","October","November","December"];
    const month = months[parseInt(mm, 10) - 1];
    if (month) {
      const yearSuffix = parseInt(yy, 10) === new Date().getFullYear() ? "" : " " + yy;
      whenPhrase = "our proposal for " + proj + ", submitted in " + month + yearSuffix;
    }
    const days = Math.floor((Date.now() - new Date(project.proposalDueDate).getTime()) / 86400000);
    if (days >= 90) opener = "Hope you've been well. It's been a few months since we last connected on this one.";
  }

  const body = [
    greeting,
    opener + " I wanted to follow up on " + whenPhrase + ".",
    "Has there been any movement on the award, or is there anything further you need from us while it's under review?",
    "Thanks for including us and let us know if we can help with anything!",
  ];

  return {
    subject: "Following up on " + proj + num,
    // Plain text, blank line between paragraphs. mailto: bodies are text-only;
    // the recipient's client renders it as a normal typed message.
    text: body.join("\n\n"),
    toEmails,
    namedButNoEmail: toEmails.length === 0 && pocs.length > 0,
    noContact: pocs.length === 0,
  };
}

// mailto: opens a NEW message in whatever mail client the machine is set up
// with — desktop Outlook here — already addressed and filled in, sitting there
// to edit and send. That's the whole reason this isn't a Graph draft any more:
// POST /me/messages could only ever hand back an Outlook Web deeplink, which
// meant opening a browser tab and forwarding out of it. mailto: also works
// signed-out and needs no Graph scope at all.
//
// RFC 6068: recipients comma-separated, everything percent-encoded. CRLF for
// line breaks — bare \n drops the formatting in some Outlook builds.
function buildStatusCheckMailto(project) {
  const mail = buildStatusCheckEmail(project);
  return "mailto:" + encodeURIComponent(mail.toEmails.join(",")).replace(/%40/g, "@").replace(/%2C/g, ",")
    + "?subject=" + encodeURIComponent(mail.subject)
    + "&body=" + encodeURIComponent(mail.text.replace(/\r?\n/g, "\r\n"));
}
