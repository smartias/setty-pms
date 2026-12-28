# Submittals, start to finish: a guide for staff

How one submittal goes from the contractor's email to the stamped return:
log it from Outlook, send it to Claude, assign it, write the review, then stamp
and issue it from the PMS. Button names are written the way they appear on
screen.

RFIs follow the same path without the stamp: see the
[RFI workflow guide](RFI-WORKFLOW-GUIDE.md).

If something on your screen does not match, try the fixes in section 2 of the
[quick help](PMS-STAFF-QUICK-GUIDE.md) first (an old copy of the page is the
usual reason), then report it.

## Who does what

| Step | Who usually does it | Where |
|---|---|---|
| 1. Log the submittal | Whoever receives the email (PM or CA) | Outlook pane |
| 2. Send to Claude | The same person | Outlook pane or PMS |
| 3. Assign | The same person | Outlook pane or PMS |
| 4. Write the review, pick the stamp | The reviewing engineer | PMS |
| 5. Stamp and issue | The engineer, or CA after a hand-off | PMS, then the contractor's platform |

## 1. Log the submittal from Outlook

1. Open the contractor's email in Outlook and open the Setty PMS pane.
2. Pick the project the email belongs to.
3. Open **More actions** and press **Log as Submittal**. If the email is a
   Procore, Newforma, Autodesk Forma or Kahua notification, a banner at the top
   of the pane offers the same form already filled in from the email.
4. On the **New submittal** tab, fill in:
   - **Description**
   - **Submittal Number**: filled in automatically; overwrite it with the
     contractor's number if they gave one.
   - **Spec Section**, for example 23 05 00. Claude uses it to find the
     governing spec, so it is worth the ten seconds.
   - **Discipline** (required)
   - **Due**: defaults to the project's review period.
   - **Assigned To**: tick everyone who reviews it.
5. Press **Log submittal**. If the same email carries several submittals,
   press **Log and add another from this email** instead.

A green "logged" block appears with a **Folder** link and an **Open in PMS**
link. The email and its attachments are now filed in the submittal's own
SharePoint folder.

The email belongs to a submittal that is already logged? Use the
**File to existing submittal** tab instead of making a second entry.

## 2. Send it to Claude

1. In the pane, press **Send to Claude** on the submittal's row. In the PMS,
   open the item, open the **Claude** menu and choose
   **Send to Claude for review**.
2. A Claude tab opens with the request already typed. **Press Enter in that
   tab.** Closing it before pressing Enter is the usual reason a review never
   starts.
3. The item shows an hourglass while Claude works, usually a few minutes, and
   a robot once the review is saved. You do not need to keep the Claude tab in
   front of you.

What Claude saves on the item: red flags, a risk level, suggested review
comments, a suggested stamp, and questions for the reviewer. It sends nothing
to the contractor and stamps nothing.

If the item says Claude has not started after five minutes, or stalled, go
back to the Claude tab and press Enter or type "continue", or send it again.

## 3. Assign it

Do this after the Claude review has landed, so the engineer opens the item
with the review already on it. The PMS warns you if there is no review yet.

1. In the pane, press **Email the assignees** in the green block. In the PMS
   item window, open the **Email** menu and choose **Assign to the team**.
2. An Outlook draft opens, addressed to the people ticked under Assigned To,
   with the folder link and the Claude review in it.
3. Check it and **press Send in Outlook**. The PMS records that the email was
   made; it cannot see whether you pressed Send.

A submittal that was "Received" moves to "Under Review".

## 4. Write the review (the reviewing engineer)

1. Open the item from the link in the assignment email, or from the project's
   Submittals tab in the PMS.
2. Read **Questions for the reviewer** at the top of the Claude panel, then
   the red flags. A red or orange risk chip means look hard; a green one does
   not mean the item can skip your review.
3. Press **Copy into Comments** to bring Claude's suggested text into
   **Review Comments (returned with the submittal)**, then edit it. It is a
   draft. The wording that goes back is yours.
4. Set the **Stamp** field: Approved, Approved as Noted, Revise and Resubmit,
   or Rejected. **Use this stamp** applies Claude's suggestion.
5. Press **Save**.
6. If CA issues the return rather than you, press
   **Answer ready - hand to CA**. The CA group (settyca@setty.com) gets an
   email, your comments and stamp are saved, the item stays open and nothing
   goes to the contractor.

## 5. Stamp and issue it from the PMS

This is the path for a job that runs on Procore, Newforma or another outside
platform. The item window says which under "Issue it - this job runs on ...".

1. If the review needs markups on the inner pages, mark up the contractor's
   PDF first and save the marked-up copy in the item's SharePoint folder.
2. In the item window, press **Generate Return**.
3. Tick the contractor's submittal PDF, or the marked-up copy if you made one.
   Nothing is ticked to start. You can also add a PDF from your computer.
4. Leave **Add the Setty review stamp** ticked. It goes on page 2 behind the
   cover, lower right, unless you change the page or the corner. The choice is
   remembered for the project.
5. Press **Generate with 1 file behind it**.
6. Press **Open ... to check it** and look at the stamp before the file goes
   anywhere. The stamp box hides whatever is under it. If it is in the way,
   change the page or corner and generate again.
7. Upload that PDF in the contractor's platform. An email alone does not close
   the item there.

What you get is one PDF: Setty's Submittal Processing Form as the cover page,
with the stamp and your review comments, and the contractor's submittal behind
it with the green review stamp box on the page you chose. The contractor's own
file is not changed.

- It is saved in the item's SharePoint folder as
  `<number> Response MMDDYYYY.pdf`. Generating again makes `-r2`, `-r3`; an
  earlier file is never replaced.
- The item is marked **Returned** with today's date. With a Revise and
  Resubmit or Rejected stamp it is marked **Resubmittal Required** instead.

Two cases work differently:

- **A job with no platform (email only).** The main button is **Draft Return**.
  It opens an Outlook draft to the contractor with the stamp and the review
  comments; you check it and press Send.
- **An item with no SharePoint folder.** The PDF downloads to your computer
  and the message says where on the office drive to save it. The PMS cannot
  write to the office drive.

## Things that go wrong

- **No PDFs listed in Generate Return.** The item's folder has none. Add the
  file from your computer in the same panel.
- **"... could not be read" during Generate Return.** The PDF is
  password-protected. Ask the contractor for an unprotected copy, or print it
  to a new PDF, and tick that one.
- **The item says "You made this assignment email ..., but the PMS did not
  save that".** The email went out but the save failed at the time. Press
  **Mark as emailed**.
- **You logged the wrong thing.** Open the item in the PMS and fix it there;
  do not log it a second time from Outlook.
