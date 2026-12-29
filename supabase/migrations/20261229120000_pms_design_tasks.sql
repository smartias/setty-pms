-- The firm's DESIGN TASK LISTS as content the connector can read
-- (get_design_tasks): what each discipline does in SD, DD, CD and CA, and what
-- the PM does to start a job. Source: the five "Project_Tasks" Excel exports
-- (PMTF, HVAC, ELEC, PLUM, FP) dated 2026-12-29. The exports had empty status
-- columns, so there is no status here on purpose: nobody ticks these off. A
-- Claude chat compares them with what is on file for a project.
--
-- The wording is the exports' own. Only layout was repaired: line breaks the
-- exports lost (fire protection) or added mid-sentence, bullets that came out
-- as "?", and "&nbsp;". Phase comes from the task number: 1 = SD, 2 = DD,
-- 3 = CD, 4 = CA (task 2A of every list reviews the finished SD documents).
-- The project management list covers starting a job only, so its phase is
-- 'Start-up'.
--
-- Different from pms_qa_checklist: that one checks a finished drawing set, this
-- one is the work that leads to it.
--
-- To change a task: update its row (admins). To retire one: enabled = false.
-- To undo: drop table public.pms_design_tasks;
create table if not exists public.pms_design_tasks (
  task_id        text primary key,
  discipline     text not null check (discipline in ('Project Management','Mechanical','Electrical','Plumbing','Fire Protection')),
  phase          text not null check (phase in ('Start-up','SD','DD','CD','CA')),
  code           text not null,
  sort           int  not null default 0,
  title          text,
  task           text not null,
  responsibility text not null default '',
  enabled        boolean not null default true,
  added_at       timestamptz not null default now()
);

alter table public.pms_design_tasks enable row level security;
drop policy if exists design_tasks_read on public.pms_design_tasks;
create policy design_tasks_read on public.pms_design_tasks for select to authenticated using (true);
drop policy if exists design_tasks_admin_all on public.pms_design_tasks;
create policy design_tasks_admin_all on public.pms_design_tasks for all to authenticated
  using (is_pms_admin()) with check (is_pms_admin());
revoke all on public.pms_design_tasks from anon;
grant select, insert, update, delete on public.pms_design_tasks to authenticated;
grant all on public.pms_design_tasks to service_role;

insert into public.pms_design_tasks (task_id, discipline, phase, code, sort, title, task, responsibility) values
('dt-pm-1a','Project Management','Start-up','1A',10,null,'Develops a Full Knowledge of the History, Scope & Intent including Contract Limitations & Requirements (scope and invoicing reqs) for the Project.','PM, APM, Other'),
('dt-pm-1b','Project Management','Start-up','1B',20,null,'Confirms of Receipt of and Archives NTP','PM, APM, Other'),
('dt-pm-1c','Project Management','Start-up','1C',30,null,'Creates and Archives Approved Contract at Risk (If Required)','PM, APM, Other'),
('dt-pm-1d','Project Management','Start-up','1D',40,null,'Establishes Schedule of Values (itemized per deliverable)','PM, APM, Other'),
('dt-pm-1e','Project Management','Start-up','1E',50,null,'Reviews Setty Sub or Prime Contract and Archives Fully Executed Final Version','PM, APM, Other'),
('dt-pm-1f','Project Management','Start-up','1F',60,null,'Establishes all Setty Sub-Contractor Agreements and Archives Fully Executed Final Version(s)','PM, APM, Other'),
('dt-pm-1g','Project Management','Start-up','1G',70,null,'Establishes Project Number, Verifies Network Directory Set-Up','PM, APM, Other'),
('dt-pm-1h','Project Management','Start-up','1H',80,null,'Directly Coordinates Required Accounting/Projection Phases and Fee Allocations (Meeting Interface)','PM, APM, Other'),
('dt-pm-1i','Project Management','Start-up','1I',90,null,'Coordinates an Overall Invoice Schedule in Accord w/ Settys Contract Holder','PM, APM, Other'),
('dt-pm-1j','Project Management','Start-up','1J',100,null,'Coordinates US Team Discipline Assignments and Populates to Project Tracker','PM, APM, Other'),
('dt-pm-1k','Project Management','Start-up','1K',110,null,'Coordinates SME Team Discipline Leads and Populates to Project Tracker','PM, APM, Other'),
('dt-pm-1l','Project Management','Start-up','1L',120,null,'QAQC Officer Assignment (Each Discipline)','PM, APM, Guidance'),
('dt-pm-1m','Project Management','Start-up','1M',130,null,'Initial Project Schedule (coordinated with the Owner/Client)','PM, APM, Other'),
('dt-pm-1n','Project Management','Start-up','1N',140,null,'Identifying Specific Owner/Client Requirements (Design Stds, Invoicing Stds, etc)','PM, APM, Other'),
('dt-pm-1o','Project Management','Start-up','1O',150,null,'Project Document Organization (Materials Received During Proposal Phase from Owner/Client)','PM, APM, Other'),
('dt-pm-1p','Project Management','Start-up','1P',160,null,'Make Project Active to Allow Access & Hours Reporting for Team Members','PM, APM, Other'),
('dt-pm-1q','Project Management','Start-up','1Q',170,null,'PM Edits the relevant Project Tracker Checklist Items (make items N/A)','PM, APM, Other'),
('dt-pm-1r','Project Management','Start-up','1R',180,null,'Quality Assurance Check of the "Module #2, Inception Tasks" (i.e., Are We Ready to Start The Job or Not???)','PM, APM, Other'),
('dt-pm-1s','Project Management','Start-up','1S',190,null,'Verified by OD Sign-Off! (job may now start and advance to Module #3)"Internal NTP"','PM, APM, Other'),
('dt-m-1a','Mechanical','SD','1A',10,'Project Understanding /Design Criteria/Q-List','Prepare Questions List specific to the Project and meet with the Client/Architect to obtain answers.','Lead Engineer'),
('dt-m-1b','Mechanical','SD','1B',20,'Code Review','Identify and review the building codes appropriate for the type and location of the project to identify and document requirements that will impact the system design. Specific attention should be given to code requirements that will impact the architectural design (such as shafts, fire ratings, etc.) and owner operation (such as chemical storage, fume hoods, special occupancies and processes, etc.).','Lead Engineer'),
('dt-m-1c','Mechanical','SD','1C',30,'Existing Conditions Investigation','For renovation projects, obtain copies of existing system “As Built” drawings and visit the site to confirm, photograph, and document existing conditions. Identify existing available utilities for project use.','Project Manager, SAI Project, Lead Engineer'),
('dt-m-1d','Mechanical','SD','1D',40,'Preliminary Load Calculations','Perform preliminary heating, cooling and airflow load calculations (block load) to allow preliminary sizing of main equipment. Perform calculations using TRANE Trace 700 program. Prepare HVAC temperature control zoning plan with considerations for terminal units and/or equipment locations. Review load calculations with Director of Mechanical Engineering or Mechanical Group Leader.','Lead Engineer, SME Engineer'),
('dt-m-1e','Mechanical','SD','1E',50,'System Selection/System Description','Prepare Basis of Design (BOD) and submit to the Architect/ Owner for review and sign-off. Perform these prior to beginning engineering design. BOD document should include code analysis, weather data, room design criteria, proposed system types and their level of quality, major HVAC equipment locations / quantities / capacities and redundancies, vertical and horizontal distribution concept for main ductwork and piping, and the basic control strategies for each system. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-1f','Mechanical','SD','1F',60,'Preliminary Main Air Handling Equipment Selection','Perform preliminary selection of major air handling equipment (supply, return, exhaust, DOAS) based on preliminary block load/ventilation air calculations (as described in Par. 1D). Review with Director of Mechanical Engineering or designated QA/QC Engineer. The purpose of this is to ensure spatial fit in mechanical spaces','Lead Engineer'),
('dt-m-1g','Mechanical','SD','1G',70,'Preliminary Main Cooling/Heating Equipment Selection','Perform preliminary selection of major cooling/heating equipment (chillers, cooling towers, boilers, heat exchangers, pumps, etc.) based on preliminary load calculations. Review with Director of Mechanical Engineering or designated QA/QC Engineer. The purpose is to ensure spatial fit.','Lead Engineer'),
('dt-m-1h','Mechanical','SD','1H',80,'Space Allocation','Determine preliminary sizes, heights and locations of major equipment rooms, shafts and ceiling plenums for coordination with architectural/structural design. This would typically include general equipment arrangement sketches with equipment block layouts. Review with Director of Mechanical Engineering or designated QA/QC Engineer. Develop large scale drawings; include major equipment from other disciplines.','Lead Engineer'),
('dt-m-1i','Mechanical','SD','1I',90,'MEP Coordination','Coordinate HVAC requirements with Plumbing and Electrical for the major equipment and provide input for additional smaller equipment requirements (pumps, fan-powered VAV boxes, electric heat, etc.) that will be required. Use the electrical coordination schedule to provide information to the electrical department.','Lead Engineer'),
('dt-m-1j','Mechanical','SD','1J',100,'Specifications','Develop T.O.C. for Division 23 specifications from the SETTY master specifications (unless required to use project specific specs.). Specifications T.O.C. should be edited to be specific to the project','Lead Engineer'),
('dt-m-1k','Mechanical','SD','1K',110,'Project Design Manual','Prepare mechanical systems narrative and review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-1l','Mechanical','SD','1L',120,'QA/QC','Perform quality control review of documents prior to issue. Follow the QC review procedures and submit the appropriate QC checklist','QA/QC Engineer'),
('dt-m-2a','Mechanical','DD','2A',130,'Schematic Design Review','Review the Schematic Design Documents and confirm that all information and assumptions are still correct. Update information as required.','Lead Engineer, Project Manager'),
('dt-m-2b','Mechanical','DD','2B',140,'“Cartoon Set”','Generate a “Cartoon Set” of drawings on 11”x17” sheets. Include plans consistent with architectural backgrounds and other disciplines (i.e. large scale partial plans). Label drawing titles consistent with information on them','Lead Engineer'),
('dt-m-2c','Mechanical','DD','2C',150,'Load Calculations','Perform space heating and cooling load calculations based on updated information and any project program or space revisions. At this point in the project, the architect should have building floor plans, exterior elevations and envelope component construction information (“R” and “U” values) developed sufficiently to perform a computer heat loss/gain calculation. Review with Director of Mechanical Engineering or Mechanical Group Leader','Lead Engineer'),
('dt-m-2d','Mechanical','DD','2D',160,'System Selection/System Description','Update BOD as needed and review with Director of Mechanical Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-m-2e','Mechanical','DD','2E',170,'Engineering Air Flow Diagrams','Develop or confirm and modify supply, return and exhaust air flow diagrams based on updated load calculations, or any project program or space revisions. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-2f','Mechanical','DD','2F',180,'Engineering Fluid Flow Diagrams','Develop or confirm and modify chilled water, condenser water, hot water and steam flow diagrams based on updated load calculations, or any project program or space revisions. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-2g','Mechanical','DD','2G',190,'Main Air Handling Equipment Selection','Confirm and modify selection of major air handling equipment (supply, return and exhaust) based on updated load calculations and flow diagrams. Fill out main Air Handling equipment schedules on Mechanical Schedule Drawing (s).Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-2h','Mechanical','DD','2H',200,'Main Cooling/Heating Equipment Selection','Confirm and modify selection of major cooling/heating equipment (chillers, cooling towers, boilers, heat exchangers, pumps, etc.) based on updated load calculations and flow diagrams. Fill out main cooling and heating schedules on Mechanical Schedule Drawing (s). Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-2i','Mechanical','DD','2I',210,'Equipment Room/Shaft/Ceiling Plenum SpaceDevelopment','Develop large scale plans (usually 1/4”) of main equipment rooms, shafts and ceiling plenum space to sufficient detail to confirm all equipment will fit and services (piping, ductwork, etc.) will work. Include major equipment from other disciplines. It may be necessary to cut sections for complicated areas, but sections should only be developed to sufficient detail to confirm equipment and systems will fit. DO NOT DEVELOP CD LEVEL SECTIONS AT THIS POINT. Equipment room plans should also only be developed to sufficient detail to confirm space requirements and clearances. This should typically consist of general equipment “block” layouts and main duct and pipe run distribution. Perform clash detection for large mains in congested areas to confirm they fit.','Lead Engineer'),
('dt-m-2j','Mechanical','DD','2J',220,'Floor Plan Development','Develop plans of floor distribution to show typical distribution and zoning concepts, and to confirm ductwork, piping and terminal equipment will fit and is coordinated with architecture and other trades. Typically this would consist of the following: main supply, return and exhaust duct routing and sizing; duct distribution (w/o sizes) developed for typical zones (office, conference room, lab, prep area, etc.) and not for every individual zone; main piping routing and sizes; locations of major equipment.','Lead Engineer, SME Engineer'),
('dt-m-2k','Mechanical','DD','2K',230,'Equipment Details','Develop equipment detail drawings to indicate major equipment installation requirements specific to project. Do not put extraneous details on drawings that are not applicable to the project. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-2l','Mechanical','DD','2L',240,'Controls','Develop equipment control drawings to sufficient detail to indicate the sequences for major equipment (chillers, boilers, AHUs, DOAS, central system Exhaust Fans, main pumps, heat exchangers, etc.). Also develop sequences for most common zones (office, conference room, cafeteria, classroom, gym, typical lab, prep area, animal room, etc.).','Lead Engineer, SME Engineer'),
('dt-m-2m','Mechanical','DD','2M',250,'Coordination','Coordinate HVAC requirements with Plumbing and Electrical for all equipment. Coordinate HVAC requirements for equipment rooms, shafts, plenums, etc. with architectural and structural design. Include main piping runs with support spacing requirements, weights, and anchor loads and locations. Generate large scale drawing for all major mechanical/Electrical areas. Develop preliminary equipment list with requirements and types of electrical power and Plumbing connections','Lead Engineer'),
('dt-m-2n','Mechanical','DD','2N',260,'Specifications','Develop progress specifications from the SETTY master specifications (unless required to use project specific specs.) to sufficient detail to indicate material, equipment and requirements specific to the project. Specifications should be the start of the final project specifications and be edited to be specific to the project','Lead Engineer, SME Engineer'),
('dt-m-2o','Mechanical','DD','2O',270,'Project Design Manual','Update mechanical systems narrative and review with Director of Mechanical Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-m-2p','Mechanical','DD','2P',280,'QA/QC','Perform quality control review of documents prior to issue. Follow the SETTY QC review procedures and submit the appropriate QC checklist','QA/QC Engineer'),
('dt-m-3a','Mechanical','CD','3A',290,'Design Development Review','Review the Design Development Documents and confirm that all information and assumptions are still correct. Update information as required','Lead Engineer, Project Manager'),
('dt-m-3b','Mechanical','CD','3B',300,'Load Calculations','Confirm and finalize heating and cooling load calculations based on updated information and any project program or space revisions. Review with Director of Mechanical Engineering or Mechanical Group Leader','Lead Engineer, SME Engineer'),
('dt-m-3c','Mechanical','CD','3C',310,'System Selection/System Description','Update BOD as needed. Include all changes that may have occurred after DD submission. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-3d','Mechanical','CD','3D',320,'Engineering Air Flow Diagrams','Confirm and finalize supply, return and exhaust air flow diagrams based on updated load calculations, or any project program or space revisions. Prepare building air balance calculation table showing balance between building air systems total supply, return, exhaust, and make up air quantities. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-3e','Mechanical','CD','3E',330,'Engineering Fluid Flow Diagrams','Confirm and finalize chilled water, condenser water, hot water and steam flow diagrams based on updated load calculations, or any project program or space revisions. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-3f','Mechanical','CD','3F',340,'Main Air Handling Equipment Selection','Confirm and finalize selection of major air handling equipment (supply, return and exhaust) based on updated load calculations and flow diagrams. Review with Director of Mechanical Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-m-3g','Mechanical','CD','3G',350,'Main Cooling/Heating Equipment Selection','Confirm and finalize selection of major cooling/heating equipment (chillers, cooling towers, boilers, heat exchangers, etc.) based on updated load calculations and flow diagrams. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-m-3h','Mechanical','CD','3H',360,'Equipment Room/Shaft Development','Finalize plan development of main mechanical equipment rooms and shafts to show all equipment with associated ductwork and piping connections etc. in a fully coordinated plan. Develop sections at appropriate locations to show specific coordination requirements of HVAC system. Perform clash detection at each mechanical room to confirm that no duct/pipe/equipment conflicts exist and all recommended and code required equipment clearances are met.','Lead Engineer'),
('dt-m-3i','Mechanical','CD','3I',370,'Floor Plan Development','Finalize development of floor distribution plans to show all ductwork, piping and terminal equipment in a fully coordinated plan. Typically this would consist of the following: all main supply, return and exhaust duct routing and sizes; all terminal equipment developed and sized for all zones with distribution ductwork and; all main and branch piping routing and sizes (double line for 2” and larger only where necessary, single line for all other piping); locations of all equipment drawn to scale with required clearances and correct connection points for ductwork and piping.','Lead Engineer, SME Engineer'),
('dt-m-3j','Mechanical','CD','3J',380,'Water Systems Equipment','Finalize selections of equipment for water systems forscheduling. Perform pump head calculations, expansion calculations and other calculations necessary for selection of pumps, expansion tanks, relief valves, pipe expansion loops/joints/anchors/guides, tanks, air separators, chemical treatment, control valves, etc.','Lead Engineer'),
('dt-m-3k','Mechanical','CD','3K',390,'Steam Systems Equipment','Finalize selections of equipment for steam systems for scheduling. Perform calculations necessary for selection of PRVs, flash tanks, relief valves, condensate receivers and pumps, pipe expansion loops/joints/anchors/guides, de-aerators, chemical treatment, control valves, etc.','Lead Engineer'),
('dt-m-3l','Mechanical','CD','3L',400,'Terminal Equipment','Finalize selections of terminal equipment for scheduling. Perform calculations necessary for selection of supply and exhaust air terminal boxes, reheat coils, cabinet and unit heaters, hydronic radiation, fan coil units and other ancillary terminal equipment','Lead Engineer'),
('dt-m-3m','Mechanical','CD','3M',410,'Fuel Systems Equipment','Finalize selections of equipment for fuel systems serving generators or boilers. Perform calculations necessary for selection of transfer pumps, main storage tanks, day tanks, fuel piping systems, exhaust and venting, combustion and ventilation air, etc.','Lead Engineer'),
('dt-m-3n','Mechanical','CD','3N',420,'Equipment Schedules','Finalize development of mechanical equipment schedule drawings for all equipment. Confirm that all equipment shown on the floor plans are scheduled','Lead Engineer'),
('dt-m-3o','Mechanical','CD','3O',430,'Equipment Details','Finalize development of equipment detail drawings specific to project. Do not show extraneous details on drawings that are not applicable to the project. Confirm that all equipment shown on the floor plans and scheduled have the appropriate installation, piping or ductwork details.','Lead Engineer, SME Engineer'),
('dt-m-3p','Mechanical','CD','3P',440,'Controls','Finalize development of all equipment control drawings. Confirm that sequences are included for all systems shown on the floor plans and scheduled, and for all required room zone sequences. Use typical sequences wherever possible','Lead Engineer'),
('dt-m-3q','Mechanical','CD','3Q',450,'Specifications','Verify whether any new equipment was added to the project after DD submission that was not included in the specifications. Update TOC and finalize Division 23 specifications edits.','Lead Engineer'),
('dt-m-3r','Mechanical','CD','3R',460,'Coordination','Finalize the coordination of HVAC requirements with Plumbing and Electrical for all equipment. Finalize the coordination of HVAC requirements for equipment rooms, shafts, plenums, etc. with architectural and structural design','Lead Engineer'),
('dt-m-3s','Mechanical','CD','3S',470,'Final Project Design Manual','Update systems narrative as needed and review with Director of Mechanical Engineering or designated QA/QC Engineer. Prepare “Final” project design manual with executive summary of mechanical systems','Lead Engineer'),
('dt-m-3t','Mechanical','CD','3T',480,'QA/QC','Perform quality control review of documents prior to issue. Follow SETTY’s QC review procedures and submit the appropriate QC checklist. Run clash detection for all Revit projects and coordinate until clash free.','QA/QC Engineer'),
('dt-m-4a','Mechanical','CA','4A',490,null,'Review Shop Drawings','Lead Engineer'),
('dt-m-4b','Mechanical','CA','4B',500,null,'Answer RFIs','Lead Engineer'),
('dt-m-4c','Mechanical','CA','4C',510,null,'Issue bulletins / AESIs as required.','Lead Engineer'),
('dt-m-4d','Mechanical','CA','4D',520,null,'Perform project construction site visits based on the quantity and frequency of site visits indicated in our proposal. Prepare site visit reports as necessary and distribute to the Architect/Client.','Lead Engineer'),
('dt-m-4e','Mechanical','CA','4E',530,null,'Provide one final punch list (or as many as contract may require in case of Phased Construction).','Lead Engineer'),
('dt-e-1a','Electrical','SD','1A',10,'Project Understanding /Design Criteria/Q-List','Prepare Questions List specific to the Project and meet with the Client/Architect to obtain answers.','Lead Engineer'),
('dt-e-1b','Electrical','SD','1B',20,'Code Review','Identify and review the building codes appropriate for the type and location of the project to identify and document requirements that will impact the system design. Specific attention should be given to code requirements that will impact the architectural design (such as shafts, fire ratings, etc.) and owner operation (such as chemical storage, fume hoods, special occupancies and processes, etc.).','Lead Engineer'),
('dt-e-1c','Electrical','SD','1C',30,'Existing Conditions Investigation','For renovation projects, obtain copies of existing system “As Built” drawings and visit the site to confirm, photograph, and document existing conditions. Identify existing available utilities for project use.','Project Manager, SAI Project, Lead Engineer'),
('dt-e-1d','Electrical','SD','1D',40,'Preliminary Load Calculations','Perform preliminary service load calculations to allow preliminary sizing of main equipment. Perform calculations using the electrical standard calculation template for normal service and Vendor software program for emergency/standby generator. Prepare power riser diagram showing only main normal and emergency power panels, and branch panels that will be needed for equipment locations. Review load calculations with Director of Electrical Engineering.','Lead Engineer, SME Engineer'),
('dt-e-1e','Electrical','SD','1E',50,'System Selection/System Description','Prepare Basis of Design (BOD) and submit to the Architect/ Owner for review and sign-off. Perform these prior to beginning engineering design. BOD document should include all applicable items stipulated on the submittal requirements for construction documents phase. Review with Director of Electrical Engineering','Lead Engineer'),
('dt-e-1f','Electrical','SD','1F',60,'Space Allocation','Determine preliminary sizes, heights and locations of Main electrical & emergency rooms, electrical room/closets, and chase for coordination with architectural/structural design. This would typically include general equipment arrangement sketches with equipment block layouts. Review with Director of Electrical Engineering. Develop large scale drawings for all electrical rooms. Refine layouts as described in DD submission','Lead Engineer'),
('dt-e-1g','Electrical','SD','1G',70,'MEP Coordination','Coordinate HVAC and Plumbing requirements for the major equipment and request cut sheets if available. Provide proposed voltage requirements to Mech & Plumbing department','Lead Engineer, SME Engineer'),
('dt-e-1h','Electrical','SD','1H',80,'Specifications','Develop T.O.C. for Divisions 26 & 28 Specifications (as required by contract) from the SETTY master specifications Conrad’s Edited Version (unless required to use project specific specs.). Specifications T.O.C. should be edited to be specific to the project.','Lead Engineer'),
('dt-e-1i','Electrical','SD','1I',90,'Project Design Manual','Prepare Electrical systems narrative and review with Director of Electrical Engineering.','Lead Engineer'),
('dt-e-1j','Electrical','SD','1J',100,'QA/QC','Perform quality control review of documents prior to issue. Follow the QC review procedures and submit the appropriate QC checklist.','QA/QC Engineer'),
('dt-e-2a','Electrical','DD','2A',110,'Schematic Design Review','Review the Schematic Design Documents and confirm that all information and assumptions are still correct. Update information as required','Lead Engineer'),
('dt-e-2b','Electrical','DD','2B',120,'Load Letter','Submit load letter application to power company as early as you can and save all information you submit to the power company in the project folder. Save all power company related correspondence, meeting minutes, e-mails etc. Review with Director of Electrical Engineering','Lead Engineer'),
('dt-e-2c','Electrical','DD','2C',130,'Load Calculations','Perform service load calculations based on updated information and any project program or space revisions. Review with Director of Electrical Engineering.','Lead Engineer'),
('dt-e-2d','Electrical','DD','2D',140,'System Selection/System Description','Update BOD as needed and review with Director of Electrical Engineering','Lead Engineer'),
('dt-e-2e','Electrical','DD','2E',150,'Major Electrical distribution Equipment Selection','Confirm and modify selection of major electrical distribution equipment (switchgear/switchboard, distribution panel, MCC, generator, UPS, Load Banks, etc.) based on updated load calculations. Review with Director of Electrical Engineering','Lead Engineer'),
('dt-e-2f','Electrical','DD','2F',160,'Electrical/Closet/Shaft Space Development','Develop large scale plans (usually 1/4”) of main electrical rooms, chase to sufficient detail to confirm all equipment will fit and meet the required code clearances. Include major equipment from other disciplines if located within that room. It may be necessary to cut sections for complicated areas, but sections should only be developed to sufficient detail to confirm equipment and systems will fit. DO NOT DEVELOP CD LEVEL SECTIONS AT THIS POINT. Electrical room plans should also only be developed to sufficient detail to confirm space requirements and clearances. This should typically consist of general equipment “block” layouts and feeders/conduit run distribution','Lead Engineer'),
('dt-e-2g','Electrical','DD','2G',170,'Floor Plan Development','Develop plans as stipulated in the submittal requirements for construction documents phase','Lead Engineer, SME Engineer'),
('dt-e-2h','Electrical','DD','2H',180,'Coordination','Coordinate HVAC, Plumbing and other consultant requirements for all equipment. Coordinate electrical requirements for equipment rooms, chase, conduits runs, etc. with architectural and structural design. Include feeders/conduit runs with support spacing requirements, equipment weights, and anchor loads and locations. Develop preliminary equipment list with required and types of electrical power connections','Lead Engineer, SME Engineer'),
('dt-e-2i','Electrical','DD','2I',190,'Specifications','Develop progress Full Length specifications from the SETTY master specifications Conrad’s Edited Version (unless required to use project specific specs.) to sufficient detail to indicate material, equipment and requirements specific to the project. Specifications should be the start of the final project specifications and be edited to be specific to the project','Lead Engineer'),
('dt-e-2j','Electrical','DD','2J',200,'Project Design Manual','Update electrical systems narrative and review with Director of Electrical Engineering','Lead Engineer'),
('dt-e-2k','Electrical','DD','2K',210,'QA/QC','Perform quality control review of documents prior to issue. Follow the SETTY QC review procedures and submit the appropriate QC checklist','QA/QC Engineer'),
('dt-e-3a','Electrical','CD','3A',220,'Design Development Review','Review the Design Development Documents and confirm that all information and assumptions are still correct. Update information as required','Lead Engineer'),
('dt-e-3b','Electrical','CD','3B',230,'Load Calculations','Confirm and finalize load calculations based on updated information and any project program or space revisions. Review with Director of Electrical Engineering.','Lead Engineer'),
('dt-e-3c','Electrical','CD','3C',240,'System Selection/System Description','Update BOD as needed. Include all changes that may have occurred after DD submission. Review with Director of Electrical Engineering.','Lead Engineer'),
('dt-e-3d','Electrical','CD','3D',250,'Major Electrical distribution Equipment Selection','Confirm and finalize selection of major electrical distribution equipment (switchgear/switchboard, distribution panel, MCC, generator, UPS, Load Banks, etc.) based on updated load calculations. Review with Director of Electrical Engineering.','Lead Engineer'),
('dt-e-3e','Electrical','CD','3E',260,'Electrical/Closet/Shaft Space Development','Finalize plan development of main electrical rooms in a fully coordinated plan. Develop sections at appropriate locations to show specific coordination requirements of electrical distribution system. Confirm all recommended and code required equipment clearances are met','Lead Engineer'),
('dt-e-3f','Electrical','CD','3F',270,'Floor Plan Development','Finalize development of floor plans as stipulated in the submittal requirements for the construction documents phase.','Lead Engineer, SME Engineer'),
('dt-e-3g','Electrical','CD','3G',280,'Specifications','Verify whether any new equipment was added to the project after DD submission that was not included in the specifications. Update TOC and finalize Division 26 & 28 specifications edits.','Lead Engineer'),
('dt-e-3h','Electrical','CD','3H',290,'Coordination','Finalize the coordination with HVAC & plumbing, and other consultant requirements for all equipment. Finalize the coordination of electrical requirements for equipment rooms, chase, etc. with architectural and structural design.','Lead Engineer, SME Engineer'),
('dt-e-3i','Electrical','CD','3I',300,'Final Project Design Manual','Update systems narrative as needed and review with Director of Electrical Engineering. Prepare “Final” project design manual with executive summary of electrical systems for record and distribution to Client.','Lead Engineer'),
('dt-e-3j','Electrical','CD','3J',310,'QA/QC','Perform quality control review of documents prior to issue. Follow SETTY’s QC review procedures and submit the appropriate QC checklist','QA/QC Engineer'),
('dt-e-4a','Electrical','CA','4A',320,null,'Review Shop Drawings','Lead Engineer'),
('dt-e-4b','Electrical','CA','4B',330,null,'Answer RFIs','Lead Engineer'),
('dt-e-4c','Electrical','CA','4C',340,null,'Issue bulletins / AESIs as required.','Lead Engineer'),
('dt-e-4d','Electrical','CA','4D',350,null,'Perform project construction site visits based on the quantity and frequency of site visits indicated in our proposal. Prepare site visit reports as necessary and distribute to the Architect/Client.','Lead Engineer'),
('dt-e-4e','Electrical','CA','4E',360,null,'Provide one final punch list (or as many as contract may require in case of Phased Construction).','Lead Engineer'),
('dt-p-1a','Plumbing','SD','1A',10,'Project Understanding','Participate in meetings to define project scope. Meet with PM and/or Architect to develop a project understanding, and have any questions answered. Participate in site visits.','Lead Engineer'),
('dt-p-1b','Plumbing','SD','1B',20,'Code Review','Review codes appropriate for the type and location of the project. Identify and document all requirements that will impact the system design','Lead Engineer'),
('dt-p-1c','Plumbing','SD','1C',30,'Existing Conditions Investigation','For renovation projects, obtain copies of existing system plans or “As Built” drawings (where available) and visit site to confirm, photograph and document existing conditions. Obtain/develop a list of available utilities including capacity for project use','Lead Engineer'),
('dt-p-1d','Plumbing','SD','1D',40,'Preliminary Load Calculations','Perform load calculations to allow preliminary sizing of main equipment.
- Biological wastes
- Domestic and fire services
- Storm water
- Sanitary waste
- Natural gas
- Hot water
- Chemical wastes
- RO water','Lead Engineer'),
('dt-p-1e','Plumbing','SD','1E',50,'Preliminary Size Calculations','Preliminary size utility runouts. Prepare load letters to utility companies (if required). Review load calculations results with Director of Plumbing Engineering or Plumbing Team Leader','Lead Engineer'),
('dt-p-1f','Plumbing','SD','1F',60,'Block Layout of Equipment Rooms','Prepare block layouts of equipment spaces, coordination of space requirements with architect and our trades','Lead Engineer'),
('dt-p-1g','Plumbing','SD','1G',70,'System Description','Prepare system narrative description and submit to the Architect/Owner for review and sign-off. Perform these prior to beginning engineering design. Narrative description should include applicable codes, industry standards, design criteria, type of proposed system (including alternatives if applicable), equipment locations/ quantities/ capacities. Indicate redundancy for the major plumbing equipment where applicable. Prepare load tables. Review with Director of Plumbing Engineering','Lead Engineer'),
('dt-p-1h','Plumbing','SD','1H',80,'Contact Utility Companies','Contact utility companies (Gas, Water, Wastewater, etc.). Request a water flow test report. Request a water sample be analyzed','Lead Engineer'),
('dt-p-1i','Plumbing','SD','1I',90,'QA/QC','Perform quality control review of documents prior to issue.','QA/QC Engineer'),
('dt-p-2a','Plumbing','DD','2A',100,'Schematic Design Review','Review the Schematic Design Documents and confirm that all information and assumptions are still correct. Update information as required. Incorporate Owner/Architect comments in the schematic design package. Re-issue questions list to the owner/architect if the information in the document has been updated.','Lead Engineer, Project Manager'),
('dt-p-2b','Plumbing','DD','2B',110,'Load Calculations','Update load calculations based on actual program information. Review with Director of Mechanical Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-p-2c','Plumbing','DD','2C',120,'System Description','Update system description narrative','Lead Engineer'),
('dt-p-2d','Plumbing','DD','2D',130,'Flow Diagrams','Develop flow diagrams for all piped services, except storm, waste and vent. Review with Director of Plumbing Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-p-2e','Plumbing','DD','2E',140,'Equipment Selection','Select major equipment based on updated load calculations and flow diagrams. Review selections with Director of Plumbing Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-p-2f','Plumbing','DD','2F',150,'Detailed Floor Plans','Develop block plans of main equipment rooms, details of shafts and congested areas to confirm all equipment will fit and services (piping, ductwork, etc.) will work. Cut sections for complicated areas as necessary. Coordinate with structure and other trades. If RODI or WFI systems are needed for the project, coordinate location and size of a dedicated room with the architect. Where possible develop dedicated pipe shafts away from HVAC shafts to minimize coordination effort. Review with Director of Plumbing Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-p-2g','Plumbing','DD','2G',160,'Floor Plan Development','Develop plans of floor distribution to sufficient detail and confirm that piping and terminal equipment will fit. Coordinate with architecture and other trades. Typically this would consist of the following:
a. Location of small (secondary) equipment.
b. Main pipe rack(s) routing (w/o sizes). Show all sizes on flow diagrams.
Pipe distribution (w/o sizes) developed for typical zones (lab, office, prep area, etc.) and not for every individual zone.','Lead Engineer'),
('dt-p-2h','Plumbing','DD','2H',170,'Coordination','Coordinate Plumbing equipment requirements with HVAC and Electrical disciplines for all equipment. Coordinate main piping runs locations and elevation with support spacing requirements and anchor loads with corresponding locations. In laboratory buildings develop piping installation “layers” and coordinate their routing with other disciplines','Lead Engineer'),
('dt-p-2i','Plumbing','DD','2I',180,'Specifications','Develop progress specifications from Setty master specifications (unless required to use project specific specs.) to sufficient detail to indicate material, equipment and requirements specific to the project. Specifications should be the start of the final project specifications and be edited to be specific to the project','Lead Engineer'),
('dt-p-2j','Plumbing','DD','2J',190,'QA/QC','Perform quality control review of documents prior to issue','QA/QC Engineer'),
('dt-p-3a','Plumbing','CD','3A',200,'Design Development Review','Review the Design Development Documents and confirm that all information and assumptions are still correct. Update information as required. Get sign off from Client / Architect on design schemes to be documented','Lead Engineer, Project Manager'),
('dt-p-3b','Plumbing','CD','3B',210,'Load Calculations','Finalize load calculations based on updated information and any project program or space revisions. Review with Director of Plumbing Engineering or designated QA/QC Engineer.','Lead Engineer, SME Engineer, Project Manager'),
('dt-p-3c','Plumbing','CD','3C',220,'Engineering Gaseous Flow Diagrams','Confirm and finalize gas flow diagrams based on updated load calculations, or any project program or space revisions. Floor distribution or PID distribution is OPTIONAL. Review with Director of Plumbing Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-p-3d','Plumbing','CD','3D',230,'Engineering Fluid Flow Diagrams','Confirm and finalize fluid flow diagrams based on updated load calculations, or any project program or space revisions. Review with Director of Plumbing Engineering or designated QA/QC Engineer','Lead Engineer'),
('dt-p-3e','Plumbing','CD','3E',240,'Equipment Selection','Confirm and finalize all equipment selection and scheduling based on updated load calculations and flow diagrams. Review with Director of Plumbing Engineering or designated QA/QC Engineer.','Lead Engineer'),
('dt-p-3f','Plumbing','CD','3F',250,'Equipment Room/Shaft Development','Finalize development of plans of main equipment rooms and shafts to show all equipment, piping, ductwork, etc. in a fully coordinated plan. Develop sections at appropriate locations as needed','Lead Engineer'),
('dt-p-3g','Plumbing','CD','3G',260,'Floor Plan Development','Finalize development of plans of floor distribution to show all piping and terminal equipment in a fully coordinated plan. Typically this would consist of the following:
- Location and accurate representation of all major equipment.
- Location and accurate representation of smaller (secondary) equipment.
- Main pipe rack(s) routing.
- Pipe distribution and sizes developed for all terminal equipment.
- Pipe distribution and sizes developed for all areas of the building','Lead Engineer'),
('dt-p-3h','Plumbing','CD','3H',270,'Terminal Equipment','Finalize selections of terminal equipment for scheduling','Lead Engineer'),
('dt-p-3i','Plumbing','CD','3I',280,'Equipment Schedules','Develop equipment schedule drawings for all equipment. Confirm that all equipment shown on the floor plans has been scheduled','Lead Engineer, SME Engineer, Project Manager'),
('dt-p-3j','Plumbing','CD','3J',290,'Equipment Details','Finalize development of equipment detail drawings specific to the project.','Lead Engineer'),
('dt-p-3k','Plumbing','CD','3K',300,'Control Drawings and Details (where required)','Develop equipment control drawings to sufficient detail to indicate the sequences for major equipment (wastewater ejectors, pumps, special waste systems (kill system etc..), booster systems, heat exchangers, etc..','Lead Engineer'),
('dt-p-3l','Plumbing','CD','3L',310,'Coordination','Finalize the coordination of plumbing requirements with HVAC and Electrical for all equipment. Finalize the coordination of plumbing requirements for equipment rooms, shafts, plenums, etc. with architectural and structural disciplines design','Lead Engineer'),
('dt-p-3m','Plumbing','CD','3M',320,'Specifications','Finalize the development of the Short Form Division 22 specifications.','Lead Engineer'),
('dt-p-3n','Plumbing','CD','3N',330,'Final Project Design Manual','Update systems narrative as needed and review with Director of Plumbing Engineering or designated QA/QC Engineer. Prepare “Final” project design manual with executive summary of all plumbing systems.','Lead Engineer'),
('dt-p-3o','Plumbing','CD','3O',340,'QA/QC','Perform quality control review of documents prior to issue.','QA/QC Engineer'),
('dt-p-4a','Plumbing','CA','4A',350,'Shop Drawings','Review Shop Drawings','Lead Engineer'),
('dt-p-4b','Plumbing','CA','4B',360,'RFI','Answer RFIs','Lead Engineer'),
('dt-p-4c','Plumbing','CA','4C',370,'Site Visits','Perform limited project construction site visits; prepare plumbing punch list at the completion of the project construction with all observed deficiencies listed. Submit punch list to the Architect/ Owner for review/records','Lead Engineer'),
('dt-p-4d','Plumbing','CA','4D',380,'Punchlist','Provide one punchlist.','Lead Engineer'),
('dt-fp-1a','Fire Protection','SD','1A',10,'Project Start-up','Request a NFPA 291 compliant hydrant flow test
Verify project size and scope with project manager and architect.
Verify type of design (Performance spec vs. full layout).
Determine what sprinkler/standpipe systems are required for the work being performed.
Identify specialty areas in the building including but not limited to: warehouses, areas prone to freezing, sensitive areas requiring pre-action or clean agent systems, combustible structure, and unique or complex architectural features.','SAI Project, Lead Engineer'),
('dt-fp-1b','Fire Protection','SD','1B',20,'QC Kickoff','Have project kickoff meeting with QC engineer and project PM.','SAI Project, Lead Engineer, Project Manager'),
('dt-fp-1c','Fire Protection','SD','1C',30,'Site Visit','Perform site visit for existing systems, locating and noting the condition of the following at a minimum-
Existing fire protection systems in the scope of work area.
Water supply and backflow preventer.
Nearby hydrants.
Fire Department Connections.
Fire pump and related components.
Standpipes.
All relevant zone control assemblies.','SAI Project, Lead Engineer'),
('dt-fp-1d','Fire Protection','SD','1D',40,'Initial Hydraulics','Perform hydraulic estimate calculation to determine adequacy of water supply.
Size fire pump if required.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-1e','Fire Protection','SD','1E',50,'Narratives','Write narratives as required for project requirements including at a minimum-
Description of fire protection scope of work.
Description of fire pump, including capacity, if required.
Description of backflow preventer and location.
Condition of existing equipment','SAI Project, Lead Engineer'),
('dt-fp-1f','Fire Protection','SD','1F',60,'Initial Modeling','Layout backflow preventer and water supply. Coordinate location with architect and civil.
Layout fire pump room if required.
Model standpipes.
Model all sprinkler FCVAs.
Estimate system static pressure at each hose valve elevation.
Detail all major equipment and piping.
Coordinate with other MEP disciplines and other consultants as relevant for general arrangement of utilities in corridors.
Schedule all major equipment.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-1g','Fire Protection','SD','1G',70,'QA/QC','Perform quality control review of documents prior to issue.','QA/QC Engineer'),
('dt-fp-2a','Fire Protection','DD','2A',80,'Schematic Design Review','Verify flow test is still recent to within a year. Request updated flow test if not recent.
Verify project size and scope remain unchanged.
Verify all assumptions and project information remain unchanged.','SAI Project, Lead Engineer'),
('dt-fp-2b','Fire Protection','DD','2B',90,'Civil Coordination','Determine fire department connection location with civil and architecture. Verify a hydrant is within 100’.
Coordinate water supply entry location and invert with civil.
Determine acceptable drainage discharge locations, avoiding damage to landscaping or grading.
Determine test header locations, including method of drainage from test headers.','SAI Project, Lead Engineer'),
('dt-fp-2c','Fire Protection','DD','2C',100,'Arch Coordination','Verify fire pump room adequacy, including fire department access.
Determine any specialty ceilings or skylights requiring detailing and/or notation for sprinkler installation.
Verify standpipes do not obstruct stairwell egress.
Coordinate standpipe hose valve locations, including those required to meet travel distance requirements.
Determine desired finishes for sprinklers and paint requirements for exposed piping.','SAI Project, Lead Engineer'),
('dt-fp-2d','Fire Protection','DD','2D',110,'Fire Alarm Coordination','Verify location and mounting of exterior water flow alarm.
Send coordination pdf indicating each device requiring fire alarm interface.
Coordinate interface of any fire suppression releasing panels.','SAI Project, Lead Engineer'),
('dt-fp-2e','Fire Protection','DD','2E',120,'Update Narratives','Update narratives including any changes in equipment, specialty coordination items, location of FDC and test headers, drainage arrangement, specialty systems, or scope.','SAI Project'),
('dt-fp-2f','Fire Protection','DD','2F',130,'Drawing Development','Initial full sprinkler and standpipe layout.
Verify requirements for pressure regulating devices.
Details for any specialty sprinkler arrangements.
Verify relevance and compliance with in-building design of each detail.
Perform initial clash detection against other MEP disciplines, telecom, and structural. Fix all clashes.
Determine any locations where pipe support directly from structure won’t be possible, or requires specific coordination.
Determine drainage from all FP systems, model all drain piping to building exterior or provided drains though air gap.
Update hydraulic calculations. Use hydraulic calculation software for full design, update estimate calculation for performance specification design.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-2g','Fire Protection','DD','2G',140,'Specification Writing','Edit Division 21 specifications covering all equipment shown on drawings.','SAI Project, Lead Engineer'),
('dt-fp-2h','Fire Protection','DD','2H',150,'QA/QC','Perform quality control review of documents prior to issue.','QA/QC Engineer'),
('dt-fp-3a','Fire Protection','CD','3A',160,'Design Development Review','Verify flow test is still recent to within a year. Request updated flow test if not recent.
Verify project size and scope remain unchanged.
Verify all assumptions and project information remain unchanged.
Get documented sign-off from client / architect that design path is acceptable.','SAI Project, Lead Engineer'),
('dt-fp-3b','Fire Protection','CD','3B',170,'Finalize Drawings','Finalize development of drawings as stipulated in the submittal requirements for the construction documents phase.
Include detailing of any areas requiring specific coordination to meet architectural or constructability requirements.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-3c','Fire Protection','CD','3C',180,'Coordination','Finalize coordination with other MEP trades and other consultants.
Perform final clash detection against other MEP trades and structural.
Confirm ceiling coordination with Architecture, Mechanical, and Electrical.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-3d','Fire Protection','CD','3D',190,'Update Hydraulics','Rerun hydraulic calculations to verify changes in design have not affected water supply adequacy. Update hydraulic tags on drawings.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-3e','Fire Protection','CD','3E',200,'Finalize Specifications','Finalize division 21 specifications. Ensure all devices necessary for the designed system are specified, and no devices not required are included in the specifications.','SAI Project, Lead Engineer'),
('dt-fp-3f','Fire Protection','CD','3F',210,'Finalize Narratives','Update systems narrative as needed and review with QC Engineer. Prepare “final” project design manual with executive summary of fire protection systems.','SAI Project, Lead Engineer'),
('dt-fp-3g','Fire Protection','CD','3G',220,'Owner’s Information Certificate','Fill out NFPA 13 Owner’s Information Certificate and provide alongside drawings and specifications.','SAI Project, Lead Engineer, SME Engineer'),
('dt-fp-3h','Fire Protection','CD','3H',230,'QA/QC','Perform quality control review of documents prior to issue.','QA/QC Engineer')
on conflict (task_id) do nothing;
