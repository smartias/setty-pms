-- QA checklist: three electrical items from the Hunters Point Ferry Landing
-- bid RFIs (SAPQ246906.04).
--
--   qa-604  RFI Prevention  an upsized conductor still fits its lugs, terminals
--                           and the flexible cable or connector it changes to
--   qa-605  RFI Prevention  light fixture schedule and lighting spec describe
--                           the same luminaires (CCT, driver, dimming, photocell)
--   qa-625  Bidder's Eye    grounding, bonding and pole design on floating and
--                           waterfront structures
--
-- ids checked against the live pms_qa_checklist on 2026-12-01: qa-604, qa-605
-- and qa-625 were free (qa-640 to qa-648 exist in the database).
-- All 'assisted', source = 'rfi-lesson', not primeOnly (details is an array).
-- Phases: qa-604 copies qa-600 (every phase). qa-605 and qa-625 are CD and
-- later only: qa-605 compares against the spec book (a DD set has none, as
-- qa-602), qa-625 copies qa-624 (a DD set is not priced by bidders).

insert into public.pms_qa_checklist (item_id, template_id, section, sort, text, details, automation, automation_hint, phases, source, added_by) values
('qa-604','deliverable-qa','RFI Prevention',1540,
 'Verify every conductor upsized for voltage drop or derating still fits what it terminates on or continues into: breaker and switch lugs, equipment terminals, and any flexible cable, cord or pin-and-sleeve connector it changes to.',
 '["From the feeder schedule, list the feeders whose conductors are larger than their overcurrent device needs.", "For each, check the lug range at both ends. An upsized conductor with no reducing splice, tap box or oversized-lug note is a finding.", "Where a feeder changes to flexible cable or a plug and connector (gangways, pedestals, portable equipment), the cable type, size and transition are shown. A missing transition is a finding.", "Example: Hunters Point Ferry Landing (SAPQ246906.04), bid RFI E06. Feeder 1 is 4#500 kcmil, but the gangway uses a 200A 4P5W flexible cable with pin and sleeve, and the set shows neither the cable size nor the connector.", "Neighbor: qa-600 compares sizes between notes and the feeder schedule. This item checks a size against what it connects to."]'::jsonb,
 'assisted',
 'read_drawing_schedule on the feeder schedule (conductor and overcurrent device columns); search_drawings for LUG, KCMIL, PIN AND SLEEVE, FLEXIBLE CABLE, GANGWAY, PEDESTAL; view_drawing on the one-line and the detail where a feeder changes type',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'rfi-lesson','qa-rfi-review-2026-12-01-hunters-point-bid'),
('qa-605','deliverable-qa','RFI Prevention',1550,
 'Verify the light fixture schedule and the lighting specification describe the same luminaires: color temperature, driver type and location, dimming range and control, and photocontrol.',
 '["Read the fixture schedule (read_drawing_schedule) and the Division 26 luminaire and lighting control sections (find_document, read_document).", "For each fixture type, compare: CCT; integral or remote driver, and where a remote driver goes; dimming protocol and range; photocontrol on the fixture or central; and any plan keynote that sets a control mode.", "A spec value no scheduled fixture meets is a finding, and so is a keynote that sets a different dimming or control scheme from the spec. Say which document governs.", "Examples: Hunters Point RFIs E14 to E17. The spec calls for 4100K, but Type A is 3500K and Type B is 4000K. Type A has a button photocell, but the plans use a central time clock. A keynote sets 30% dusk-to-dawn dimming, but the spec calls for 100-0%. The spec requires internal drivers, but Type B uses remote drivers.", "Neighbors: qa-602 covers major equipment only, and qa-220 only matches plan tags to the schedule."]'::jsonb,
 'assisted',
 'read_drawing_schedule on the light fixture schedule (CCT, driver, dimming and photocell columns); find_document docType Spec and read_document on the Division 26 luminaire and lighting control sections; search_drawings for keynotes naming DIM, PHOTOCELL, DUSK, TIME CLOCK, DRIVER',
 '["CD","Permit","Bid","Addendum"]'::jsonb,'rfi-lesson','qa-rfi-review-2026-12-01-hunters-point-bid'),
('qa-625','deliverable-qa','Bidder''s Eye',1750,
 'Verify that electrical work on floating or waterfront structures (barges, floats, piers, gangways) states how it is grounded and bonded, how poles and supports are designed for the structure''s motion, and what any delegated designer must meet.',
 '["Where the spec requires a ground electrode (for example at each pole) and the item sits on a steel barge or float, the drawings say what replaces it: hull bonding, and the conductor type and size.", "Poles on a floating structure have height, shape, wall thickness, base and bolt circle given. If the design is delegated, the criteria are named: wind, barge motion and vibration, and who stamps the calcs.", "Every crossing between a fixed and a floating structure shows its flexible cable and strain relief (see qa-604 for size).", "Examples: Hunters Point RFIs E19 (pole spec and barge vibration calcs) and E23 (ground rods at poles on a steel barge hull).", "Neighbors: qa-642 covers exposure ratings at the waterfront, and qa-144 only checks that delegated design is named."]'::jsonb,
 'assisted',
 'search_drawings for BARGE, FLOAT, PIER, GANGWAY, GROUND ROD, HULL, BOND, DELEGATED; read_document on the grounding and pole sections of Division 26 and 16; view_drawing on the details where a fixed structure meets a floating one',
 '["CD","Permit","Bid","Addendum"]'::jsonb,'rfi-lesson','qa-rfi-review-2026-12-01-hunters-point-bid')
on conflict (item_id) do nothing;
