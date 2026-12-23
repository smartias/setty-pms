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

| # | Question | Project | RFI | Rank 2026-12-23 (before cleanup) |
|---|---|---|---|---|
| 1 | Can refrigerant lines run above electrical panels? | SAPX196006.00 | RFI-135 | 5 |
| 2 | Do we need a drip pan under plumbing pipes in the main electrical room, and leak detection? | SAPX196006.00 | RFI-121 | 2 |
| 3 | Who furnishes the fiber optic cable between the residence hall and the telecom manhole? | SAPX196006.00 | BID-RFI-337 | 1 |
| 4 | Alternate routing for the condensate drain piping in the commons area | SAPX196006.00 | RFI-122 | 1 |
| 5 | What size drain do the shower fixtures get when the fixture schedule does not say? | SAPX196006.00 | 181 | 1 |
| 6 | Where exactly do the tank access manhole openings go in the slab on grade? | SAPX206004.00 | 058 | 1 |
| 7 | Condensing units are shown in two different places on the mechanical and architectural drawings relative to the roof screen | SAPX206004.00 | 116 | miss |
| 8 | Should the smoke vent be a wall louver or a roof hatch? | SAPX236012.00 | BID-028 | 1 |
| 9 | Is a GFI receptacle needed inside the elevator hoistway? | SAPX236012.00 | 036 | 1 |
| 10 | Which drawings govern emergency lighting when architectural and electrical disagree? | SAPX236012.00 | 092 | 1 |
| 11 | What is the finished roof elevation for the diesel support area? | SAPX246003.00 | 007 | 1 |
| 12 | The generator is 208 V but the motor control center is 480 V; is a step-up transformer needed? | SAPX246003.00 | 017 | 1 |
| 13 | Does existing chilled water piping need to be flushed or cleaned when tying in a new evaporator? | SAPX246003.00 | 008 | 1 |
| 14 | Where does temporary power for the kitchen demolition phase come from? | SAPX246005.00 | 011 | 1 |
| 15 | Do computer room AC units with factory controls and EC motors still need separate motor starters? | SAPX216022.00 | 021 | 1 |
| 16 | Do we have to x-ray the slab before core drilling for the sprinkler riser? | SAPX176006.00 | 029 | 1 |
| 17 | Can exterior light fixtures that are not on the egress path be deleted? | SAPX226013.00 | 233 | 1 |
| 18 | Which floor box fits two duplex receptacles and a data outlet? | SAPQ236917.02 | 005 | 1 |
| 19 | The specified split system cannot run at low outdoor temperatures; what alternate model should be used? | SAPX226009.00 | BID-001 | 10 |
| 20 | Are valve tags required on valves that are part of rough-in connections? | SAPX246009.00 | 10 | 1 |

Score before cleanup: first place 16 of 20, top five 18, top twenty 19, missed 1.
