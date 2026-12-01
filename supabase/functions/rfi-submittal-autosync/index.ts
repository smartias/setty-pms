// RFI/Submittal auto-sync — scans filed Procore/Forma/Kahua notification emails for
// "In Construction Administration" projects and appends NEW, deduped, slim records.
// DRY-RUN BY DEFAULT (reports only). Pass ?apply=1 to actually write.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const URL_ = Deno.env.get("SUPABASE_URL");
const KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const H = { apikey: KEY, Authorization: "Bearer " + KEY };
const CA_STATUS = "In Construction Administration";
const NOW = () => new Date().toISOString();

const RFI_STATUS = { "New RFI":"Open", "Response to RFI":"Responded", "Status Update on RFI":"Responded", "RFI Closed":"Closed" };
const SUB_STATUS = { "open":"Received", "required":"Received", "closed":"Returned", "void":"Void" };
const SUB_REVISION_STATUS = "Resubmittal Required";

function normDate(s){ if(!s) return ""; const m=s.match(/([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/); if(!m) return ""; const mo=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(m[1].slice(0,3).toLowerCase()); return mo<0?"":`${m[3]}-${String(mo+1).padStart(2,"0")}-${m[2].padStart(2,"0")}`; }
const dayOf = (iso)=> (iso||"").slice(0,10);
function between(body,a,b){ const i=body.indexOf(a); if(i<0) return ""; let j=b.map(x=>{const k=body.indexOf(x,i+a.length); return k<0?Infinity:k;}).reduce((m,x)=>Math.min(m,x),Infinity); return body.slice(i+a.length, j===Infinity?i+a.length+800:j).replace(/\s+\n/g,"\n").trim(); }
function label(body,name){ const re=new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\s*:?\\s*\\n+\\s*([^\\n]+)","i"); const m=body.match(re); return m?m[1].trim():""; }

function parseProcore(email){ const subj=email.subject||"", body=(email.body_text||"").replace(/\r/g,""); if(/overdue RFI/i.test(subj)) return null;
  const sm=subj.match(/(New RFI|Response to RFI|Status Update on RFI|RFI Closed)\s*,?\s*#?(\d+)/i); if(!sm) return null;
  const event=sm[1].replace(/\b\w/g,c=>c.toUpperCase()).replace(/Rfi/g,"RFI"); const titleM=body.match(/RFI\s+\d+:\s*(.+)/)||subj.match(/#\d+,\s*(.+)$/);
  return { extNum:String(+sm[2]), date:email.email_date, event, title:(titleM?titleM[1]:"").trim(), dueDate:normDate(label(body,"Due Date")), askedBy:label(body,"Asked by"), question:between(body,"Question:",["Attachments","Additional Information","Official Responses"]), dateInit:normDate(label(body,"Date Initiated")), recordId:email.record_id, spFolder:email.sp_folder_url||"" }; }

function parseForma(email){ const subj=email.subject||"", body=(email.body_text||"").replace(/\r/g,""); const sm=subj.match(/Submittal\s*#(\d+)/i); if(!sm) return null;
  const isRev=/new revision/i.test(subj); const im=body.match(/item\s*#\d+\s*(?:\(Rev\s*(\d+)\))?\s*(.+)/i); const details=body.slice(Math.max(0,body.indexOf("Item Details")));
  return { extNum:String(+sm[1]), date:email.email_date, isRev, rev:im&&im[1]?+im[1]:0, title:(im?im[2]:"").trim(), specSection:label(details,"Sub Spec Section")||label(details,"Spec Section"), formaStatus:(label(details,"Status")||"").trim(), dueDate:normDate(label(details,"Due Date")), ballInCourt:label(details,"Ball in court"), recordId:email.record_id, spFolder:email.sp_folder_url||"" }; }

function parseKahua(email){ const subj=email.subject||""; if(/weekly summary/i.test(subj)) return null;
  const m=subj.match(/\bRFI\s+(CI\d+|\d+)\s*[-–]\s*(.+?)(?:\s+(opened|created|response received|responded|received|closed|due)\b.*)?$/i);
  if(!m) return null;
  const ev=(m[3]||"").toLowerCase(); const status=/closed/.test(ev)?"Closed":(/respond|response/.test(ev)?"Responded":"Open");
  const raw=m[1]; const kahuaId=/^CI/i.test(raw)?raw.toUpperCase():("CI"+String(+raw).padStart(5,"0"));
  const title=(m[2]||"").trim().slice(0,140); const hm=title.match(/\(RFI#?\s*(\d+)\)/i);
  return { extNum:kahuaId, kahuaId, humanNum:hm?hm[1]:null, status, title, event:ev, date:email.email_date, recordId:email.record_id, spFolder:email.sp_folder_url||"" }; }

function collapse(events, kind){ const by={}; for(const e of events){ (by[e.extNum]=by[e.extNum]||[]).push(e); }
  return Object.entries(by).map(([num,evs])=>{ evs.sort((a,b)=>new Date(a.date)-new Date(b.date)); const last=evs[evs.length-1], first=evs[0];
    if(kind==="rfi"){
      const status = (last.event && RFI_STATUS[last.event]) || last.status || "Open";
      return { extNum:num, title:last.title||first.title, status, dueDate:last.dueDate||first.dueDate, from:first.askedBy||"", question:first.question||last.question||"", dateReceived:first.dateInit||"", lastDate:dayOf(last.date), recordId:first.recordId, spFolder:first.spFolder, humanNum:first.humanNum, kahuaId:first.kahuaId };
    }
    const rev=Math.max(...evs.map(e=>e.rev||0));
    return { extNum:num, title:last.title, specSection:last.specSection, rev, status:last.isRev?SUB_REVISION_STATUS:(SUB_STATUS[(last.formaStatus||"").toLowerCase()]||"Received"), dueDate:last.dueDate, ballInCourt:last.ballInCourt, lastDate:dayOf(last.date), recordId:last.recordId, spFolder:last.spFolder };
  }).sort((a,b)=> String(a.extNum).localeCompare(String(b.extNum), undefined, {numeric:true})); }

const digits  = s => (String(s||"").match(/\d+/)||[""])[0].replace(/^0+/,"")||"0";
const itemSeg = s => { const m=String(s||"").match(/-(\d+)-\d+$/); return m?String(+m[1]):null; };
const revSeg  = s => { const m=String(s||"").match(/-(\d+)$/); return m?+m[1]:0; };
function matchRFI(extNum,title,logged){ const t=(title||"").toLowerCase().trim(); return logged.find(r=>digits(r.number)===digits(extNum))||logged.find(r=>t&&(r.title||"").toLowerCase().includes(t))||null; }
function matchSub(extNum,logged){ const h=logged.filter(s=>itemSeg(s.number)===extNum); return h.length?{row:h[0],maxRev:Math.max(...h.map(s=>revSeg(s.number)))}:null; }

function toRfiRecord(it, pid, vendor, vendorKey){
  let num, xref;
  if(vendorKey==="kahua"){ xref=it.kahuaId||String(it.extNum); num=it.humanNum?`RFI-${String(it.humanNum).padStart(3,"0")}`:xref; }
  else { num=`RFI-${String(it.extNum).padStart(3,"0")}`; xref=String(it.extNum); }
  return { id:`sync-${vendorKey}-${pid}-${it.extNum}`, number:num, title:it.title||"",
    description:(it.question||"").replace(/\s+/g," ").trim().slice(0,200), from:it.from||"", discipline:"Mechanical", assignedTo:[], subAssigned:"",
    dateReceived:it.dateReceived||"", dueDate:it.dueDate||"", dateResponded:(it.status==="Responded"||it.status==="Closed")?it.lastDate:"", response:"",
    status:it.status, notes:`Auto-synced from ${vendor} · ${xref}`, spFolderUrl:it.spFolder||"", links:[],
    source:vendorKey, extNumber:xref, sourceEmailId:it.recordId||"", autoSynced:true, autoSyncedAt:NOW() }; }
function toSubRecord(it, pid, vendor, vendorKey){
  return { id:`sync-${vendorKey}-${pid}-${it.extNum}`, number:`SUB-${String(it.extNum).padStart(3,"0")}`, specSection:it.specSection||"",
    description:(it.title||"").slice(0,200), from:it.ballInCourt||"", discipline:"Mechanical", assignedTo:[], subAssigned:"", dateReceived:"", dueDate:it.dueDate||"",
    dateReturned:it.status==="Returned"?it.lastDate:"", comments:"", status:it.status, stamp:"—", resubNumber:it.rev||0,
    notes:`Auto-synced from ${vendor} · Submittal #${it.extNum}${it.rev?` (Rev ${it.rev})`:""}`, spFolderUrl:it.spFolder||"", links:[], registerItemId:"",
    source:vendorKey, extNumber:String(it.extNum), sourceEmailId:it.recordId||"", autoSynced:true, autoSyncedAt:NOW() }; }

const VENDORS = [
  { match:/procoretech/i, vendor:"Procore",        vendorKey:"procore", kind:"rfi",       parse:parseProcore, build:toRfiRecord },
  { match:/forma/i,       vendor:"Autodesk Forma", vendorKey:"forma",   kind:"submittal", parse:parseForma,   build:toSubRecord },
  { match:/kahua/i,       vendor:"Kahua",          vendorKey:"kahua",   kind:"rfi",       parse:parseKahua,   build:toRfiRecord },
];

async function getJson(path){ const r=await fetch(URL_+"/rest/v1/"+path,{headers:H}); if(!r.ok) throw new Error(path.slice(0,80)+" -> "+r.status+" "+(await r.text()).slice(0,180)); return r.json(); }

Deno.serve(async (req) => {
  try {
    const apply = new URL(req.url).searchParams.get("apply") === "1";
    const all = await getJson(`pms_projects?select=id,name:project->>name,number:project->>projectNumber,status:project->>status&order=id.asc`);
    const ca = (all||[]).filter(p => (p.status||"") === CA_STATUS);
    const caIds = ca.map(p => p.id);
    if (!caIds.length) return Response.json({ dryRun: !apply, caProjects: 0, note: "no CA projects" });
    const meta = {}; for (const p of ca) meta[p.id] = p;
    const inList = caIds.join(",");
    const emails = await getJson(`pms_project_emails?project_id=in.(${inList})&or=(from_address.ilike.*procoretech*,from_address.ilike.*forma*,from_address.ilike.*kahua*)&select=record_id,project_id,subject,from_address,email_date,body_text,sp_folder_url&order=email_date.asc`);
    const logged = await getJson(`pms_projects?id=in.(${inList})&select=id,rfis:project->rfis,submittals:project->submittals`);
    const loggedById = {}; for (const r of (logged||[])) loggedById[r.id] = r;
    const byProj = {}; for (const e of (emails||[])) (byProj[e.project_id] = byProj[e.project_id]||[]).push(e);

    const report = []; const toWrite = {}; let totalNew = 0;
    for (const pid of caIds) {
      const pe = byProj[pid]; if (!pe || !pe.length) continue;
      const lg = loggedById[pid] || {}; const loggedRFIs = lg.rfis || [], loggedSubs = lg.submittals || [];
      const newRfis = [], newSubs = [];
      for (const v of VENDORS) {
        const parsed = pe.filter(e => v.match.test(e.from_address||"")).map(v.parse).filter(Boolean);
        if (!parsed.length) continue;
        for (const it of collapse(parsed, v.kind)) {
          const rec = v.build(it, pid, v.vendor, v.vendorKey);
          if (v.kind === "rfi") {
            if (loggedRFIs.some(r => r.id === rec.id)) continue;
            if (matchRFI(it.extNum, it.title, loggedRFIs)) continue;
            if (newRfis.some(r => r.id === rec.id)) continue;
            newRfis.push(rec);
          } else {
            if (loggedSubs.some(s => s.id === rec.id)) continue;
            if (matchSub(it.extNum, loggedSubs)) continue;
            if (newSubs.some(s => s.id === rec.id)) continue;
            newSubs.push(rec);
          }
        }
      }
      if (newRfis.length || newSubs.length) {
        totalNew += newRfis.length + newSubs.length;
        report.push({ project: meta[pid]?.number || meta[pid]?.name || pid, projectId: pid,
          newRfis: newRfis.map(r => ({ number: r.number, xref: r.extNumber, title: r.title, status: r.status, source: r.source })),
          newSubs: newSubs.map(s => ({ number: s.number, spec: s.specSection, status: s.status })) });
        toWrite[pid] = { rfis: newRfis, submittals: newSubs };
      }
    }

    const writeResults = []; let totalApplied = 0;
    if (apply) {
      for (const pid of Object.keys(toWrite)) {
        try {
          const rows = await getJson(`pms_projects?id=eq.${pid}&select=id,project,version`);
          if (!rows.length) { writeResults.push({ pid, error: "project not found" }); continue; }
          const proj = rows[0].project, ver = rows[0].version;
          const haveR = new Set((proj.rfis||[]).map(r => r.id)), haveS = new Set((proj.submittals||[]).map(s => s.id));
          const addR = toWrite[pid].rfis.filter(r => !haveR.has(r.id));
          const addS = toWrite[pid].submittals.filter(s => !haveS.has(s.id));
          if (!addR.length && !addS.length) { writeResults.push({ pid, added: 0 }); continue; }
          const updated = { ...proj, rfis: [...(proj.rfis||[]), ...addR], submittals: [...(proj.submittals||[]), ...addS] };
          const pr = await fetch(`${URL_}/rest/v1/pms_projects?id=eq.${pid}&version=eq.${ver}`, {
            method: "PATCH", headers: { ...H, "Content-Type": "application/json", Prefer: "return=representation" },
            body: JSON.stringify({ project: updated, version: ver + 1, updated_at: NOW() }) });
          const back = await pr.json();
          if (!pr.ok || !back.length) { writeResults.push({ pid, error: "version conflict — will retry next run" }); continue; }
          totalApplied += addR.length + addS.length;
          writeResults.push({ pid, addedRfis: addR.length, addedSubs: addS.length, newVersion: back[0].version });
        } catch (e) { writeResults.push({ pid, error: String((e && e.message) || e) }); }
      }
    }

    return Response.json({ dryRun: !apply, ranAt: NOW(), caProjects: caIds.length, vendorEmails: (emails||[]).length,
      projectsWithNew: report.length, totalNew, totalApplied, report, writeResults });
  } catch (e) {
    return Response.json({ stage: "handler", error: String((e && e.message) || e) }, { status: 500 });
  }
});
