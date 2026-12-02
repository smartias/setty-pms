-- QA checklist: a "Codes & Local Laws (NYC)" section, added SWITCHED OFF.
--
-- The checklist checked code editions in one line (qa-011) and some NYC DOB
-- items (qa-150 to qa-157, optional), but nothing asked whether the set states
-- what the codes and the city's local laws require for the KIND of work: the
-- marina article (the Skyport marina review found no ground-fault protection
-- and a general receptacle demand rule only through the engineering pass),
-- flood-zone equipment elevations, the combustion ban, gas and backflow
-- filings. Agreed with the user 2026-12-02: start with NYC.
--
-- How these items are meant to work:
--   * Each says when it applies ("Applies when: ..."). Outside that, n/a.
--   * Each checks what the DOCUMENTS STATE, never that the design complies:
--     compliance stays with the engineer of record.
--   * Editions, effective dates and thresholds are NOT written into the items.
--     The review reads them from the firm's code reference entries
--     (search_engineering_standards, basis 'code'); a value not on file there
--     is a flag for a person, never a finding made from memory.
--
-- enabled = false: drafted by Claude from general knowledge of NYC rules on
-- 2026-12-02. A QA admin reads each against the current code text, edits it
-- if needed, and switches it on in the Admin Console (QA checklist). Until
-- then get_qa_checklist does not serve them (it reads enabled rows only).
--
-- ids checked against the live pms_qa_checklist on 2026-12-02: the highest is
-- qa-657 (sort 2070); qa-660 to qa-667 are free. source 'code-draft'.

insert into public.pms_qa_checklist (item_id, template_id, section, sort, text, details, automation, automation_hint, phases, source, added_by, enabled) values
('qa-660','deliverable-qa','Codes & Local Laws (NYC)',2100,
 'Verify every discipline''s general notes cite the NYC construction codes that govern the work (Building, Mechanical, Plumbing, Fuel Gas, Fire, Electrical, Energy Conservation) in the editions in force on the filing date, and the same editions on every discipline''s sheets.',
 '["Applies when: the project is in New York City and will be filed with DOB, or with SBS for city-owned waterfront.", "Read the code list on each discipline''s general notes sheet. A code missing for work the set contains (fuel gas notes on a set with gas piping, energy code on a set with lighting) is a finding.", "Compare each edition with the firm''s code reference entries (search_engineering_standards, basis ''code''). An edition that disagrees with them is a finding; an edition not on file there is a flag for a person to confirm. Never decide which edition is in force from memory.", "Example: Skyport marina EM-001 note 1 cites NYC Electrical Code 2025, NYC Building Code 2022 and NYC Energy Conservation Code 2025.", "Neighbor: qa-011 compares editions across disciplines; this item checks them against what is in force."]'::jsonb,
 'assisted',
 'search_drawings for CODE, EDITION, NYC BUILDING CODE, ELECTRICAL CODE, ENERGY CONSERVATION on the general notes sheets; search_engineering_standards with basis code for the editions on file',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-661','deliverable-qa','Codes & Local Laws (NYC)',2110,
 'Verify that where the site is in a flood hazard area, the drawings state the design flood elevation and show electrical, mechanical and plumbing equipment, panels, meters and outlets above it, or say how each item below it is protected.',
 '["Applies when: the site or any part of the work is in a flood hazard area (waterfront, piers, floats, low-lying sites); check the architect''s or civil code summary for the flood zone.", "The design flood elevation (and its datum) is stated on the MEP sheets or referenced to the sheet that states it.", "Each panel, transformer, disconnect, meter, pump, water heater and receptacle that sits below that elevation is either raised, rated for submersion, or flood-proofed as the code allows, and the drawing says which.", "Example: Skyport marina, where the pier distribution panel, slip disconnects and pedestals are on the pier and floating docks and no flood elevation is stated on the electrical sheets.", "Neighbor: qa-642 covers corrosion and exposure ratings outdoors; this item covers flood elevation."]'::jsonb,
 'assisted',
 'search_drawings for FLOOD, DFE, BFE, DESIGN FLOOD ELEVATION, NAVD on every sheet including the architect''s code summary; view_drawing on the plans where equipment sits near the water',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-662','deliverable-qa','Codes & Local Laws (NYC)',2120,
 'Verify that on work covered by the city''s ban on fossil-fuel combustion in buildings (Local Law 154 of 2021), no combustion equipment is shown, or the documents name the exemption that allows it.',
 '["Applies when: a new building, or other work the law covers, in New York City. Read the covered work types, building sizes and effective dates from the firm''s code reference entries; do not decide coverage from memory.", "Search the schedules and plans for gas-fired, oil-fired or other combustion equipment: boilers, water heaters, furnaces, unit heaters, rooftop units with gas heat, cooking equipment, generators.", "Each one on covered work is a finding unless the drawings or the narrative name the exemption that applies (for example emergency generators, if the law exempts them), with the code reference.", "Coverage unclear from the documents (the filing date or building type is not stated): a flag for the PM."]'::jsonb,
 'assisted',
 'read_drawing_schedule on the M and P equipment schedules (fuel and heat source columns); search_drawings for GAS FIRED, NATURAL GAS, FUEL OIL, BURNER, COMBUSTION, LL154, LOCAL LAW 154; search_engineering_standards basis code for the law''s coverage',
 '["SD","DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-663','deliverable-qa','Codes & Local Laws (NYC)',2130,
 'Verify that on work in an existing building covered by the city''s lighting-upgrade and submetering law (Local Law 88 of 2009, as amended), the lighting and metering shown meet it: lighting in the work area to the current energy code, and tenant submeters where the law requires them.',
 '["Applies when: an existing New York City building at or above the law''s size threshold (read the current threshold from the firm''s code reference entries).", "Lighting: the work area''s new or altered lighting meets the energy code''s power and control requirements; a renovation that leaves old lighting in place in a covered area is a flag for the engineer.", "Submetering: where the law requires tenant spaces above its size to be submetered, the electrical drawings show the submeters, their location and what they meter.", "Building coverage not stated in the documents: a flag for the PM to confirm with the owner."]'::jsonb,
 'assisted',
 'search_drawings for SUBMETER, METER, LL88, LOCAL LAW 88, LIGHTING POWER, LPD on the E sheets; read the code summary for building area; search_engineering_standards basis code for the threshold',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-664','deliverable-qa','Codes & Local Laws (NYC)',2140,
 'Verify that new or altered gas piping is shown with what NYC requires before gas is turned on: work by a licensed master plumber, the pressure test, the DOB inspection and gas authorization, and coordination with the gas utility for any new or altered service.',
 '["Applies when: the set adds, extends or alters gas piping or a gas service in New York City.", "The plumbing general notes or the gas riser state the test pressure and duration, the licensed installer, and that gas is not turned on until DOB has inspected and authorized it.", "A new or altered service or meter names the utility coordination (load letter or application) and the meter location.", "Missing test or authorization notes are a finding (rfi-bait). A gas service with no utility coordination is a flag for the PM.", "Neighbor: qa-302 checks that utility coordination is on record; this item checks what the drawings say."]'::jsonb,
 'assisted',
 'search_drawings for GAS, PRESSURE TEST, GAS AUTHORIZATION, LICENSED MASTER PLUMBER, METER on the P sheets; view_drawing on the gas riser',
 '["CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-665','deliverable-qa','Codes & Local Laws (NYC)',2150,
 'Verify that every backflow preventer on a connection to the city water supply is a type NYC DEP accepts for the hazard it protects, and the documents note the DEP cross-connection filing and the annual test by a certified tester.',
 '["Applies when: the set adds or alters a domestic water service, a fire service, or a connection that needs containment or isolation backflow protection in New York City.", "Each backflow preventer on the plans or the riser has its type (RPZ, double check) and size, and the type suits the hazard (fire line, irrigation, process or boiler fill).", "The notes state that the device and its installation are filed with DEP for cross-connection approval and tested at installation and annually by a certified tester.", "Neighbor: qa-647 checks the ASSE standard and lead-free compliance; this item checks the DEP filing and the hazard match."]'::jsonb,
 'assisted',
 'search_drawings for BACKFLOW, RPZ, REDUCED PRESSURE, DOUBLE CHECK, DEP, CROSS CONNECTION on the P and FP sheets; view_drawing on the water service detail',
 '["CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-666','deliverable-qa','Codes & Local Laws (NYC)',2160,
 'Verify that electrical work at a marina, dock, pier or float with shore power states the electrical code''s marina requirements: ground-fault protection on the feeders and at each shore-power receptacle with its trip level, receptacle ratings and configurations, the demand basis for shore power, bonding of metal parts, and a disconnect within reach of each receptacle.',
 '["Applies when: the set has shore-power receptacles, pedestals or feeders on a marina, dock, pier or float.", "The riser or a note shows ground-fault protection for the feeders and for each receptacle, with the trip level, and says whether it is in the panel or in the pedestal. None shown is a finding (life-safety).", "Receptacle rating and configuration agree between the plans, the riser and the pedestal basis of design (see qa-632 for the comparison).", "The panel demand for shore-power receptacles uses the marina article''s demand factors, not the general receptacle rule; read the article and section numbers from the firm''s code reference entries.", "Example: Skyport marina review #120, findings #696 (no ground-fault protection shown) and #718 (receptacle demand taken per 220.44).", "Neighbor: qa-625 covers grounding to the structure and pole design on floating structures."]'::jsonb,
 'assisted',
 'view_drawing on the riser and panel schedule (breaker types, GFPE, demand note); search_drawings for GFPE, GROUND FAULT, SHORE POWER, PEDESTAL, RECEPTACLE, MARINA, 555; read the pedestal cut sheet or quote',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false),
('qa-667','deliverable-qa','Codes & Local Laws (NYC)',2170,
 'Verify that exterior lighting shows the controls the energy code requires (automatic shutoff by daylight and by time schedule, and reduced output at night where required), with the control device on the riser or schedule and its zones on the plans.',
 '["Applies when: the set adds or alters exterior lighting (site, building facade, parking, pier, dock).", "The control device (photocell, astronomic time clock, lighting contactor or control panel) is on the riser or panel schedule with its circuit, and the plans show which fixtures it switches.", "A note or the lighting schedule states the off-hours reduction where the energy code requires one; read the requirement from the firm''s code reference entries.", "Example: Skyport marina EM-110 key note 2 calls an astronomic time clock in the panel that is not on the riser or schedule (finding #714).", "Neighbors: qa-633 checks that a controlled item names its controller; qa-650 checks zone counts against the controller."]'::jsonb,
 'assisted',
 'search_drawings for TIME CLOCK, PHOTOCELL, CONTACTOR, DUSK, ASTRONOMIC, EXTERIOR LIGHTING; read_drawing_schedule on the panel and fixture schedules',
 '["DD","CD","Permit","Bid","Addendum"]'::jsonb,'code-draft','nyc-codes-draft-2026-12-02',false)
on conflict (item_id) do nothing;
