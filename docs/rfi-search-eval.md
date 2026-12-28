# RFI meaning-search check (20 questions)

A fixed set of questions with a known right answer, to score the connector's
`search_rfis_submittals` before and after a change to what gets indexed
(`pms_ca_items_embed_text`) or how results are ranked.

How to run: call `search_rfis_submittals` with
`{"query": <question>, "type": "rfi", "limit": 20}` and no project (firm-wide),
and note where the expected RFI lands. Read-only. Run a few at a time.

Each question is worded the way an engineer would ask it, not the way the
contractor wrote it. All 20 are about the QUESTION side of an RFI. A change
aimed at answers that were cut off (the 1,500-character limit) needs
answer-side questions added before it can be judged by this set.

| # | Question | Project | RFI | Rank 2026-12-23 (before cleanup) | Rank 2026-12-25 (after cleanup) | Rank 2026-12-28 (after the Equipment line) |
|---|---|---|---|---|---|---|
| 1 | Can refrigerant lines run above electrical panels? | SAPX196006.00 | RFI-135 | 5 | 1 | 1 |
| 2 | Do we need a drip pan under plumbing pipes in the main electrical room, and leak detection? | SAPX196006.00 | RFI-121 | 2 | 1 | 1 |
| 3 | Who furnishes the fiber optic cable between the residence hall and the telecom manhole? | SAPX196006.00 | BID-RFI-337 | 1 | 1 | 1 |
| 4 | Alternate routing for the condensate drain piping in the commons area | SAPX196006.00 | RFI-122 | 1 | 1 | 1 |
| 5 | What size drain do the shower fixtures get when the fixture schedule does not say? | SAPX196006.00 | 181 | 1 | 1 | 1 |
| 6 | Where exactly do the tank access manhole openings go in the slab on grade? | SAPX206004.00 | 058 | 1 | 1 | 1 |
| 7 | Condensing units are shown in two different places on the mechanical and architectural drawings relative to the roof screen | SAPX206004.00 | 116 | miss | miss (58th of 100) | 7 |
| 8 | Should the smoke vent be a wall louver or a roof hatch? | SAPX236012.00 | BID-028 | 1 | 1 | 1 |
| 9 | Is a GFI receptacle needed inside the elevator hoistway? | SAPX236012.00 | 036 | 1 | 1 | 1 |
| 10 | Which drawings govern emergency lighting when architectural and electrical disagree? | SAPX236012.00 | 092 | 1 | 1 | 1 |
| 11 | What is the finished roof elevation for the diesel support area? | SAPX246003.00 | 007 | 1 | 1 | 1 |
| 12 | The generator is 208 V but the motor control center is 480 V; is a step-up transformer needed? | SAPX246003.00 | 017 | 1 | 1 | 1 |
| 13 | Does existing chilled water piping need to be flushed or cleaned when tying in a new evaporator? | SAPX246003.00 | 008 | 1 | 1 | 1 |
| 14 | Where does temporary power for the kitchen demolition phase come from? | SAPX246005.00 | 011 | 1 | 1 | 1 |
| 15 | Do computer room AC units with factory controls and EC motors still need separate motor starters? | SAPX216022.00 | 021 | 1 | 1 | 1 |
| 16 | Do we have to x-ray the slab before core drilling for the sprinkler riser? | SAPX176006.00 | 029 | 1 | 1 | 1 |
| 17 | Can exterior light fixtures that are not on the egress path be deleted? | SAPX226013.00 | 233 | 1 | 1 | 1 |
| 18 | Which floor box fits two duplex receptacles and a data outlet? | SAPQ236917.02 | 005 | 1 | 1 | 1 |
| 19 | The specified split system cannot run at low outdoor temperatures; what alternate model should be used? | SAPX226009.00 | BID-001 | 10 | 6 | 11 |
| 20 | Are valve tags required on valves that are part of rough-in connections? | SAPX246009.00 | 10 | 1 | 1 | 1 |

Score before cleanup: first place 16 of 20, top five 18, top twenty 19, missed 1.
Score after cleanup (2026-12-25, re-index finished): first place 18 of 20, top
five 18, top twenty 19, missed 1.
Score after the Equipment line (2026-12-28, re-index finished): first place 18
of 20, top five 18, top twenty 20, missed 0.

## Why question 7 is missed, and the abbreviation questions (2026-12-27)

RFI 116 says "ACCU" and never "condensing unit". The record was indexed,
current and clean. The same question with "ACCU" in place of "Condensing
units" puts it 1st; as asked it is 58th. Counted over the indexed text that
day: 181 of 1,058 RFIs and 243 of 2,637 submittals use an equipment
abbreviation without the full name.

Questions 21 to 28 ask with the full name about an RFI that only has the
abbreviation. They are the before score for migration
20261227100000 (the "Equipment: ..." line in the indexed text). Re-run all 28
once the re-index after that migration has finished (about a day).

| # | Question | Project | RFI | Rank 2026-12-27 (before the Equipment line) | Rank 2026-12-28 (after the Equipment line) |
|---|---|---|---|---|---|
| 21 | Do all fire smoke dampers need to be individually monitored and controlled by the fire alarm system? | SAPX226013.00 | 012 | 3 | 2 |
| 22 | Can electrical metallic tubing be run in the riser shaft and the electrical closets? | SAPX196006.00 | BID-234 (BID-192 asks the same) | 2 (and 3) | 2 (BID-192 is 1) |
| 23 | Where is the automatic transfer switch for the fire alarm located when the one-line diagram and the enlarged room plan disagree? | SAPX206004.00 | 118 | 10 | 1 |
| 24 | Existing fire alarm strobes in the server room conflict with the new computer room air conditioners | SAPX216022.00 | 022 | 1 | 1 |
| 25 | Are the 8 inch valves inside the high temperature hot water vault required? | SAPX196006.00 | RFI-034 | 1 | 1 |
| 26 | The specified dedicated outdoor air unit model was discontinued; what alternate model is acceptable? | SAPX236012.00 | 057 | 2 | 1 |
| 27 | Do two fan coil units served by different condensing units share one thermostat? | SAPX206004.00 | 140 | 1 | 1 |
| 28 | Which variable frequency drives need an enclosure rated above NEMA 1? | SAPX196006.00 | 242 | 1 | 1 |

Before score for 21 to 28: first place 4 of 8, top five 7, top twenty 8. So an
abbreviation alone usually costs a place or two, not the whole result; question
7 is the bad case. Judge the migration on 7, 23 and on nothing in 1 to 20
getting worse.

After score for 21 to 28 (2026-12-28, migration 20261227100000 applied and the
re-index finished, 0 of 3,697 items pending): first place 7 of 8 (counting
question 22 as first, because BID-192 asks the same and is 1st), top five 8,
top twenty 8.

Result: question 7 went from a miss to 7th and question 23 from 10th to 1st,
which is what the migration was for. Question 7 is found but not near the
top: the first result is an RFI 116 on another project. Question 19 is the one
that got worse in 1 to 20, from 6th to 11th; it was already the weakest of the
ones found.
