# RFIs, start to finish: a guide for staff

How one RFI goes from the contractor's email to the issued response: log it
from Outlook, send it to Claude, assign it, write the response, then issue it
from the PMS. Button names are written the way they appear on screen.

Submittals follow the same path with a stamp added: see the
[submittal workflow guide](SUBMITTAL-WORKFLOW-GUIDE.md). If something on your
screen does not match, try the fixes in section 2 of the
[quick help](PMS-STAFF-QUICK-GUIDE.md) first, then report it.

## Who does what

| Step | Who usually does it | Where |
|---|---|---|
| 1. Log the RFI | Whoever receives the email (PM or CA) | Outlook pane |
| 2. Send to Claude | The same person | Outlook pane or PMS |
| 3. Assign | The same person | Outlook pane or PMS |
| 4. Write the response | The engineer who owns the answer | PMS |
| 5. Issue it | The engineer, or CA after a hand-off | PMS, then Outlook or the contractor's platform |

## 1. Log the RFI from Outlook

1. Open the contractor's email in Outlook and open the Setty PMS pane.
2. Pick the project the email belongs to.
3. Open **More actions** and press **Log as RFI**. If the email is a Procore,
   Newforma, Autodesk Forma or Kahua notification, a banner at the top of the
   pane offers the same form already filled in from the email.
4. On the **New RFI** tab, fill in:
   - **Title**: the RFI's subject.
   - **RFI Number**: filled in automatically; overwrite it if the contractor
     numbered it.
   - **Due**: defaults to the project's review period.
   - **Discipline** (required; it sets the SharePoint folder)
   - **Full Question / Description**: the question as the contractor asked
     it. Paste it whole. This is what Claude and the engineer read.
   - **Assigned To**: tick everyone who owns the answer.
5. If it came through a platform and the banner did not fill the form, open
   **More** and set **Came through** (Procore, Newforma, ...). The PMS uses it
   to offer the right way to reply.
6. Press **Log RFI**. If the same email carries several RFIs, press
   **Log and add another from this email** instead.

A green "logged" block appears with a **Folder** link and an **Open in PMS**
link. The email and its attachments are now filed in the RFI's own SharePoint
folder.

The email belongs to an RFI that is already logged? Use the
**File to existing RFI** tab instead of making a second entry.

## 2. Send it to Claude

1. In the pane, press **Send to Claude** on the RFI's row. In the PMS, open
   the item, open the **Claude** menu and choose **Send to Claude for review**.
2. A Claude tab opens with the request already typed. **Press Enter in that
   tab.** Closing it before pressing Enter is the usual reason a review never
   starts.
3. The item shows an hourglass while Claude works, usually a few minutes, and
   a robot once the review is saved.

What Claude saves on the item: red flags, a risk level, a suggested response,
and questions for the engineer. It sends nothing to the contractor.

If the item says Claude has not started after five minutes, or stalled, go
back to the Claude tab and press Enter or type "continue", or send it again.

The engineer already answered by email? Use **Pull reply from email** in the
same **Claude** menu: it finds the emailed reply and files it on the item as
the suggested response.

## 3. Assign it

Do this after the Claude review has landed, so the engineer opens the RFI with
the review already on it. The PMS warns you if there is no review yet.

1. In the pane, press **Email the assignees** in the green block. In the PMS
   item window, open the **Email** menu and choose **Assign to the team**.
2. An Outlook draft opens, addressed to the people ticked under Assigned To,
   with the question, the folder link and the Claude review in it.
3. Check it and **press Send in Outlook**. The PMS records that the email was
   made; it cannot see whether you pressed Send.

An RFI stays "Open" while it is being answered; there is no "Under Review"
status for RFIs.

## 4. Write the response (the engineer)

1. Open the item from the link in the assignment email, or from the project's
   RFI tab in the PMS.
2. Read **Questions for the reviewer** at the top of the Claude panel, then
   the red flags. A red or orange risk chip means look hard; a green one does
   not mean the RFI can skip your review.
3. Press **Copy into Response** to bring Claude's suggested text into
   **Response / Resolution (goes back to the contractor)**, then edit it. It
   is a draft. The answer that goes back is yours.
4. Keep anything for Setty's eyes only in **Internal Notes**. That box is
   never sent.
5. Press **Save**.
6. If CA issues the response rather than you, press
   **Answer ready - hand to CA**. The CA group (settyca@setty.com) gets an
   email, your response is saved, the RFI stays open and nothing goes to the
   contractor.

## 5. Issue it from the PMS

How an RFI leaves depends on the job. The item window says which under
"Issue it - this job runs on ...", and shows the right button as the main one.

### A Procore job: Reply in Procore

1. Press **Reply in Procore**.
2. A reply to that RFI's Procore notification email opens in Outlook, with
   your response in it. It is also in your Drafts folder.
3. Check it and press Send. Procore logs a reply to its email as the RFI
   response.

If the message says the Procore email is not in your mailbox, it went to
someone else. Your response has been copied: ask them to reply to that email
and paste it, or have them forward it to you first.

**Generate Response** is also there on a Procore job, for when you need the
answer as a PDF to attach or file.

### Newforma or another outside platform: Generate Response

1. Press **Generate Response**.
2. Tick the original RFI PDF and any sketches. Nothing is ticked to start. You
   can also add a PDF from your computer.
3. Press **Generate with 1 file behind it** (or however many you ticked).
4. Press **Open ... to check it** and read it through.
5. Post that PDF in the contractor's platform. An email alone does not close
   the RFI there.

What you get is one PDF: Setty's RFI response form as the cover page, with the
original RFI behind it. It is saved in the RFI's SharePoint folder as
`<number> Response MMDDYYYY.pdf`. Generating again makes `-r2`, `-r3`; an
earlier file is never replaced. No review stamp goes on an RFI.

### A job with no platform (email only): Draft Response

1. Press **Draft Response**.
2. An Outlook draft to the contractor opens with the response.
3. Check it and press Send.

### After any of the three

The RFI is marked **Responded** with today's date as soon as the reply, PDF or
draft is made. Set it to **Closed** yourself once the contractor accepts the
answer.

An RFI with no SharePoint folder: the generated PDF downloads to your computer
and the message says where on the office drive to save it. The PMS cannot
write to the office drive.

## Things that go wrong

- **"Write the response first."** The Response / Resolution box is empty.
- **No PDFs listed in Generate Response.** The RFI's folder has none. Add the
  file from your computer in the same panel, or generate the cover page alone.
- **"... could not be read" during Generate Response.** The PDF is
  password-protected. Ask the contractor for an unprotected copy, or print it
  to a new PDF, and tick that one.
- **The item says "You made this assignment email ..., but the PMS did not
  save that".** The email went out but the save failed at the time. Press
  **Mark as emailed**.
- **You pressed an issue button too early.** The RFI now reads Responded.
  Open it, set the status back to Open and save.
- **You logged the wrong thing.** Open the item in the PMS and fix it there;
  do not log it a second time from Outlook.
