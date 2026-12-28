'use strict';
const TYPES=[
{id:'unit',title:'Unit tests',summary:'Field-level validation in isolation.',category:'qa'},
{id:'integration',title:'Integration tests',summary:'Cross-service message and API flows.',category:'qa'},
{id:'screen',title:'Screen tests',summary:'Console and desk UI flows.',category:'qa'},
{id:'usecase',title:'Use case driven tests',summary:'Control-owner acceptance paths.',category:'qa'},
{id:'regression',title:'Regression tests',summary:'Full suite re-run after changes.',category:'qa'},
{id:'smoke',title:'Smoke tests',summary:'Fast pass/fail gate before a full cycle.',category:'qa'},
{id:'dataQuality',title:'Data quality tests',summary:'Synthetic payload integrity.',category:'qa'},
{id:'selenium-baseline',title:'Selenium Baseline',summary:'Selenium GUI automation baseline checks.',category:'qa'},
{id:'endurance',title:'Endurance tests',summary:'Bounded soak against the stack.',category:'qc'},
{id:'performance',title:'Performance tests',summary:'Latency and throughput benchmarks.',category:'qc'},
{id:'rollingUpgrade',title:'Rolling upgrade tests',summary:'Rule and schema version compatibility.',category:'qc'},
{id:'nonFunctional',title:'Non-functional tests',summary:'Security, resilience, compliance.',category:'qc'},
{id:'vulnerabilityScanning',title:'Vulnerability scanning',summary:'Automated scans for known weaknesses.',category:'qc'},
{id:'penTesting',title:'Penetration tests',summary:'Simulated attacks on console and portals.',category:'qc'},
{id:'compatibility',title:'Compatibility tests',summary:'Cross-version message format checks.',category:'qc'},
{id:'chaos',title:'Chaos & failover tests',summary:'Outage and network-fault injection.',category:'qc'},
{id:'compliance',title:'Compliance tests',summary:'Regulatory rule packs and screening lists.',category:'qc'},
{id:'drRecovery',title:'DR recovery & self-healing',summary:'Failover and automatic recovery.',category:'qc'}
];
const SIT_GROUPS=[
{id:'sit-health',title:'Health',summary:'Post-deploy reachability.',keys:['sit-health']},
{id:'sit-integration',title:'Integration',summary:'MQ, Kafka, API, worker, DB.',keys:['sit-mq','sit-kafka','sit-api','sit-worker','sit-db','sit-use-case-api']},
{id:'sit-gui',title:'GUI / Screens',summary:'Selenium and Playwright UI.',keys:['sit-gui-smoke','sit-ui-eventing','sit-selenium-screens','sit-selenium-fields','sit-selenium-workflows','sit-selenium-message-definition-wizard','sit-use-case-ui','sit-official-clicks','sit-feature-access','sit-console-chrome','sit-ui-pages','sit-ui-workflows']},
{id:'sit-e2e',title:'End-to-end',summary:'Full UX paths.',keys:['sit-e2e-ux']},
{id:'sit-security',title:'Security',summary:'Auth, headers, vuln, ZAP, SAST.',keys:['sit-security']},
{id:'sit-agents',title:'Agents',summary:'Agent desk orchestration.',keys:['sit-agents']},
{id:'sit-performance',title:'Performance',summary:'Soak and burst SIT packs.',keys:['sit-91-performance-soak','sit-92-performance-burst']}
];
const CAT={qa:'Quality assurance',qc:'Quality control'};
const ENV_TYPES=['localhost','development','integration','qa','sit','uat','staging','pre_prod','production','docker','kubernetes','aws','azure','gcp','remote'];
const SAFETY_CATEGORIES=['functional_smoke','read_only_api','write_api','load','stress','soak','chaos','destructive_db','security_scan','deployment'];
const SAFETY_DEFAULT={functional_smoke:'allowed',read_only_api:'allowed',write_api:'allowed',load:'allowed',soak:'allowed',chaos:'allowed',security_scan:'allowed',deployment:'allowed',stress:'approval_required',destructive_db:'prohibited'};
const TERMINAL=new Set(['passed','failed','skipped','blocked','cancelled','error','timed_out']);
// A timed-out run is its own category — not a failure (nothing was asserted
// about the app) and not a pass. UI chrome colours it amber and ranks it below
// failures when grouping outcomes.
const TIMED_OUT=new Set(['timed_out']);
const ACTIVE=new Set(['queued','preparing','running','claiming']);
const FAILED=new Set(['failed','error','timed_out']);
const ROWS=100;                            // case-table rows rendered before "Show more"
const POLL_ACTIVE=3000,POLL_IDLE=15000,POLL_HIDDEN=60000;
// KAN-2463: the Overview reloads its rollup this often while it is open and the tab is visible (a finished run reloads it at once).
const OVERVIEW_REFRESH_MS=30000;
const STALL_MS=15*60*1000;                 // active run with no new result for this long is flagged as stalled
const WORKER_FRESH_MS=90*1000;             // workers heartbeat every 15s
const TONES={
  pass:{label:'Passing',icon:'✓',dot:'green'},
  fail:{label:'Failing',icon:'✕',dot:'red'},
  warn:{label:'Needs attention',icon:'!',dot:'amber'},
  never:{label:'Never run',icon:'○',dot:''},
  empty:{label:'No cases',icon:'–',dot:null},
};
const state={
  view:'overview',typeId:null,sitGroupId:null,runId:null,suiteId:null,workersViewMode:'list',overviewRunningMode:'list',
  // Application under test: the console is generic — every data call is scoped to appKey.
  appKey:null,applications:[],
  // Lazy-loading contract: the summary call never carries case rows. state.cases
  // starts empty and grows as a sparse CACHE from any /ui/cases response. Views
  // that need cases (type, suite, method, tag, search, scope picker) fetch what
  // they need on demand. state.loaded flips true once the lean summary (envs +
  // application + suites + counts) has landed — enough to render the chrome.
  loaded:false,cases:[],suites:[],environments:[],application:null,typesFromDb:null,build:null,stats:{},idx:null,
  // Per-type status rollup for Overview tiles + sidebar tone dots. Loaded from
  // /ui/overview-stats on Overview + whenever the sidebar needs tone colours.
  overviewStats:null,
  // Per-view case lists cached by scope key (method/tag/search) so a return
  // navigation to the same scope paints from cache without re-fetching.
  viewCases:new Map(),
  // Live poll (/api/v1/ui/live)
  liveLoaded:false,executions:[],activeElsewhere:[],workers:[],since:null,catalogSig:null,liveSig:'',skew:0,lastPoll:null,
  // UI
  envId:null,headed:false,search:'',selected:new Set(),rowLimit:ROWS,tile:null,tiles:new Map(),panels:new Set(),
  history:new Map(),charts:new Map(),open:new Set(),section:null,live:{inRun:new Map(),current:new Set()},
  run:null,buildRows:null,
  // Deploy to the selected environment: null until triggered, then polled to a terminal status (and through its teardown).
  deploy:null,deployMode:'deploy_run_teardown',
  // Deploy, run, tear down — repeated N times. Comes from /api/v1/ui/live and survives refresh.
  cycleRun:null,cycleIterations:1,
  // Deploy-failure loop for the selected app+env (null when quiet). Comes from /api/v1/ui/live.
  deployLoop:null,
  // Configuration · Infrastructure (managed Docker stacks, lifecycle policy, jobs)
  infra:null,infraSig:'',infraOpenJob:null,
  // Configuration · Applications / Environments maintenance pages
  appFormOpen:false,appForm:{key:'',name:'',description:'',status:'active'},
  envFormOpen:false,envForm:{id:null,key:'',name:'',env_type:'remote',base_url:'',applications:'',api:'',dbviewer:'',testhub:'',tenant:'',username:'',password_env:'',safety:{...SAFETY_DEFAULT}},
  envStatus:new Map(),
  // Inline case detail (replaces the old modal): #/case/:id and #/case/:id/runs
  caseId:null,caseTab:'details',caseDetail:null,
  // Filter views reached from case-detail links
  methodName:null,tagName:null,
  // Configuration page (run retention)
  settings:null,
  // Remote-execution triggers (read-only on the Settings page; source is config/remote-triggers.json)
  remoteTriggers:null,
  // Catalog coverage audit (plain-language fields missing/thin): populated by loadCoverage.
  coverage:null,
  // Test Runs page: full paginated/filterable history (separate from the live poll's capped tail)
  runsFilter:{environment_id:'',status:'',trigger_source:'',application_version:'',from:'',to:''},runsSel:new Set(),runsTab:null,
  appVersion:'main',
  // Rows fetched per page on the Test Runs list. Default 25; user can pick 25/50/75/100/200.
  runsPageSize:25,
  runsList:{rows:[],total:0,offset:0,loading:false,loaded:false},
  // Overview: multi-select test types to run together, and which of its tabs is open
  // Fast counts (per-type + per-suite + total), loaded before the full summary
  // so the sidebar and Overview tiles paint instantly even on a 12k-case app.
  catalogCounts:null,
  // Server-paged case list for the Type page (and Baseline). Keyed by typeId+suiteId
  // so switching selection resets the pager.
  typePage:null,
  selectedTypes:new Set(),overviewTab:'summary',
  // Within the Summary tab the user flips between QA, QC, SIT console and Baselines sub-tabs.
  summarySub:'qa',
  // Schedule runs: list (null = not loaded) + the create form. "What to run" is a scope, not a saved suite.
  schedules:null,schedFormOpen:false,
  schedForm:{name:'',kind:'all',types:[],suiteId:'',caseText:'',caseKeys:[],envId:'',when:'once',at:'',cron:'0 2 * * *'},
  // Fix log: AI-fixer proposals (null = not loaded).
  fixProposals:null,
  // Overview run-bar auto-fix opt-in (persisted in localStorage). Matches the
  // testbench S.autoFix/S.autoFixAttempts pair so the same preference applies
  // regardless of where the operator kicks a run off.
  autoFix:false,autoFixMax:1,
  // Create run page: last-submitted result (run / deploy / cycle / schedule) so
  // the operator sees a "View run →" card right under the form.
  createRunResult:null,
  // Defect log + dashboard: lazy-loaded from /api/v1/defect-log and
  // /api/v1/defect-log/dashboard respectively. defectLogSelected is a Set
  // of defect ids ticked for bulk reviewer-decision apply.
  defectLog:null,defectDashboard:null,defectLogSelected:new Set(),
  // Quality insights holistic summary (never-run count, flaky, avg duration,
  // worker usage). Backed by /api/v1/ui/insights-summary (new).
  insightsSummary:null,
  // Reports: filter form + the last preview
  reportForm:{title:'',appScope:'current',envId:'',kind:'all',types:[],suiteId:'',caseText:'',caseKeys:[],runSel:'last_run',from:'',to:'',status:'all',details:true,evidence:false},
  report:{data:null,loading:false,error:null,busy:''},
  // Record & play: codegen session + the "record" or "import a pasted script" form.
  record:{mode:'spawn',url:'',title:'',preconditions:'',browser:'chromium',session:null,status:'',saving:false,error:'',warnings:[],script:'',poll:null,agent:null,agentPoll:null,review:null},
};
const el=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,opts){const res=await fetch(path,opts);const body=await res.json().catch(()=>({}));if(!res.ok)throw new Error(body?.error?.message||body?.error||('HTTP '+res.status));return body;}
const postJson=(path,body)=>api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
function toast(m,href){const n=document.createElement(href?'a':'div');n.className='toast';n.textContent=m;if(href){n.href=href;n.append(' →');}el('toastWrap').appendChild(n);setTimeout(()=>n.remove(),6000);}
function banner(m,opts){
  const b=el('banner');
  // Clear every piece of state that could keep the strip visible — the
  // bug was: style.display='flex' from a previous render overrode the
  // `hidden` attribute, so the padded + bordered empty strip stayed on
  // screen even though the content had been removed. Always reset both.
  const hide=()=>{b.hidden=true;b.textContent='';b.style.display='none';};
  if(!m){hide();return;}
  b.hidden=false;b.style.display='flex';b.style.alignItems='center';b.style.gap='10px';
  if(opts&&opts.dismissKey){
    b.innerHTML='';
    const span=document.createElement('span');span.textContent=m;span.style.flex='1';
    const btn=document.createElement('button');btn.className='btn';btn.textContent='×';btn.title='Hide this message';btn.style.marginLeft='10px';btn.style.padding='2px 10px';btn.style.fontSize='12px';btn.style.lineHeight='1.2';
    btn.onclick=()=>{dismissLoop(opts.dismissKey);hide();};
    b.append(span,btn);
  }else{
    b.textContent=m;
  }
}
function debounce(fn,ms){let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>fn(...a),ms);};}
const plural=(n,w)=>n+' '+w+(n===1?'':'s');
const ms=t=>t?new Date(t).getTime():0;
const serverNow=()=>Date.now()+state.skew;
function ago(t){if(!t)return '—';const s=Math.max(0,(serverNow()-ms(t))/1000);if(s<60)return Math.floor(s)+'s ago';if(s<3600)return Math.floor(s/60)+'m ago';if(s<86400)return Math.floor(s/3600)+'h ago';return Math.floor(s/86400)+'d ago';}
function dur(v){if(v==null||v<0)return '—';const s=Math.round(v/1000);if(s<60)return s+'s';if(s<3600)return Math.floor(s/60)+'m '+(s%60)+'s';if(s<86400)return Math.floor(s/3600)+'h '+Math.floor((s%3600)/60)+'m';return Math.floor(s/86400)+'d '+Math.floor((s%86400)/3600)+'h';}
const secs=v=>v!=null?(v/1000).toFixed(1)+'s':'—';
const when=t=>t?new Date(t).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';

// ---------------------------------------------------------------------------
// Catalog model: built once per summary load, so renders never rescan membership.
// ---------------------------------------------------------------------------
function typeList(){return state.typesFromDb||TYPES;}
function typeTitle(id){const t=typeList().find(x=>x.id===id)||TYPES.find(x=>x.id===id);return t?t.title:(id==='other'?'Uncategorised':id);}
function isSitCase(c){const tags=(c.tags||[]).map(t=>String(t).toLowerCase());if(tags.includes('sit'))return true;const k=String(c.key||'');return k.startsWith('SIT-')||k.startsWith('sit-');}
function isSitSuite(s){return String(s.key||'').toLowerCase().startsWith('sit-');}
function typeOfCase(c,types,suiteById){
  if(isSitCase(c))return 'sit';
  // Suite-type is a stronger signal than tags: a case explicitly placed in a
  // typed suite (e.g. the API-portal suite with suite_type apiPortalIntegration)
  // belongs to that specific type, even if its tags also match a broader type
  // like `integration`. Without this, portal cases collapse into the generic
  // integration bucket and the portal nav items show 0.
  for(const sid of c.suite_ids||[]){
    const s=suiteById.get(sid);if(!s)continue;
    const st=String(s.suite_type||'');
    if(types.some(t=>t.id===st))return st;
    const k=String(s.key||'');
    if(k.startsWith('sb-')){const p=k.split('-');if(p.length>=2&&types.some(t=>t.id===p[1]))return p[1];}
  }
  const tags=new Set((c.tags||[]).map(t=>String(t).toLowerCase()));
  for(const t of types)if(tags.has(String(t.id).toLowerCase()))return t.id;
  return 'other';
}
function suitesForType(typeKey){return state.suites.filter(s=>{if(isSitSuite(s))return false;if(String(s.key||'').startsWith('sb-type-'))return false;if(String(s.suite_type||'')===typeKey)return true;return String(s.key||'').startsWith('sb-'+typeKey+'-');});}
function sitSuitesInGroup(g){const keys=new Set((g.keys||[]).map(k=>k.toLowerCase()));return state.suites.filter(s=>{if(!isSitSuite(s))return false;const k=String(s.key||'').toLowerCase();return keys.has(k)||[...keys].some(prefix=>k.startsWith(prefix+'-'));});}
// Case-detail hyperlinks: which nav destination a case's type/suite resolves to.
function typeIdOfCase(id){if(!state.idx)return null;for(const [tid,list] of state.idx.casesByType){if(list.some(c=>c.id===id))return tid;}return null;}
function caseTypeHref(c){
  const tid=typeIdOfCase(c.id);
  if(!tid)return null;
  if(tid==='sit'){
    for(const g of SIT_GROUPS){if((state.idx.sitGroupCases.get(g.id)||[]).some(x=>x.id===c.id))return {href:'#/sit/'+g.id,label:'SIT · '+g.title};}
    return {href:'#/sit',label:'SIT'};
  }
  if(tid==='selenium-baseline'&&!typeList().some(t=>t.id==='selenium-baseline'))return {href:'#/baseline',label:typeTitle(tid)};
  return {href:'#/type/'+encodeURIComponent(tid),label:typeTitle(tid)};
}
function caseTypeLinkHtml(c){const h=caseTypeHref(c);return h?`<a href="${esc(h.href)}">${esc(h.label)}</a>`:'—';}
function suiteHref(s){
  if(!state.idx)return '#/overview';
  if(isSitSuite(s)){
    for(const g of SIT_GROUPS){if((state.idx.sitGroupSuites.get(g.id)||[]).some(x=>x.id===s.id))return '#/sit/'+g.id+'/suite/'+s.id;}
    return '#/sit';
  }
  for(const t of typeList()){if(suitesForType(t.id).some(x=>x.id===s.id))return '#/type/'+encodeURIComponent(t.id)+'/suite/'+s.id;}
  return '#/type/other';
}
// Lazy index: suiteById comes from the summary (small). caseById + the by-type
// / by-suite / by-sit-group maps grow sparsely as /ui/cases responses hydrate
// them. A fresh indexSummary preserves whatever cache we already built so the
// live poll's incremental status updates keep hitting known cases.
function indexSummary(){
  const suiteById=new Map(state.suites.map(s=>[s.id,s]));
  const prev=state.idx||{};
  const caseById=prev.caseById instanceof Map?prev.caseById:new Map();
  const casesBySuite=prev.casesBySuite instanceof Map?prev.casesBySuite:new Map();
  const casesByType=prev.casesByType instanceof Map?prev.casesByType:new Map();
  const sitGroupSuites=new Map(),sitGroupCases=prev.sitGroupCases instanceof Map?prev.sitGroupCases:new Map();
  for(const g of SIT_GROUPS)sitGroupSuites.set(g.id,sitSuitesInGroup(g));
  state.idx={caseById,suiteById,casesBySuite,casesByType,sitGroupSuites,sitGroupCases};
}
// Rebuild the per-type / per-suite / per-SIT-group buckets from state.cases
// (which is the sparse cache of every case the user has pulled). Called when a
// /ui/cases response hydrates fresh rows, so views that iterate casesForType etc.
// see every case we have in memory.
function reindexCases(){
  if(!state.idx)indexSummary();
  const idx=state.idx;
  const types=typeList().some(t=>t.id==='selenium-baseline')?typeList():typeList().concat(TYPES.filter(t=>t.id==='selenium-baseline'));
  const caseById=new Map(state.cases.map(c=>[c.id,c]));
  const casesBySuite=new Map(),casesByType=new Map();
  for(const c of state.cases){
    for(const sid of c.suite_ids||[]){if(!casesBySuite.has(sid))casesBySuite.set(sid,[]);casesBySuite.get(sid).push(c);}
    const t=typeOfCase(c,types,idx.suiteById);
    if(!casesByType.has(t))casesByType.set(t,[]);
    casesByType.get(t).push(c);
  }
  const sitGroupCases=new Map();
  for(const g of SIT_GROUPS){
    const suites=idx.sitGroupSuites.get(g.id)||sitSuitesInGroup(g);
    const seen=new Map();
    for(const s of suites)for(const c of casesBySuite.get(s.id)||[])seen.set(c.id,c);
    sitGroupCases.set(g.id,[...seen.values()]);
  }
  state.idx={...idx,caseById,casesBySuite,casesByType,sitGroupCases};
}
// Fold a /ui/cases page response into the sparse case cache so iteration
// helpers (casesForType, casesInSuite, sitGroupCases) see them.
function hydrateCases(rows){
  if(!rows||!rows.length)return;
  const byId=new Map(state.cases.map(c=>[c.id,c]));
  for(const r of rows)byId.set(r.id,r);
  state.cases=[...byId.values()];
  reindexCases();
}
const casesForType=id=>(state.idx&&state.idx.casesByType.get(id))||[];
const casesInSuite=id=>(state.idx&&state.idx.casesBySuite.get(id))||[];
const sitCases=()=>casesForType('sit');
// Fast counts: prefer the counts endpoint when it has arrived, so the sidebar
// paints with the real number even before the heavier /ui/summary completes.
// Falls back to the full-array length once state.idx is ready.
const countForType=id=>{
  const c=state.catalogCounts;
  if(c&&c.by_type&&Object.prototype.hasOwnProperty.call(c.by_type,id))return Number(c.by_type[id])||0;
  return casesForType(id).length;
};
const countForSuite=id=>{
  const c=state.catalogCounts;
  if(c&&c.by_suite&&Object.prototype.hasOwnProperty.call(c.by_suite,id))return Number(c.by_suite[id])||0;
  return casesInSuite(id).length;
};
const totalCases=()=>{
  const c=state.catalogCounts;
  if(c&&Number.isFinite(c.total))return Number(c.total);
  return state.cases.length;
};
function filterCases(list){
  const q=state.search.trim().toLowerCase();if(!q)return list;
  // Generic client-side filter: match the query against anything the user can
  // reasonably remember a case by — not just name + key. Suite-level fields
  // (name, key) count too, so searching for a suite name surfaces its cases.
  const suiteById=state.idx&&state.idx.suiteById;
  return list.filter(c=>{
    const bits=[c.name,c.key,c.execution_method,c.test_type,c.component,c.environment,c.visibility,c.automation_link,c.objective,c.preconditions,c.overall_test_data,c.notes];
    if(Array.isArray(c.tags))bits.push(c.tags.join(' '));
    if(Array.isArray(c.owners))bits.push(c.owners.join(' '));
    if(Array.isArray(c.suite_ids)&&suiteById){
      for(const sid of c.suite_ids){const s=suiteById.get(sid);if(s){bits.push(s.name,s.key,s.suite_type);}}
    }
    return bits.some(v=>v&&String(v).toLowerCase().includes(q));
  });
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------
function appQuery(prefix){return (prefix||'?')+'application_key='+encodeURIComponent(state.appKey||'sand-bench');}
// Statuses and history are per environment: the same case can pass on staging and fail on development.
function envQuery(){return state.envId?'&environment_id='+encodeURIComponent(state.envId):'';}
const envStoreKey=()=>'te.env.'+(state.appKey||'sand-bench');
const currentEnv=()=>state.environments.find(e=>e.id===state.envId)||null;
const envName=()=>{const e=currentEnv();return e?(e.name||e.key):'any environment';};
async function loadApplications(){
  try{state.applications=(await api('/api/v1/applications')).data||[];}catch{state.applications=[];}
  if(!state.appKey){
    let saved=null;try{saved=localStorage.getItem('te.app');}catch{}
    state.appKey=(saved&&state.applications.some(a=>a.key===saved))?saved
      :(state.applications.some(a=>a.key==='sand-bench')?'sand-bench':(state.applications[0]&&state.applications[0].key)||'sand-bench');
  }
  renderAppSelect();
}
// Catalog-counts loads before summary so the sidebar + Overview tiles have
// numbers the moment the first paint happens. It returns per-type and per-suite
// counts in a payload a few KB large regardless of catalog size — this is one
// of the two cheap boot calls (the other is /ui/summary, now equally lean).
async function loadCatalogCounts(){
  try{
    const d=(await api('/api/v1/ui/catalog-counts'+appQuery())).data||{};
    state.catalogCounts={total:Number(d.total||0),by_type:d.by_type||{},by_suite:d.by_suite||{}};
  }catch(e){state.catalogCounts=null;}
}
async function loadSummary(retry){
  if(!state.envId&&!retry){try{state.envId=localStorage.getItem(envStoreKey())||null;}catch{}}
  const sent=state.envId;
  const d=(await api('/api/v1/ui/summary'+appQuery()+envQuery())).data||{};
  state.environments=d.environments||[];
  renderEnvSelect();
  // The environment is only known once the list arrives (first visit, or a saved one that was retired).
  if(state.envId!==sent&&!retry)return loadSummary(true);
  // state.cases is lazily populated — summary no longer carries case rows.
  // Keep whatever has been cached from earlier /ui/cases responses on the
  // same application, so a return to a visited view paints instantly.
  if(state.appKey!==state._lastSummaryApp){state.cases=[];state.viewCases.clear();state._lastSummaryApp=state.appKey;}
  state.suites=d.suites||[];
  state.application=d.application||null;
  // build + 7-day stats now live on /ui/overview-stats so a user who only
  // opens Test cases or Runs never pays for them. Overview triggers a load.
  const meta=d.application&&d.application.types;
  state.typesFromDb=Array.isArray(meta)&&meta.length?meta.map(t=>({id:t.key,title:t.label||t.key,summary:t.subtitle||'',category:t.category==='qc'?'qc':'qa'})):null;
  if(d.now)state.since=d.now;
  state.loaded=true;state.buildRows=null;
  indexSummary();
  markHistoryStale();
}
// Overview-stats: per-type status rollup + build summary + 7-day run stats.
// Only loaded when the user opens Overview (or the sidebar needs tone colour
// for its type items). A single aggregated query — kilobytes, not megabytes.
async function loadOverviewStats(force){
  loadOverviewInsights(force); // the health charts at the top of the Overview load alongside the figures
  if(!force&&state.overviewStats&&state.overviewStats._loadedForApp===state.appKey&&state.overviewStats._loadedForEnv===state.envId)return;
  if(state.overviewStats&&state.overviewStats._loading)return;
  state.overviewStats={...(state.overviewStats||{}),_loading:true};
  try{
    const d=(await api('/api/v1/ui/overview-stats'+appQuery()+envQuery())).data||{};
    state.overviewStats={by_type:d.by_type||{},_loadedForApp:state.appKey,_loadedForEnv:state.envId,_loading:false,_at:Date.now()};
    state.build=d.build||null;
    state.stats=d.stats||{};
  }catch(e){state.overviewStats={...(state.overviewStats||{}),_loading:false,error:e.message};}
  // Overview and sidebar depend on this rollup for tile stats and tone colour.
  if(state.view==='overview'||state.view==='home'){renderSideNav();renderCurrentView();}
  else renderSideNav();
}
// KAN-2463: a run just finished, so the numbers on the Overview and the Dashboard are out of date. Reload whichever is open now;
// the Overview, when it is not open, is marked stale so it reloads the next time it is opened.
function refreshSummaryViews(){
  if(state.view==='overview'||state.view==='home')loadOverviewStats(true);
  else if(state.overviewStats)state.overviewStats={...state.overviewStats,_loadedForEnv:'stale'};
  if(state.view==='dashboard'&&typeof dbLoad==='function')dbLoad(true);
}
let polling=false,pollTimer=null;
async function pollLive(){
  if(polling)return;
  polling=true;clearTimeout(pollTimer);
  try{
    const env=state.envId,appKey=state.appKey;
    const res=await api('/api/v1/ui/live'+appQuery()+'&limit=200'+envQuery()+(state.since?'&since='+encodeURIComponent(state.since):''));
    const d=res.data||{};
    // A poll answered after the environment changed carries the previous one's statuses.
    if(env!==state.envId||appKey!==state.appKey)return;
    await applyLive(d);
  }catch(e){/* keep the last frame; the health pill shows reachability */}
  finally{
    polling=false;
    const hot=state.view==='workers'||activeRuns().some(e=>!isStalled(e))||
      (state.view==='run'&&state.run?.results?.some(x=>['queued','reviewing'].includes(x.review_status)));
    pollTimer=setTimeout(pollLive,document.hidden?POLL_HIDDEN:hot?POLL_ACTIVE:POLL_IDLE);
  }
}
async function applyLive(d){
  const before=new Map(state.executions.map(e=>[e.id,e.status]));
  const guidanceChanged=state.gpwContext?.revision!==d.gpw_context?.revision||state.gpwContext?.reason!==d.gpw_context?.reason;
  state.gpwContext=d.gpw_context;
  if(d.now){state.skew=ms(d.now)-Date.now();state.since=d.now;}
  state.executions=d.executions||[];state.activeElsewhere=d.active_elsewhere||[];state.workers=d.workers||[];state.fixers=d.fixers||[];state.liveLoaded=true;state.lastPoll=d.now||new Date().toISOString();
  let dirty=false;
  // The selected environment's stack state (up/down/deploying…) rides along with the live poll.
  if(d.environment_deployment!==undefined){const env=currentEnv();if(env&&JSON.stringify(env.deployment||null)!==JSON.stringify(d.environment_deployment)){env.deployment=d.environment_deployment;renderEnvSelect();dirty=true;}}
  // Deploy-failure loop for this app+env (null when quiet): drives the banner so the operator
  // sees retries in flight and the parked state once the cap is reached.
  if(d.environment_deploy_loop!==undefined){
    const prev=state.deployLoop;const next=d.environment_deploy_loop||null;
    if(JSON.stringify(prev||null)!==JSON.stringify(next)){state.deployLoop=next;renderBanner();dirty=true;}
  }
  // Cycle run (deploy, run, tear down — repeated N times) for this app+env.
  if(d.environment_cycle_run!==undefined){
    const prev=state.cycleRun;const next=d.environment_cycle_run||null;
    if(JSON.stringify(prev||null)!==JSON.stringify(next)){
      state.cycleRun=next;
      // When a cycle just completed/failed/cancelled, pick up the latest deployment so stages reflect it.
      if(prev&&prev.status==='running'&&next&&next.status!=='running')loadActiveDeployment();
      // When a new iteration begins (deployment id changed) pull the new deployment in.
      if(prev&&next&&prev.current_deployment_id!==next.current_deployment_id)loadActiveDeployment();
      // Clean-cycle preparation just completed → iteration 1's deploy has started: pick it up.
      if(prev&&next&&prev.preparation_phase&&!next.preparation_phase)loadActiveDeployment();
      renderBanner();dirty=true;
    }
  }
  if(state.view==='config-infra')loadInfra(true);
  for(const r of d.changed||[]){
    const c=state.idx&&state.idx.caseById.get(r.test_case_id);
    if(c&&(c.last_status!==r.status||c.last_at!==r.last_at)){c.last_status=r.status;c.last_at=r.last_at;c.last_duration_ms=r.duration_ms;dirty=true;}
  }
  // Regular refresh while the Overview is open and visible (KAN-2463).
  if((state.view==='overview'||state.view==='home')&&!document.hidden&&Date.now()-((state.overviewStats&&state.overviewStats._at)||0)>OVERVIEW_REFRESH_MS)loadOverviewStats(true);
  for(const e of state.executions){
    const was=before.get(e.id);
    if(was&&ACTIVE.has(String(was))&&TERMINAL.has(String(e.status))){toast(e.key+' finished: '+e.status,'#/run/'+e.id);markHistoryStale();refreshSummaryViews();dirty=true;}
  }
  if(state.catalogSig&&d.catalog_sig&&d.catalog_sig!==state.catalogSig){await loadSummary();dirty=true;}
  if(d.catalog_sig)state.catalogSig=d.catalog_sig;
  if(state.view==='run'&&state.run&&!state.run.error&&(ACTIVE.has(String(state.run.status))||
      state.run.results?.some(x=>['queued','reviewing'].includes(x.review_status)||x.publication_status==='pending'))){
    const prev=JSON.stringify(state.run);await loadRun(state.runId);
    if(JSON.stringify(state.run)!==prev)dirty=true;
  }
  const sig=JSON.stringify([state.executions.map(e=>[e.id,e.worker_id,e.status,e.done,e.current_case_id,isStalled(e)]),state.workers.map(w=>[w.id,workerFresh(w),w.status,w.current_load,w.reviewing])]);
  if(sig!==state.liveSig||guidanceChanged){state.liveSig=sig;dirty=true;}
  renderWorkerPill();renderBanner();
  // Form screens show no live data; re-rendering them on a poll would wipe what is being typed.
  if(dirty){renderSideNav();if(!FORM_VIEWS.has(state.view))renderCurrentView();}
}
const FORM_VIEWS=new Set(['config-retention','config-timeouts','config-per-type-retention','config-circuit-breaker','config-auto-fix','config-remote-triggers','config-insights','config-apps','config-envs','schedules','reports','case','test-cases','test-case-form','test-suites','test-suite-form']);
async function loadRun(id){
  try{
    const [run,ev]=await Promise.all([
      api('/api/v1/ui/executions/'+encodeURIComponent(id)),
      api('/api/v1/executions/'+encodeURIComponent(id)+'/evidence').catch(()=>({data:[]})),
    ]);
    if(state.runId===id)state.run={...run.data,evidence:ev.data||[]};
  }catch(e){if(state.runId===id)state.run={id,error:e.message};}
}
async function loadCaseDetail(id){
  try{
    const [res,hist]=await Promise.all([
      api('/api/v1/test-cases/'+encodeURIComponent(id)),
      postJson('/api/v1/ui/history',{case_ids:[id],limit:20,environment_id:state.envId}).catch(()=>({data:{runs:[]}})),
    ]);
    state.caseDetail={id,case:res.data,runs:hist.data.runs||[]};
  }catch(e){state.caseDetail={id,error:e.message};}
}
async function loadBuildRows(){
  try{state.buildRows=(await api('/api/v1/build-results'+appQuery())).data||[];}catch{state.buildRows=[];}
  if(state.view==='builds')renderCurrentView();
}
const SETTINGS_VIEWS=new Set(['config-retention','config-timeouts','config-per-type-retention','config-circuit-breaker','config-auto-fix','config-insights']);
async function loadSettings(){
  try{state.settings=(await api('/api/v1/settings')).data;}catch(e){state.settings={error:e.message};}
  if(SETTINGS_VIEWS.has(state.view))renderCurrentView();
}
async function loadRemoteTriggers(){
  try{state.remoteTriggers=(await api('/api/v1/webhooks/git')).data;}catch(e){state.remoteTriggers={error:e.message};}
  if(state.view==='config-remote-triggers')renderCurrentView();
}
const RUNS_PAGE=25;
function runsQuery(){
  const f=state.runsFilter;
  let q=appQuery();
  if(f.environment_id)q+='&environment_id='+encodeURIComponent(f.environment_id);
  if(f.status)q+='&status='+encodeURIComponent(f.status);
  if(f.trigger_source)q+='&trigger_source='+encodeURIComponent(f.trigger_source);
  if(f.application_version)q+='&application_version='+encodeURIComponent(f.application_version);
  if(f.from)q+='&from='+encodeURIComponent(f.from);
  if(f.to)q+='&to='+encodeURIComponent(f.to);
  return q;
}
async function loadRunsList(reset){
  if(state.runsList.loading)return;
  const offset=reset?0:state.runsList.offset;
  state.runsList={...state.runsList,loading:true};
  // Overview hosts the Recent runs section and depends on this list too.
  if(state.view==='history'||state.view==='overview'||state.view==='runs-all')renderCurrentView();
  try{
    const pageSize=[25,50,75,100,200].includes(Number(state.runsPageSize))?Number(state.runsPageSize):RUNS_PAGE;
    // Grouped run list: one row per metadata.run_group, aggregating case
    // counts across every execution the run spawned (several workers → one
    // row). The /api/v1/ui/run-groups endpoint does the aggregation.
    const res=await api('/api/v1/ui/run-groups'+runsQuery()+'&limit='+pageSize+'&offset='+offset);
    const rows=reset?(res.data||[]):[...state.runsList.rows,...(res.data||[])];
    state.runsList={rows,total:res.total||0,offset:offset+(res.data||[]).length,loading:false,loaded:true,facets:res.facets||{triggers:[],versions:[]}};
    if(typeof updateAppVersionDatalist==='function')updateAppVersionDatalist();
    if(reset)state.runsSel=new Set();
  }catch(e){state.runsList={...state.runsList,loading:false,loaded:true,error:e.message};}
  if(state.view==='history'||state.view==='overview'||state.view==='runs-all')renderCurrentView();
}
function markHistoryStale(){for(const h of state.history.values())h.stale=true;}
async function loadHistory(tile){
  if(!tile)return;
  const prev=state.history.get(tile.key);
  if(prev&&prev.loading)return;
  state.history.set(tile.key,{...(prev||{}),loading:true});
  let next;
  try{
    let res;
    if(tile.kind==='build')res=await api('/api/v1/ui/build-history'+appQuery()+'&limit=30');
    else if(tile.all)res=await postJson('/api/v1/ui/history',{all:true,application_key:state.appKey||'sand-bench',limit:30,environment_id:state.envId});
    else res=await postJson('/api/v1/ui/history',{case_ids:(tile.cases||[]).map(c=>c.id),limit:30,environment_id:state.envId});
    next={data:res.data};
  }catch(e){next={data:prev&&prev.data,error:e.message};}
  state.history.set(tile.key,next);
  if(state.panels.has(tile.key))renderCurrentView();
}
async function loadHealth(){try{const h=await api('/health');el('healthPill').textContent='engine ok · v'+(h.version||'?');el('healthPill').className='pill ok';}catch(e){el('healthPill').textContent='engine unreachable';el('healthPill').className='pill bad';}}
// Lazy script bundle loader: fetches a sibling script once, on demand. Used
// for insights.js so its 33 KB stays off the first-paint path for users who
// never open #/insights.
const _bundles=new Map();
function loadBundle(src){
  if(_bundles.has(src))return _bundles.get(src);
  const p=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.async=true;s.onload=()=>resolve();s.onerror=()=>reject(new Error('Could not load '+src));document.head.appendChild(s);});
  _bundles.set(src,p);
  return p;
}
// Dashboard (#/dashboard[/<app key>]) lives in dashboard.js, loaded the first time it opens.
async function loadDashboardBundle(){
  try{await loadBundle('/catalog/dashboard.js');}
  catch(e){el('content').innerHTML=`<div class="card empty">Could not load the dashboard (${esc(e.message)}).</div>`;return;}
  if(state.view==='dashboard'&&typeof renderDashboardView==='function')renderDashboardView();
}
async function loadInsightsBundle(){
  try{await loadBundle('/catalog/insights.js');}
  catch(e){el('content').innerHTML=`<div class="card empty">Could not load Quality insights (${esc(e.message)}). <button class="btn" data-action="retry-insights">Retry</button></div>`;return;}
  if(state.view==='insights'&&typeof renderInsightsView==='function')renderInsightsView();
}

// ---------------------------------------------------------------------------
// Live state helpers
// ---------------------------------------------------------------------------
const activeRuns=()=>state.executions.filter(e=>ACTIVE.has(String(e.status)));
function isStalled(e){return ACTIVE.has(String(e.status))&&serverNow()-ms(e.last_activity_at||e.started_at||e.created_at)>STALL_MS;}
const workerFresh=w=>w.status!=='offline'&&serverNow()-ms(w.last_heartbeat)<WORKER_FRESH_MS;
function liveCaseState(){
  const inRun=new Map(),current=new Set();
  for(const e of activeRuns()){
    if(isStalled(e))continue;
    for(const id of e.case_ids||[])if(inRun.get(id)!=='running')inRun.set(id,e.status==='running'?'running':'queued');
    if(e.current_case_id)current.add(e.current_case_id);
  }
  return {inRun,current};
}
// Compute a tile's status rollup.
//   tile.rollup — authoritative pre-aggregated numbers from /ui/overview-stats.
//                 Preferred whenever present (lazy-loading contract).
//   tile.cases  — a case array; used only when no rollup is provided (e.g. a
//                 saved-selection scope tile that has no server-side identity).
//   tile.total  — fallback count (from /ui/catalog-counts) when neither the
//                 rollup nor the cases array is available yet.
function tileStats(tile){
  if(tile.kind==='build'){
    const b=state.build;
    if(!b)return {total:0,passed:0,failed:0,other:0,never:0,lastAt:null,running:null,tone:'never'};
    const other=Math.max(0,b.total-b.passed-b.failed);
    return {total:b.total,passed:b.passed,failed:b.failed,other,never:0,lastAt:b.reported_at,running:null,tone:b.failed?'fail':b.passed?'pass':other?'warn':'never'};
  }
  if(tile.rollup){
    const r=tile.rollup;
    const total=Number(r.total||0),passed=Number(r.passed||0),failed=Number(r.failed||0),other=Number(r.other||0),never=Number(r.never||0);
    const lastAt=r.lastAt||null;
    let running=null;
    // Running state is still client-side (live poll): any active execution
    // whose case id is in the rollup's scope shows the running chip. We don't
    // have per-type case id lists on the client in lazy mode — a tile's
    // 'running' flag therefore falls back to any active run of the same tile
    // scope. For now we only light the chip on tiles whose cases array has
    // been hydrated; tiles that never loaded case rows simply don't show it.
    if(tile.cases&&tile.cases.length){
      for(const c of tile.cases){const r2=state.live.inRun.get(c.id);if(r2==='running'||(r2&&!running))running=r2;}
    }
    const tone=!total?'empty':failed?'fail':passed?'pass':other?'warn':'never';
    return {total,passed,failed,other,never,lastAt,running,tone};
  }
  const cases=tile.cases||[];
  let passed=0,failed=0,other=0,never=0,lastAt=null,running=null;
  for(const c of cases){
    const s=c.last_status;
    if(!s)never++;else if(FAILED.has(s))failed++;else if(s==='passed')passed++;else other++;
    if(c.last_at&&(!lastAt||c.last_at>lastAt))lastAt=c.last_at;
    const r=state.live.inRun.get(c.id);
    if(r==='running'||(r&&!running))running=r;
  }
  const total=Number.isFinite(tile.total)?Math.max(Number(tile.total),cases.length):cases.length;
  if(!cases.length&&total>0){never=total;}
  const tone=!total?'empty':failed?'fail':passed?'pass':other?'warn':'never';
  return {total,passed,failed,other,never,lastAt,running,tone};
}

// ---------------------------------------------------------------------------
// Shared fragments
// ---------------------------------------------------------------------------
function badge(st){if(!st)return '<span class="badge never">Never run</span>';const s=String(st.status||st).toLowerCase();return '<span class="badge '+esc(s)+'">'+esc(s.replace(/_/g,' '))+'</span>';}
/** A tile with a "Run these" button: queues a run of just the cases whose last result on this environment was `lr`. */
function kpiRun(label,value,sub,cls,lr){
  const btn=Number(value)>0?`<button type="button" class="btn kpi-run" data-action="run-last" data-last="${esc(lr)}" title="Run only these cases on ${esc(envName())}">▶ Run these</button>`:'';
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value ${cls||''}">${value}</div>${sub?`<div class="kpi-sub">${sub}</div>`:''}${btn}</div>`;
}
const LAST_RUN_WORDS={passed:'passed last time',failed:'failed last time',never_run:'have never run',skipped:'were skipped last time'};
/** Overview tile button: ask the engine how many cases match, confirm, then queue the run. */
async function runByLastResult(lr,node){
  if(!state.envId){toast('Choose an environment first.');return;}
  const scope={last_result:[lr]},base={application:state.appKey,environment:state.envId,trigger_source:'manual'};
  if(node)node.disabled=true;
  try{
    const plan=await postJson('/api/v1/runs',{...base,scope,dry_run:true});
    const n=(plan.data&&plan.data.total_cases)||0;
    if(!n){toast('No runnable cases are in that group right now.');return;}
    if(!confirm('Run '+plural(n,'case')+' that '+(LAST_RUN_WORDS[lr]||lr)+' on '+envName()+'?'))return;
    const res=await postJson('/api/v1/runs',{...base,scope});
    const runId=res.data&&(res.data.run_id||res.data.id);
    toast('Run queued — '+plural((res.data&&res.data.total_cases)||n,'case'),runId?'#/run/'+runId:'#/overview');
    pollLive();
  }catch(e){toast('Could not start the run: '+e.message);}
  finally{if(node)node.disabled=false;}
}
function kpi(label,value,sub,cls){return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value ${cls||''}">${value}</div>${sub?`<div class="kpi-sub">${sub}</div>`:''}</div>`;}
function stat(label,value,sub){return `<div class="stat"><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div>${sub?`<div class="stat-sub">${sub}</div>`:''}</div>`;}
function statsRowHtml(cases,sub){
  const s=tileStats({cases});
  return '<div class="kpi-grid">'+
    kpi('Cases',s.total,esc(sub||''))+
    kpi('Passing',s.passed,'latest result passed',s.passed?'green':'')+
    kpi('Failing',s.failed,'latest result failed',s.failed?'red':'')+
    kpi('Skipped',s.other,'latest result skipped or blocked',s.other?'amber':'')+
    kpi('Never run',s.never,'no result recorded')+
    kpi('Last run',s.lastAt?`<span data-ago="${esc(s.lastAt)}">${ago(s.lastAt)}</span>`:'—',s.lastAt?esc(when(s.lastAt)):'nothing has run yet','sm')+
  '</div>';
}
function skeletonHtml(){return `<div class="kpi-grid">${'<div class="skel" style="height:84px"></div>'.repeat(6)}</div><div class="stiles">${'<div class="skel"></div>'.repeat(8)}</div>`;}
function legendHtml(){return '<div class="tone-legend" aria-label="Tile colour key"><span><i class="sw tone-pass"></i>Passing — every case that ran passed</span><span><i class="sw tone-fail"></i>Failing — at least one case failed</span><span><i class="sw tone-warn"></i>Needs attention — only skipped or blocked</span><span><i class="sw tone-never"></i>Never run</span><span><span class="pulse"></span>Running now</span></div>';}
function progressHtml(e,cls){
  const done=e.done||0,total=Math.max(e.total||0,done);
  const other=Math.max(0,done-(e.passed||0)-(e.failed||0));
  const rest=total-done;
  const seg=(v,c)=>v>0?`<span class="${c}" style="flex:${v} 1 0"></span>`:'';
  const moving=ACTIVE.has(String(e.status))&&!isStalled(e);
  return `<div class="progress-seg ${cls||''}" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-label="${done} of ${total} cases done">${seg(e.passed,'pass')}${seg(e.failed,'fail')}${seg(other,'other')}${rest>0||!total?`<span class="rest${moving?' running':''}" style="flex:${rest||1} 1 0"></span>`:''}</div>`;
}
function countsHtml(e){const other=Math.max(0,(e.done||0)-(e.passed||0)-(e.failed||0));return `<span class="counts"><span><i class="kdot pass"></i>${e.passed||0} passed</span><span><i class="kdot fail"></i>${e.failed||0} failed</span>${other?`<span><i class="kdot other"></i>${other} other</span>`:''}</span>`;}
function liveHeading(live){return live.some(e=>!isStalled(e))?'Running now':'Stalled runs';}

// ---------------------------------------------------------------------------
// Tiles + per-tile history panel
// ---------------------------------------------------------------------------
function tileHtml(tile){
  state.tiles.set(tile.key,tile);
  const s=tileStats(tile),t=TONES[s.tone],open=state.tile===tile.key;
  const noun=tile.kind==='build'?'results':'cases';
  const counts=tile.kind==='build'&&!state.build?'No build reported yet':[`<b>${s.total}</b> ${noun}`,s.passed&&`${s.passed} passed`,s.failed&&`${s.failed} failed`,s.other&&`${s.other} other`,s.never&&`${s.never} not run`].filter(Boolean).join(' · ');
  const seg=(v,c)=>v?`<span class="seg ${c}" style="flex-grow:${v}"></span>`:'';
  const running=s.running?`<span class="live-chip"><span class="pulse ${s.running}"></span>${s.running==='running'?'Running':'Queued'}</span>`:'';
  return `<button type="button" class="stile tone-${s.tone}${open?' open':''}${s.running?' is-running':''}${tile.accent?' accent-'+tile.accent:''}" data-tile="${esc(tile.key)}" aria-expanded="${open}" title="${esc(tile.sub||'')}">
    <span class="stile-head"><span class="stile-title">${esc(tile.title)}</span><span class="chip chip-${s.tone}"><span aria-hidden="true">${t.icon}</span>${t.label}</span></span>
    <span class="stile-counts">${counts}</span>
    <span class="meter" aria-hidden="true">${seg(s.passed,'pass')}${seg(s.failed,'fail')}${seg(s.other,'other')}${seg(s.never,'never')}</span>
    <span class="stile-foot"><span>${s.lastAt?`Last run <span data-ago="${esc(s.lastAt)}">${ago(s.lastAt)}</span>`:'No runs yet'}</span>${running}</span>
  </button>`;
}
function tileGroupHtml(group){
  if(!group.tiles.length)return '';
  const tiles=group.tiles.map(tileHtml).join('');
  const open=group.tiles.find(t=>t.key===state.tile);
  return `<section class="tile-group"><div class="group-head"><h2>${esc(group.title)}</h2>${group.sub?`<span class="muted small">${esc(group.sub)}</span>`:''}</div><div class="stiles">${tiles}</div>${open?historyPanelHtml(open):''}</section>`;
}
// Live rows for the tile's history panel — list every active execution whose
// cases overlap with this tile and show "now running <case>". Empty for a tile
// with no live overlap, so quiet tiles stay quiet.
function tileLiveCasesHtml(tile){
  const live=activeRuns();
  if(!live.length)return '';
  const tileIds=tile.all||tile.kind==='build'?null:new Set((tile.cases||[]).map(c=>c.id));
  const matches=live.filter(e=>{
    if(!tileIds)return true;
    const ids=e.test_case_ids||[];
    return ids.some(id=>tileIds.has(id));
  });
  if(!matches.length)return '';
  const rows=matches.map(e=>{
    const cur=e.current_case_id&&state.idx&&state.idx.caseById.get(e.current_case_id);
    const total=Math.max(e.total||0,e.done||0);
    const now=e.status==='running'?(cur?`now running <b>${esc(cur.name)}</b>`:'finishing up'):e.status==='queued'?'queued':'preparing';
    return `<li style="margin:4px 0"><a href="#/run/${esc(e.id)}" style="text-decoration:none"><b>${esc(e.name||e.key)}</b></a> · ${now} · ${e.done||0}/${total} done${e.failed?` · <span style="color:var(--red)">${e.failed} failed</span>`:''}</li>`;
  }).join('');
  return `<div class="hp-live" style="padding:10px 14px;background:var(--panel2);border-bottom:1px solid var(--line)"><h3 style="margin:0 0 6px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)">Running now <span class="pulse running" style="display:inline-block;margin-left:4px"></span></h3><ul style="margin:0;padding-left:20px;list-style:disc">${rows}</ul></div>`;
}
function historyPanelHtml(tile,opts){
  const fixed=opts&&opts.fixed;
  state.tiles.set(tile.key,tile);state.panels.add(tile.key);
  const h=state.history.get(tile.key)||{};
  const s=tileStats(tile);
  const isBuild=tile.kind==='build';
  const rateOf=r=>{const t=r.passed+r.failed+r.other;return t?Math.round(r.passed/t*100):null;};
  const runs=h.data?h.data.runs.slice().reverse():[];                 // oldest -> newest for charts
  let body;
  if(!h.data&&h.error)body=`<div class="empty">Could not load history: ${esc(h.error)} <button class="btn" data-action="retry-history" data-key="${esc(tile.key)}">Retry</button></div>`;
  else if(!h.data)body='<div class="hp-loading"><div class="skel" style="height:78px"></div><div class="skel" style="height:200px"></div></div>';
  else if(!runs.length)body=`<div class="empty">No runs recorded yet for ${isBuild?'this application':'these '+plural(s.total,'case')}.${!isBuild&&s.total?' Use <b>Run</b> above to record the first one.':''}</div>`;
  else{
    const last=h.data.runs[0];
    const rates=runs.map(rateOf).filter(v=>v!=null);
    const avg=rates.length?Math.round(rates.reduce((a,b)=>a+b,0)/rates.length):null;
    const fails=runs.reduce((a,r)=>a+r.failed,0);
    const cid='c'+state.charts.size;
    state.charts.set(cid+'b',{type:'stacked',runs,opts:isBuild?{}:{onSelect:r=>{location.hash='#/run/'+r.id;}}});
    state.charts.set(cid+'r',{type:'rate',runs});
    const noun=isBuild?'build':'run';
    body=`<div class="hp-stats">
        ${stat(`Last ${noun} pass rate`,rateOf(last)==null?'—':rateOf(last)+'%',`${last.passed}/${last.total} passed · ${esc(when(last.created_at))}`)}
        ${stat('Average pass rate',avg==null?'—':avg+'%',`across the last ${plural(runs.length,noun)}`)}
        ${stat('Failures in window',fails,`${plural(runs.filter(r=>r.failed).length,noun)} with a failure`)}
        ${isBuild?stat('Latest build',esc(String(last.key).slice(0,14)),esc([last.branch,last.commit_sha&&String(last.commit_sha).slice(0,8)].filter(Boolean).join(' · ')||'—')):stat('Never run',s.never,`of ${plural(s.total,'case')}`)}
      </div>
      <div class="hp-charts">
        <figure class="viz"><figcaption><span>Results per ${noun}</span><span class="legend"><span><i style="background:var(--viz-pass)"></i>Passed</span><span><i style="background:var(--viz-fail)"></i>Failed</span><span><i style="background:var(--viz-other)"></i>Other (skipped, blocked, cancelled)</span></span></figcaption><div class="chart" data-chart="${cid}b"></div></figure>
        <figure class="viz"><figcaption><span>Pass rate trend</span><span class="muted small">share of cases passed per ${noun}</span></figcaption><div class="chart" data-chart="${cid}r"></div></figure>
      </div>
      ${topFailingHtml(h.data.top_failing||[],isBuild)}
      <details data-keep="runs:${esc(tile.key)}"${state.open.has('runs:'+tile.key)?' open':''}><summary>${isBuild?'Build':'Run'} history table (${runs.length})</summary>${historyTableHtml(h.data.runs,isBuild)}</details>`;
  }
  const details=fixed?'':tile.inline?'<button class="btn" data-action="scroll-details">View cases ↓</button>':tile.href?`<a class="btn" href="${esc(tile.href)}">Open details →</a>`:'';
  const run=isBuild?'':`<button class="btn primary" data-action="run-tile" data-key="${esc(tile.key)}"${s.total?'':' disabled'}>Run ${plural(s.total,'case')}</button>`;
  const close=fixed?'':'<button class="icon-btn" style="display:inline-block" data-action="close-tile" aria-label="Close history">✕</button>';
  const liveRows=tileLiveCasesHtml(tile);
  return `<div class="card hp tone-${s.tone}" id="${fixed?'hp-'+esc(tile.key):'hp'}">
    <div class="card-head"><div><h2><span class="chip chip-${s.tone}"><span aria-hidden="true">${TONES[s.tone].icon}</span>${TONES[s.tone].label}</span> ${esc(tile.title)} · history</h2>${tile.sub?`<div class="muted small">${esc(tile.sub)}</div>`:''}</div><div class="hp-actions">${run}${details}${close}</div></div>
    ${liveRows}
    <div class="hp-body${h.loading&&h.data?' refreshing':''}">${body}</div></div>`;
}
function topFailingHtml(rows,isBuild){
  if(!rows.length)return '';
  return `<div class="top-fail"><h3>Most frequent failures</h3><ol>${rows.map(r=>`<li>${isBuild?`<span>${esc(r.name||r.key)}</span>`:`<button class="case-name" data-case="${esc(r.test_case_id)}">${esc(r.name)}</button>`}<span class="key small">${esc(r.key)}</span><span class="muted small">failed ${r.failures} of ${plural(r.runs,'run')} · last ${esc(when(r.last_failed_at))}</span></li>`).join('')}</ol></div>`;
}
function historyTableHtml(runs,isBuild){
  const rows=runs.map(r=>{const t=r.passed+r.failed+r.other;return `<tr${isBuild?'':` class="clickable" data-run="${esc(r.id)}"`}><td>${isBuild?esc(r.key):esc(r.name||r.key)}${isBuild?'':'<div class="key small">'+esc(r.key)+'</div>'}</td><td>${esc(when(r.created_at))}</td><td class="num">${r.passed}</td><td class="num">${r.failed}</td><td class="num">${r.other}</td><td class="num">${t?Math.round(r.passed/t*100)+'%':'—'}</td>${isBuild?'':`<td>${badge(r.status)}</td>`}</tr>`;}).join('');
  return `<div class="table-wrap"><table><thead><tr><th>${isBuild?'Build':'Run'}</th><th>Date</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Other</th><th class="num">Pass rate</th>${isBuild?'':'<th>Run status</th>'}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function drawCharts(){document.querySelectorAll('#content [data-chart]').forEach(host=>{const spec=state.charts.get(host.dataset.chart);if(spec&&spec.runs.length)Charts[spec.type](host,spec.runs,spec.opts);});}

// ---------------------------------------------------------------------------
// Case tables
// ---------------------------------------------------------------------------
function caseTable(cases){
  const shown=cases.slice(0,state.rowLimit);
  const allSelected=shown.length>0&&shown.every(c=>state.selected.has(c.id));
  const rows=shown.map(c=>{
    const st=c.last_status?{status:c.last_status}:null;
    const now=state.live.current.has(c.id),inRun=state.live.inRun.get(c.id);
    const status=now?'<span class="badge running"><span class="pulse running"></span>running</span>':badge(st)+(inRun?` <span class="muted small" title="Part of an active run">· ${inRun==='running'?'in run':'queued'}</span>`:'');
    return `<tr${now?' class="row-running"':''}><td><button class="case-name" data-case="${esc(c.id)}">${esc(c.name)}</button>${c._type==='sit'?' <span class="badge sit">SIT</span>':''}<div class="key small">${esc(c.key)}</div></td><td>${status}</td><td>${esc(c.execution_method||c.test_type||'—')}</td><td>${esc(secs(c.last_duration_ms))}</td><td class="muted small" title="${esc(when(c.last_at))}">${c.last_at?`<span data-ago="${esc(c.last_at)}">${ago(c.last_at)}</span>`:'Never'}</td><td><input type="checkbox" aria-label="Select ${esc(c.name)}" data-sel="${esc(c.id)}"${state.selected.has(c.id)?' checked':''}></td></tr>`;
  }).join('');
  const more=cases.length>shown.length?`<div class="more"><button class="btn" data-action="more">Show ${Math.min(ROWS,cases.length-shown.length)} more</button><span class="muted small">${shown.length} of ${cases.length} shown</span></div>`:'';
  return `<div class="table-wrap"><table><thead><tr><th>Test case</th><th>Status</th><th>Method</th><th>Duration</th><th>Last run</th><th><input type="checkbox" aria-label="Select all shown" data-selall="1"${allSelected?' checked':''}${shown.length?'':' disabled'}></th></tr></thead><tbody>${rows||'<tr><td colspan="6" class="empty">No cases.</td></tr>'}</tbody></table></div>${more}`;
}
function runSelLabel(){return 'Run selected'+(state.selected.size?' ('+state.selected.size+')':'');}
function caseSectionHtml(o){
  state.section={ids:o.cases.map(c=>c.id),suiteId:o.suiteId||null,label:o.label||o.title};
  const cases=filterCases(o.cases);
  return `<div class="card" id="details"><div class="card-head"><div><h2>${esc(o.title)}</h2>${o.sub?`<div class="muted small">${esc(o.sub)}</div>`:''}</div><div class="hp-actions">${o.clear?'<button class="btn" data-action="clear-suite">Show all cases</button>':''}<button class="btn" data-action="run-selected"${state.selected.size?'':' disabled'}>${runSelLabel()}</button><button class="btn" data-action="save-suite"${state.selected.size?'':' disabled'}>Save selected as suite${state.selected.size?' ('+state.selected.size+')':''}</button><button class="btn" data-action="schedule" data-what="section"${o.cases.length?'':' disabled'} title="Schedule the selected cases — or this whole list when nothing is selected">Schedule…</button><button class="btn ${o.sit?'sit':'primary'}" data-action="run-section"${o.cases.length?'':' disabled'}>${o.suiteId?'Run suite':'Run all'} (${o.cases.length})</button></div></div><div class="toolbar"><span class="muted small">${plural(cases.length,'case')}${state.search?' matching “'+esc(state.search)+'”':''}</span>${o.note?`<span class="muted small">${esc(o.note)}</span>`:''}</div>${caseTable(cases)}</div>`;
}

// ---------------------------------------------------------------------------
// Live runs (run screen building blocks)
// ---------------------------------------------------------------------------
function liveCardHtml(e){
  const stalled=isStalled(e);
  const cur=e.current_case_id&&state.idx&&state.idx.caseById.get(e.current_case_id);
  const suite=e.test_suite_id&&state.idx&&state.idx.suiteById.get(e.test_suite_id);
  const total=Math.max(e.total||0,e.done||0);
  const noWorker=!state.workers.some(workerFresh);
  const now=e.status==='running'?(cur?`Now running <b>${esc(cur.name)}</b>`:'Finishing up'):e.status==='queued'?(noWorker?'Waiting — no live worker connected':'Waiting for a worker to claim it'):'Preparing';
  return `<article class="live-card${stalled?' stalled':''}" data-run="${esc(e.id)}" tabindex="0" aria-label="Run ${esc(e.name||e.key)}, ${esc(e.status)}">
    <div class="live-head"><span class="pulse ${esc(e.status)}"></span><span class="run-key">${esc(e.name||e.key)}</span>${badge(e.status)}<span class="muted small">${esc(suite?suite.name:plural(total,'case'))} · ${esc(e.trigger_source||'manual')}</span><span class="live-elapsed" title="Elapsed"><span data-elapsed="${esc(e.started_at||e.created_at)}">${dur(serverNow()-ms(e.started_at||e.created_at))}</span></span></div>
    ${progressHtml(e,'big')}
    <div class="live-meta"><span><b>${e.done||0}</b> / ${total} done</span>${countsHtml(e)}</div>
    <div class="live-now">${stalled?`<span class="stall">Last activity <span data-ago="${esc(e.last_activity_at||e.started_at||e.created_at)}">${ago(e.last_activity_at||e.started_at||e.created_at)}</span> — the worker may have stopped.</span><button class="btn" data-action="cancel-run" data-id="${esc(e.id)}">Cancel run</button>`:now}</div>
  </article>`;
}
function liveStripHtml(){
  const a=activeRuns().filter(e=>!isStalled(e));
  if(!a.length)return '';
  return `<div class="live-strip">${a.slice(0,3).map(e=>`<a class="ls-item" href="#/run/${esc(e.id)}"><span class="pulse ${esc(e.status)}"></span><span class="run-key">${esc(e.name||e.key)}</span><span class="muted small">${e.done||0}/${Math.max(e.total||0,e.done||0)} done · ${e.failed||0} failed</span>${progressHtml(e,'thin')}<span class="small">Watch →</span></a>`).join('')}${a.length>3?`<a class="small" href="#/history">+${a.length-3} more running</a>`:''}</div>`;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------
function navItem(view,id,label,count,dot,cls){
  const active=(state.view===view&&(view==='type'?state.typeId===id:view==='sit'?state.sitGroupId===id:true))||(view==='history'&&state.view==='run');
  return '<button class="nav-item '+(active?(cls||'active'):'')+'" data-view="'+view+'" data-id="'+esc(id||'')+'">'+(dot!=null?'<span class="nav-dot '+dot+'"></span>':'')+'<span class="nav-label">'+esc(label)+'</span>'+(count!=null?'<span class="nav-count">'+count+'</span>':'')+'</button>';
}
// Tone dot for sidebar/nav items. In lazy mode we don't hold the full case
// list for a type, so the primary input is the rollup from /ui/overview-stats.
// Legacy call sites that still pass a case array fall through to the old path.
function toneDot(arg){
  if(arg&&typeof arg==='object'&&!Array.isArray(arg)&&arg.rollup){
    return TONES[tileStats({rollup:arg.rollup}).tone].dot;
  }
  return TONES[tileStats({cases:arg||[]}).tone].dot;
}
const toneDotForType=id=>{
  const r=state.overviewStats&&state.overviewStats.by_type&&state.overviewStats.by_type[id];
  if(r)return TONES[tileStats({rollup:r}).tone].dot;
  // Rollup not loaded yet (user hasn't opened Overview). Fall back to the
  // sparse cache so sidebar still shows a reasonable colour once some cases
  // have been pulled; otherwise muted.
  const cs=casesForType(id);
  return cs.length?toneDot(cs):'';
};
// Collapsible left-nav sections — accordion. Only one section is open at a
// time; a page refresh starts with every section collapsed and the user picks
// one. The in-memory `navOpenId` holds the user's explicit choice for this
// browser-tab session; the section containing the active view is forced open
// only until the user clicks any other section (then that one wins, and the
// view-based auto-open is only used again on the next full page load).
let navOpenId=null;
let navUserPicked=false;
function toggleNavSection(id){
  // Click an open section → collapse everything. Click a closed section →
  // open just that one.
  if(navOpenId===id){navOpenId=null;navUserPicked=true;}
  else{navOpenId=id;navUserPicked=true;}
  renderSideNav();
}
function navSection(id,label,items,forceOpen){
  // On the Home view every section is collapsed; the home board is the point
  // of the landing. Otherwise: the user's explicit pick wins; before any pick,
  // the section containing the active view opens by default.
  const atHome=state.view==='home';
  const open=!atHome&&(navOpenId===id||(!navUserPicked&&navOpenId===null&&forceOpen));
  const col=!open;
  return '<button class="nav-sec'+(col?' collapsed':'')+'" data-sec="'+id+'" aria-expanded="'+(!col)+'"><span class="nav-caret">'+(col?'▸':'▾')+'</span><span class="nav-label">'+esc(label)+'</span></button>'
    +'<div class="nav-group"'+(col?' hidden':'')+'>'+items+'</div>';
}
function renderSideNav(){
  // On the Home screen the left-hand nav is suppressed: the Home board is the
  // only choice point the user needs. The nav reappears automatically for any
  // other view (overview, test cases, runs, config, …) once an application has
  // been picked. The top app/env/version bar still renders in both modes.
  if(state.view==='home'){el('sideNav').innerHTML='';document.body.classList.add('home-only');return;}
  document.body.classList.remove('home-only');
  const tl=typeList();
  // KAN-2462: runs active in the other environments count too, so the badge never reads zero while something is running.
  const live=activeRuns().filter(e=>!isStalled(e)).length+(state.activeElsewhere||[]).reduce((n,g)=>n+(g.runs||0),0);
  const V=state.view;
  // Tests: everything about test content (cases, suites).
  // "New test case" is now a + New button on the Test cases page.
  // "Catalog coverage" and "In-container build" moved under Quality assurance.
  let h=navSection('tests','Tests',
    navItem('test-cases',null,'Test cases',totalCases()||null)+
    navItem('test-suites',null,'Test suites',state.suites.length||null)+
    navItem('test-suite-form',null,'New test suite'),
    ['test-cases','test-case-form','test-suites','test-suite-form'].includes(V));
  // Runs: everything about running cases. Create run is the single entry point
  // for kicking off or scheduling a run (merges the former "Schedule runs"
  // page). The old "Test runs" item is folded: Overview now hosts the summary
  // + a recent-runs section, and All runs keeps the paginated/filterable view.
  h+=navSection('runs','Runs',
    navItem('overview',null,'Overview')+
    navItem('workers',null,'Workers View',state.workers.filter(workerFresh).length||null)+
    navItem('runs-running',null,live?`Running now · ${live}`:'Running now',live||null,live?'blue pulse-dot':null)+
    navItem('create-run',null,'Create run')+
    navItem('runs-all',null,'All runs')+
    navItem('schedules',null,'Schedule runs',Array.isArray(state.schedules)?state.schedules.filter(s=>s.enabled&&s.application_key===state.appKey).length||null:null),
    ['overview','workers','runs-running','create-run','run','runs-all','schedules'].includes(V));
  // Defects: fixer-agent proposals, the per-run defect log, and the
  // cross-app dashboard — all rendered inside the main SPA shell (previously
  // the two defect items left the shell for /defect-log). Each item is a
  // first-class view so the sidebar stays visible when the user is drilling
  // through defects.
  h+=navSection('defects','Defects',
    navItem('fixes',null,'Fix log',Array.isArray(state.fixProposals)?state.fixProposals.filter(p=>p.status==='pending'||p.status==='claimed').length||null:null)+
    navItem('defect-log',null,'Defect log',Array.isArray(state.defectLog&&state.defectLog.rows)?state.defectLog.rows.length||null:null)+
    navItem('defect-dashboard',null,'Defect dashboard')+
    `<a class="nav-item" href="/work">Code work</a>`,
    ['fixes','defect-log','defect-dashboard'].includes(V));
  // Reports: reports, insights and the defect log (defects are the engine's "findings" report).
  h+=navSection('reports','Reports',
    navItem('dashboard',null,'Dashboard')+
    navItem('reports',null,'Reports')+
    navItem('insights',null,'Quality insights'),
    ['dashboard','reports','insights'].includes(V));
  // Settings: retention, applications, environments, infrastructure. The run-
  // configuration items (retention / timeouts / per-type retention / circuit
  // breaker / auto-fix / remote triggers) are separate submenu entries so each
  // card has its own page and its own Save button.
  h+=navSection('settings','Settings',
    navItem('config-retention',null,'Run retention')+
    navItem('config-timeouts',null,'Test case run timeout')+
    navItem('config-per-type-retention',null,'Past runs retained per test type')+
    navItem('config-circuit-breaker',null,'Failure circuit breaker')+
    navItem('config-auto-fix',null,'Auto-fix & fixer agent')+
    navItem('config-insights',null,'Quality insights')+
    navItem('config-remote-triggers',null,'Remote execution triggers')+
    navItem('config-apps',null,'Applications',state.applications.length||null)+
    navItem('config-envs',null,'Environments',state.environments.length||null)+
    navItem('config-infra',null,'Infrastructure',null,infraNavDot()),
    ['config-retention','config-timeouts','config-per-type-retention','config-circuit-breaker','config-auto-fix','config-insights','config-remote-triggers','config-apps','config-envs','config-infra'].includes(V));
  // The engine's own self-test cases are a single body of QC — they verify
  // the engine itself. Collapse every one of them under Quality control
  // regardless of their test_type's declared category. Any other application
  // keeps the usual QA/QC split.
  const engineOnly=state.appKey==='gavriq-test-engine';
  // Sidebar counts come from the fast counts endpoint when it has arrived so
  // the number is right the moment the sidebar paints — toneDot still looks at
  // the full case list for its colour because that needs per-case status.
  const typeItem=t=>navItem('type',t.id,t.title,countForType(t.id),toneDotForType(t.id));
  const qaTypeItems=engineOnly?'':tl.filter(t=>t.category==='qa').map(typeItem).join('');
  const qcTypeItems=engineOnly?tl.map(typeItem).join(''):tl.filter(t=>t.category!=='qa').map(typeItem).join('');
  // Quality assurance also hosts the two cross-cutting QA views: in-container builds
  // (unit / commit-gate / release-gate tests the app repo reports to the engine) and
  // the plain-language catalog coverage audit. They used to live under Runs / Tests;
  // the user asked for them to be grouped with QA so there is one place to see
  // everything that reports on test quality for the application.
  const qaCrossCutting=
    navItem('builds',null,'In-container build',state.build?state.build.total:null,TONES[tileStats({kind:'build'}).tone].dot)+
    navItem('catalog-coverage',null,'Catalog coverage',state.coverage?state.coverage.with_findings||null:null,state.coverage&&state.coverage.by_severity.high?'red':state.coverage&&state.coverage.by_severity.medium?'amber':null);
  const qaItems=qaCrossCutting+qaTypeItems;
  h+=navSection('qa',CAT.qa,qaItems,['builds','catalog-coverage'].includes(V));
  // SIT console lives under Quality control. The entries are always shown — an empty list
  // when nothing is seeded is fine; the entry explains what is here.
  // Lazy mode: use the per-type rollup count for "All SIT cases"; per-SIT-group
  // counts fall back to the local sparse cache (unknown until the user opens
  // Overview or the SIT page, in which case the SIT group tiles have been
  // populated by their respective fetches).
  const sitAllN=countForType('sit');
  const sitItems=navItem('sit-all',null,'All SIT cases',sitAllN||null,sitAllN?'blue':null,'active-sit')+
    SIT_GROUPS.map(g=>{const cs=(state.idx&&state.idx.sitGroupCases.get(g.id))||[];return navItem('sit',g.id,g.title,cs.length||null,cs.length?toneDot(cs):null,'active-sit');}).join('');
  h+=navSection('qc',CAT.qc,qcTypeItems+sitItems,V==='sit'||V==='sit-all');
  if(!tl.some(t=>t.id==='selenium-baseline'))h+=navSection('baseline','Selenium Baseline',navItem('baseline',null,'Selenium Baseline',countForType('selenium-baseline')||null,toneDotForType('selenium-baseline')),V==='baseline');
  el('sideNav').innerHTML=h;
}
function overviewGroups(){
  const tl=typeList();
  // Lazy-loading contract: Overview tiles paint from the per-type rollup
  // (/ui/overview-stats) + the counts endpoint. The sparse cache is still
  // threaded through so the live-run chip can light tiles whose cases have
  // been pulled by another view.
  const rollupOf=id=>state.overviewStats&&state.overviewStats.by_type&&state.overviewStats.by_type[id];
  const typeTile=t=>({key:'type:'+t.id,title:t.title,sub:t.summary,cases:casesForType(t.id),rollup:rollupOf(t.id),total:countForType(t.id),href:'#/type/'+encodeURIComponent(t.id)});
  const more=[];
  if(!tl.some(t=>t.id==='selenium-baseline'))more.push({key:'baseline',title:'Selenium Baseline',sub:'Selenium GUI automation baseline checks.',cases:casesForType('selenium-baseline'),rollup:rollupOf('selenium-baseline'),total:countForType('selenium-baseline'),href:'#/baseline'});
  more.push({key:'build',kind:'build',title:'In-container build',sub:'Reported by CI; not re-run by the engine.',href:'#/builds'});
  const otherCount=countForType('other');
  if(otherCount>0)more.push({key:'type:other',title:'Uncategorised',sub:'Cases with no type tag or typed suite.',cases:casesForType('other'),rollup:rollupOf('other'),total:otherCount,href:'#/type/other'});
  const groups=[];
  const sitTotal=countForType('sit');
  if(sitTotal>0)groups.push({title:'SIT console',sub:'Post-deploy packs by area',tiles:SIT_GROUPS.map(g=>({key:'sit:'+g.id,title:g.title,sub:g.summary,cases:(state.idx&&state.idx.sitGroupCases.get(g.id))||[],href:'#/sit/'+g.id,accent:'sit'}))});
  // Engine self-test cases all sit under QC on the Overview tile board, same as the sidebar.
  const engineOnly=state.appKey==='gavriq-test-engine';
  if(engineOnly){
    groups.push({title:CAT.qc,sub:'Engine self-tests',tiles:tl.map(typeTile)});
  }else{
    groups.push(
      {title:CAT.qa,tiles:tl.filter(t=>t.category==='qa').map(typeTile)},
      {title:CAT.qc,tiles:tl.filter(t=>t.category!=='qa').map(typeTile)},
    );
  }
  groups.push({title:'Baselines & builds',tiles:more});
  return groups;
}
function summarySubTabsHtml(){
  // Group every overview section under the four sub-tabs the user asked for.
  // A section whose title matches CAT.qa goes under "Quality assurance";
  // CAT.qc under "Quality control"; "SIT console" under its own tab; the
  // leftover "Baselines & builds" section under its own.
  const groups=overviewGroups();
  const buckets={qa:[],qc:[],sit:[],baselines:[]};
  for(const g of groups){
    const title=String(g.title||'');
    if(title==='SIT console')buckets.sit.push(g);
    else if(title==='Baselines & builds')buckets.baselines.push(g);
    else if(title===CAT.qa)buckets.qa.push(g);
    else if(title===CAT.qc)buckets.qc.push(g);
    else buckets.qc.push(g);
  }
  // Default to the first non-empty bucket if the current one has nothing to show.
  const sub=state.summarySub||'qa';
  const order=['qa','qc','sit','baselines'];
  const active=buckets[sub]&&buckets[sub].length?sub:(order.find(k=>buckets[k]&&buckets[k].length)||'qa');
  if(active!==state.summarySub)state.summarySub=active;
  const labelOf=k=>({qa:CAT.qa,qc:CAT.qc,sit:'SIT console',baselines:'Baselines & builds'})[k];
  const countOf=k=>buckets[k].reduce((n,g)=>n+((g.tiles||[]).length),0);
  const btn=k=>`<button class="tab-btn${active===k?' active':''}" data-action="summary-sub" data-sub="${k}"${buckets[k].length?'':' disabled'}>${esc(labelOf(k))}${buckets[k].length?' <span class="muted small">· '+countOf(k)+'</span>':''}</button>`;
  const bar=`<div class="tabs" style="margin:12px 0 10px">${order.map(btn).join('')}</div>`;
  const body=(buckets[active]||[]).map(tileGroupHtml).join('');
  return bar+body;
}
function overviewTabsHtml(_live){
  // The former Running now and Run by test type tabs have been retired:
  //  - Running now lives at #/runs-running (its own sidebar entry).
  //  - Run by test type folds into #/create-run (its scope picker covers it).
  // The Overview is now a single Summary surface; no tab strip needed.
  return '';
}
// Deploy actions bar + current deployment progress — shared across every
// overview tab (summary, running, types) so the user never loses sight of the
// current deploy→run→teardown stage, whichever tab they are on. Clicking a
// stage opens its live log or per-case progress right under the bar.
function overviewActionsAndStatusHtml({runAllCount}={}){
  const all=runAllCount==null?totalCases():runAllCount;
  const live=activeRuns();
  const appName=(state.applications.find(a=>a.key===state.appKey)||{}).name||state.appKey||'application';
  const env=currentEnv(),managed=!!(env&&env.infra),stackSt=managed?stackState(env):null;
  const defaultRef=(managed&&env&&env.infra&&env.infra.default_ref)||'main';
  const chosenVersion=(state.appVersion||defaultRef);
  const mode=state.deployMode||'deploy_run_teardown';
  const opt=(v,l,t)=>`<option value="${v}"${mode===v?' selected':''} title="${esc(t)}">${l}</option>`;
  const tearBtn=managed&&(stackSt==='up'||stackSt==='failed'||stackSt==='unknown')?`<button class="btn" data-action="infra-teardown" data-id="${esc(env.id)}" data-name="${esc(env.name||env.key)}" data-active="${live.length}" title="Take the Docker stack down now — it is deployed again on the next deploy or run">⏏ Tear down</button>`:'';
  const cyc=state.cycleRun&&state.cycleRun.status==='running';
  const cancelBtn=live.length?`<button class="btn" data-action="cancel-all-runs" title="Cancel every run in progress for ${esc(appName)} on ${esc(envName())}">⏹ Cancel runs (${live.length})</button>`:'';
  const iters=Math.max(1,Math.min(100,state.cycleIterations||1));
  const isLoop=mode==='deploy_run_teardown_loop'||mode==='clean_cycle';
  const iterInput=isLoop||cyc?`<label class="muted small" style="display:inline-flex;align-items:center;gap:4px">× <input type="number" id="cycleIterations" min="1" max="100" value="${iters}" style="width:56px" aria-label="iterations" title="How many deploy → run → tear down cycles"${cyc?' disabled':''}></label>`:'';
  const deployBtnLabel=mode==='clean_cycle'?`▶ Clean cycle (${iters}×)`
    :mode==='deploy_run_teardown_loop'?`▶ Start cycle (${iters}×)`
    :`⇪ Deploy`;
  const deployBtnTitle=mode==='clean_cycle'
    ?`Tear down whatever is there, prune Docker (dangling images, old build cache, stopped containers), then deploy the selected version (with every dependency the compose stack brings up), run everything, tear down — repeat ${iters} times`
    :mode==='deploy_run_teardown_loop'
    ?`Deploy the selected version, run everything, tear down — repeat ${iters} times (cancel any time)`
    :`Deploy the selected version to the selected environment`;
  // Run everything / Run selected types used to live here. Overview is now a
  // read-only board — the single entry point for starting a run is the
  // "+ Create run" button (which opens #/create-run with scope + env + version
  // + run type + when-now/schedule all in one form). The "Run by test type"
  // tab's selected types are passed as a preset into Create run.
  const onTypes=state.overviewTab==='types';
  const typesCount=[...(state.selectedTypes||[])].reduce((n,id)=>n+casesForType(id).length,0);
  const createRunHref=onTypes&&state.selectedTypes&&state.selectedTypes.size?`#/create-run?scope=types`:'#/create-run';
  const runBtn=`<a class="btn primary" href="${esc(createRunHref)}" title="${onTypes?`Create a run for ${typesCount} cases across the selected types`:`Create a run (now or scheduled) for ${esc(appName)} on ${esc(envName())}`}">+ Create run${onTypes&&typesCount?' ('+typesCount+' cases)':''}</a>`;
  const schedBtn='';
  // Target picker + version picker, inline with the deploy actions. These used
  // to live in the top chrome; moving them here keeps the choice next to the
  // button that fires it and lets the top bar focus on identity + search.
  const envOpts=(state.environments||[]).map(e=>`<option value="${esc(e.id)}"${e.id===state.envId?' selected':''}>${esc(e.name||e.key)}</option>`).join('')||'<option value="">No environment</option>';
  const envPicker=`<label class="muted small" style="display:inline-flex;align-items:center;gap:4px">Env <select id="ovEnvSelect" aria-label="Target environment" title="Where to run / deploy">${envOpts}</select></label>`;
  const facetVersions=(state.runsList&&state.runsList.facets&&state.runsList.facets.versions)||[];
  const versions=[defaultRef,...facetVersions,chosenVersion].filter((v,i,a)=>v&&a.indexOf(v)===i);
  const versionOpts=versions.map(v=>`<option value="${esc(v)}"${v===chosenVersion?' selected':''}>${esc(v)}</option>`).join('');
  const versionPicker=`<label class="muted small" style="display:inline-flex;align-items:center;gap:4px">Version <select id="ovVersionSelect" aria-label="Branch / tag / version to deploy and run" title="Which branch, tag or version this run / deploy targets">${versionOpts}</select></label>`;
  // Overview actions bar: identity (app on env + stack chip) + the env/version
  // pickers (so the operator can switch target before jumping into Create run)
  // + the single "+ Create run" entry point. Tear-down + Cancel runs are kept
  // here because they are management actions (not run-creation), and they are
  // only visible when there is something to tear down / cancel.
  const head=`<div class="group-head first"><h2>${esc(appName)} <span class="muted small">on ${esc(envName())}</span> ${managed?stackChipHtml(env,'Docker stack: '+stackSt):''}</h2><div class="hp-actions">${envPicker}${versionPicker}${runBtn}${cancelBtn}${tearBtn}</div></div>`;
  return head+cycleRunHtml()+deployStatusHtml();
}
// ---- Overview health charts (GET /api/v1/ui/overview-insights) ----------------------------------------------------------------------------------
// 1. how many of each case's last 10 runs passed (share of cases, with the running total from 10 down)  2. why cases fail now
// 3. how busy the workers were over the last 24 hours                                                    4. skipped cases and what each waits for
// The charts are drawn from the server's numbers only; each has a table behind "Show as table", and every mark has a hover title.
async function loadOverviewInsights(force){
  const cur=state.overviewInsights;
  if(cur&&cur._loading)return;
  if(!force&&cur&&cur._app===state.appKey&&cur._env===state.envId&&Date.now()-(cur._at||0)<OVERVIEW_REFRESH_MS)return;
  state.overviewInsights={...(cur||{}),_loading:true};
  try{
    const d=(await api('/api/v1/ui/overview-insights'+appQuery()+envQuery())).data||{};
    state.overviewInsights={data:d,_app:state.appKey,_env:state.envId,_at:Date.now(),_loading:false};
  }catch(e){state.overviewInsights={...(state.overviewInsights||{}),_loading:false,_at:Date.now(),error:e.message};}
  if(state.view==='overview')renderCurrentView();
}
const ovN=n=>Number(n||0).toLocaleString();
const ovPct=x=>{const p=Number(x||0)*100;return (p>0&&p<1?p.toFixed(1):Math.round(p))+'%';};
const ovClock=iso=>new Date(iso).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
function ovCard(id,title,sub,body,wide){return `<section class="card${wide?' wide':''}" id="${id}"><div class="ov-card-head"><h3>${esc(title)}</h3><p class="muted small">${sub}</p></div><div class="ov-card-body">${body}</div></section>`;}

/** The Test cases list with only the cases that have min..max passes among their last 10 runs (testbench.js applyHashFilters). */
const ovPassesHref=(min,max)=>'#/test-cases?passes='+(max==null||max===min?min:min+'-'+max);
// 1. Pass history: bars = share of the cases that have run with exactly k passes in their last 10 runs; line = share with k or more (one axis, 0-100%).
function ovPassHistoryHtml(h){
  if(!h||!h.ran)return '<div class="muted small">No case has a result yet on this environment.</div>';
  const W=560,H=250,L=40,R=14,T=16,B=48,pw=W-L-R,ph=H-T-B,band=pw/11,bw=band*0.62;
  const x=i=>L+band*i+band/2,y=s=>T+ph*(1-s);
  let g='';
  for(const p of [0,.25,.5,.75,1])g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${y(p)}" y2="${y(p)}"/><text x="${L-6}" y="${y(p)+4}" text-anchor="end">${Math.round(p*100)}%</text>`;
  let bars='',lab='',hit='',pts=[];
  h.buckets.forEach((b,i)=>{
    const top=y(b.share),bh=Math.max(b.cases?2:0,T+ph-top);
    const tip=`${b.passes} of the last 10 runs passed: ${ovN(b.cases)} cases (${ovPct(b.share)} of the cases that have run). ${b.passes} or more: ${ovPct(b.at_least_share)}.`;
    bars+=`<rect x="${x(i)-bw/2}" y="${T+ph-bh}" width="${bw}" height="${bh}" rx="3" fill="var(--viz-rate)"/>`;
    if(b.share>=0.04&&Math.abs(y(b.share)-y(b.at_least_share))>=16)lab+=`<text class="lab" x="${x(i)}" y="${T+ph-bh-5}" text-anchor="middle">${ovN(b.cases)}</text>`;
    lab+=`<text x="${x(i)}" y="${H-B+16}" text-anchor="middle">${b.passes}</text>`;
    pts.push([x(i),y(b.at_least_share),b]);
    hit+=`<a href="${ovPassesHref(b.passes)}" aria-label="${esc(tip)} Open these cases."><rect x="${x(i)-band/2}" y="${T}" width="${band}" height="${ph}" fill="transparent" style="cursor:pointer"><title>${esc(tip)} Click to list these cases.</title></rect></a>`;
  });
  const line=`<polyline fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" points="${pts.map(p=>p[0]+','+p[1]).join(' ')}"/>`+
    pts.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--gold)" stroke="var(--panel)" stroke-width="2"/>`).join('')+
    pts.filter(p=>[10,7,5].includes(p[2].passes)).map(p=>{const left=p[2].passes===5;return `<text class="lab" x="${left?p[0]-9:p[0]}" y="${p[1]-(left?8:9)}" text-anchor="${left?'end':'middle'}">${p[2].passes}+ : ${ovPct(p[2].at_least_share)}</text>`;}).join('');
  const svg=`<svg class="ov-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of cases by how many of their last 10 runs passed">${g}<line class="axis" x1="${L}" x2="${W-R}" y1="${T+ph}" y2="${T+ph}"/>${bars}${line}${lab}<text x="${L+pw/2}" y="${H-6}" text-anchor="middle">runs that passed, out of the case's last 10</text>${hit}</svg>`;
  const b10=h.buckets[0],b9=h.buckets[1];
  const stats=`<div class="ov-stats"><a href="${ovPassesHref(10)}" title="List the cases whose last 10 runs all passed"><b>${ovN(b10.cases)}</b> passed all 10</a><a href="${ovPassesHref(9,10)}" title="List the cases with 9 or 10 passes in their last 10 runs"><b>${ovN(b10.cases+b9.cases)}</b> passed 9 or more (${ovPct(b9.at_least_share)})</a><span><b>${ovN(h.every_run_passed)}</b> passed every run they have had (${ovPct(h.every_run_passed/h.ran)})</span><span><b>${ovN(h.flaky)}</b> flaky: failed lately, passing now</span></div>`;
  const legend=`<div class="ov-legend"><span><i style="background:var(--viz-rate)"></i>cases with exactly this many passes</span><span><i class="ln" style="background:var(--gold)"></i>running total: this many or more</span></div>`;
  const note=`<div class="muted small">${ovN(h.fewer_than_10_runs)} of ${ovN(h.ran)} cases have fewer than 10 runs so far, so their count is of the runs they have (more runs are on the way). ${h.never_run?ovN(h.never_run)+' cases have not run at all and are not in the chart.':''}</div>`;
  const table=`<details class="ov-table"><summary>Show as table</summary><table><thead><tr><th>Passes in last 10 runs</th><th class="num">Cases</th><th class="num">Share</th><th class="num">This many or more</th></tr></thead><tbody>${h.buckets.map(b=>`<tr><td><a href="${ovPassesHref(b.passes)}">${b.passes} of 10</a></td><td class="num"><a href="${ovPassesHref(b.passes)}" title="List these cases">${ovN(b.cases)}</a></td><td class="num">${ovPct(b.share)}</td><td class="num">${ovPct(b.at_least_share)}</td></tr>`).join('')}</tbody></table></details>`;
  return stats+legend+svg+note+table;
}

// 2. Why cases fail now: one bar per cause (plain words), the commonest messages of each behind it.
function ovReasonsHtml(f){
  if(!f||!f.failing)return '<div class="muted small">No case is failing right now.</div>';
  const max=Math.max(...f.reasons.map(r=>r.cases),1);
  const rows=f.reasons.map(r=>`<details class="ov-reason"><summary title="${esc(r.plain)}"><span class="ov-r-label">${esc(r.label)}</span><span class="ov-r-bar"><i style="width:${Math.max(2,Math.round(r.cases/max*100))}%"></i></span><span class="ov-r-n"><b>${ovN(r.cases)}</b> · ${ovPct(r.share)}</span></summary><div class="muted small ov-r-plain">${esc(r.plain)}</div>${r.examples.length?`<ul class="ov-r-ex">${r.examples.map(e=>`<li><span class="muted small">${ovN(e.cases)} case${e.cases===1?'':'s'}</span> ${esc(e.text)}</li>`).join('')}</ul>`:''}</details>`).join('');
  return `<div class="ov-stats"><span><b>${ovN(f.failing)}</b> cases fail now</span></div>${rows}<div class="muted small" style="margin-top:6px">Click a cause for the commonest messages. A case is counted once, under the cause of its latest failure.</div>`;
}

// 3. Workers over the last 24 hours: each bar is half an hour; its height is the share of worker time that had work on it.
function ovWorkerUsageHtml(u){
  if(!u||!u.buckets||!u.buckets.length)return '<div class="muted small">No worker activity in the last 24 hours.</div>';
  const W=760,H=220,L=40,R=10,T=12,B=36,pw=W-L-R,ph=H-T-B,n=u.buckets.length,band=pw/n,bw=Math.max(3,band*0.74),y=s=>T+ph*(1-s);
  let g='';
  for(const p of [0,.25,.5,.75,1])g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${y(p)}" y2="${y(p)}"/><text x="${L-6}" y="${y(p)+4}" text-anchor="end">${Math.round(p*100)}%</text>`;
  let bars='',hit='',xl='';
  u.buckets.forEach((b,i)=>{
    const cx=L+band*i+band/2,bh=Math.max(b.utilisation>0?1.5:0,ph*b.utilisation);
    const t0=new Date(b.at),t1=new Date(t0.getTime()+u.bucket_minutes*60000);
    const tip=`${ovClock(t0)}–${ovClock(t1)} · ${b.busy_avg.toFixed(1)} of ${u.fleet} workers busy (${ovPct(b.utilisation)}) · ${ovN(b.results)} results, ${ovN(b.passed)} passed`;
    bars+=`<rect x="${cx-bw/2}" y="${T+ph-bh}" width="${bw}" height="${bh}" rx="2" fill="var(--viz-rate)"${b.utilisation<0.1?' fill-opacity=".55"':''}/>`;
    hit+=`<rect x="${cx-band/2}" y="${T}" width="${band}" height="${ph}" fill="transparent"><title>${esc(tip)}</title></rect>`;
    if(i%8===0)xl+=`<text x="${cx}" y="${H-B+16}" text-anchor="middle">${ovClock(t0)}</text>`;
  });
  const avgLine=`<line x1="${L}" x2="${W-R}" y1="${y(u.avg_utilisation)}" y2="${y(u.avg_utilisation)}" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="5 4"/><text class="lab" x="${L+6}" y="${y(u.avg_utilisation)-6}" text-anchor="start">average ${ovPct(u.avg_utilisation)}</text>`;
  const svg=`<svg class="ov-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of worker time in use, every half hour for the last 24 hours">${g}<line class="axis" x1="${L}" x2="${W-R}" y1="${T+ph}" y2="${T+ph}"/>${bars}${avgLine}${xl}${hit}</svg>`;
  const pk=u.peak;
  const stats=`<div class="ov-stats"><span><b>${ovPct(u.avg_utilisation)}</b> of worker time had work (${u.avg_busy.toFixed(1)} of ${u.fleet} workers busy on average)</span>${pk?`<span>peak <b>${ovPct(pk.utilisation)}</b> at ${ovClock(pk.at)}</span>`:''}<span><b>${u.quiet_hours.toFixed(1)}</b> hours under 10%</span></div>`;
  const legend=`<div class="ov-legend"><span><i style="background:var(--viz-rate)"></i>share of the ${u.fleet} workers' time that had a test running (every half hour)</span><span><i class="ln" style="background:var(--gold)"></i>24-hour average</span></div>`;
  const table=`<details class="ov-table"><summary>Show as table</summary><table><thead><tr><th>From</th><th class="num">Workers busy</th><th class="num">Share of time</th><th class="num">Results</th><th class="num">Passed</th></tr></thead><tbody>${u.buckets.slice().reverse().map(b=>`<tr><td>${esc(new Date(b.at).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}))}</td><td class="num">${b.busy_avg.toFixed(1)}</td><td class="num">${ovPct(b.utilisation)}</td><td class="num">${ovN(b.results)}</td><td class="num">${ovN(b.passed)}</td></tr>`).join('')}</tbody></table></details>`;
  return stats+legend+svg+table;
}

// 4. Skipped cases grouped by what each waits for, and what clears it.
function ovSkippedHtml(s){
  if(!s||!s.total)return '<div class="muted small">No case is skipped.</div>';
  const who={engine:'Engine (automatic)',application:'Fix in the application',you:'Set up on this stack'};
  const rows=s.groups.map(g=>`<tr><td><b>${esc(g.label)}</b><div class="muted small">${g.examples.map(k=>`<a href="#/case/${encodeURIComponent(k)}">${esc(k.length>56?k.slice(0,54)+'…':k)}</a>`).join(' · ')}${g.cases>g.examples.length?' …':''}</div></td><td class="num"><b>${ovN(g.cases)}</b></td><td>${esc(g.clears)}</td><td class="muted small">${esc(who[g.owner]||g.owner)}</td></tr>`).join('');
  return `<div class="muted small" style="margin-bottom:6px"><b>${ovN(s.total)}</b> cases have no verdict. They are run again before anything else; what stays skipped waits for the thing named here, and does not hold up the failing cases.</div><div class="table-wrap"><table><thead><tr><th>Waiting for</th><th class="num">Cases</th><th>What clears it</th><th>Who</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function overviewInsightsHtml(){
  const oi=state.overviewInsights,d=oi&&oi.data;
  const head=`<div class="group-head first"><div><h2>Health at a glance</h2><span class="muted small">${d?`Updated <span data-ago="${esc(d.generated_at)}">${ago(d.generated_at)}</span> · ${esc(envName())}`:(oi&&oi.error?'Could not load: '+esc(oi.error):'Loading…')}</span></div></div>`;
  if(!d)return head+(oi&&oi.error?'':'<div class="ov-insights"><div class="card"><div class="ov-card-body"><div class="skel" style="height:220px"></div></div></div></div>');
  return head+`<div class="ov-insights">`+
    ovCard('ov-pass-history','How many of the last 10 runs passed','Every case that has run, by the number of passes among its last 10 runs. Bars: share of cases with exactly that many. Line: share with that many or more. <a href="#/test-cases?passes=0-10">Open these cases in Test cases</a>; click a bar or a count to list only the cases with that many passes.',ovPassHistoryHtml(d.pass_history))+
    ovCard('ov-fail-reasons','Why cases fail','The cause of the latest failure of each failing case, most common first.',ovReasonsHtml(d.failure_reasons))+
    ovCard('ov-worker-usage','How well the workers were used, last 24 hours','Every half hour: how much of the workers\' time had a test running. Gaps are time the workers had nothing to do, or work waited for room on the machine.',ovWorkerUsageHtml(d.worker_usage),true)+
    ovCard('ov-skipped','Skipped cases: what each is waiting for','A skipped case has no verdict. Re-running comes first; when it skips again, the reason it records is what is listed here.',ovSkippedHtml(d.skipped),true)+
  `</div>`;
}

function renderOverview(){
  el('viewTitle').textContent='Overview';
  if(!state.loaded){el('content').innerHTML=skeletonHtml();return;}
  const live=activeRuns();
  let h='';
  // Deploy actions bar + cycle progress + deploy stage tile — the operator
  // always sees them. Running now and Run by test type have moved out of
  // the Overview (dedicated sidebar entries) so there is no tab strip.
  {const at=state.overviewStats&&state.overviewStats._at,busy=!!(state.overviewStats&&state.overviewStats._loading);
    h+=`<div class="ov-refresh" style="display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-bottom:6px"><span class="muted small">${at?`Updated <span data-ago="${esc(new Date(at).toISOString())}">${ago(new Date(at).toISOString())}</span> · refreshes every ${OVERVIEW_REFRESH_MS/1000}s and when a run finishes`:'Loading…'}</span><button class="btn" data-action="overview-refresh"${busy?' disabled':''}>${busy?'Refreshing…':'↻ Refresh'}</button></div>`;}
  h+=overviewActionsAndStatusHtml();
  // Restore the consolidated repository status summary above the focused live
  // work list. The case catalogue itself remains behind its normal views.
  {
    const byType=(state.overviewStats&&state.overviewStats.by_type)||{};
    const roll={total:0,passed:0,failed:0,other:0,never:0,lastAt:null};
    for(const t of Object.values(byType)){roll.total+=Number(t.total||0);roll.passed+=Number(t.passed||0);roll.failed+=Number(t.failed||0);roll.other+=Number(t.other||0);roll.never+=Number(t.never||0);if(t.lastAt&&(!roll.lastAt||t.lastAt>roll.lastAt))roll.lastAt=t.lastAt;}
    if(!roll.total)roll.total=totalCases();
    const all=tileStats({rollup:roll}),hot=live.filter(e=>!isStalled(e)).length,b=state.build;
    h+='<div class="kpi-grid">'+
      kpi('All cases',all.total,'passing + failing + skipped + never run')+
      kpiRun('Passing',all.passed,'latest result passed',all.passed?'green':'','passed')+
      kpiRun('Failing',all.failed,'latest result failed',all.failed?'red':'','failed')+
      kpiRun('Skipped',all.other,'latest result skipped or blocked, no verdict yet',all.other?'amber':'','skipped')+
      kpiRun('Never run',all.never,'no result on '+esc(envName()),'','never_run')+
      gpwWorkerTile()+
      kpi('Active runs',hot,`${state.stats.runs_7d||0} runs in the last 7 days`,hot?'amber':'')+
      kpi('Last build',b?esc(String(b.build_id).slice(0,14)):'—',b?`${b.passed} passed · ${b.failed} failed (in-container)`:'no CI results yet','sm'+(b&&b.failed?' red':''))+
    '</div>';
    h+=overviewInsightsHtml();
    if(state.search)h+=overviewSearchHtml();
    h+=legendHtml()+summarySubTabsHtml()+overviewRecentRunsHtml();
  }
  const running=(state.executions||[]).filter(e=>e.status==='running');
  const mode=state.overviewRunningMode||'list';
  h+=`<div class="group-head"><div><h2>Test cases running now</h2><span class="muted small">${running.length} active executions on ${esc(envName())}</span></div><div class="hp-actions"><button class="btn${mode==='list'?' primary':''}" data-action="overview-running-mode" data-mode="list">List</button><button class="btn${mode==='cards'?' primary':''}" data-action="overview-running-mode" data-mode="cards">Cards</button><a class="btn" href="#/workers">Workers View →</a></div></div>`;
  const runningRows=running.map(e=>`<a class="card" style="display:block;margin-bottom:8px" href="#/run/${esc(e.run_id||e.id)}"><b>${esc(e.current_case_name||e.current_case_key||'Starting next case')}</b><span class="muted small"> · ${esc(e.current_case_key||'')} · ${esc((state.workers.find(w=>w.id===e.worker_id)||{}).name||e.worker_id||'Waiting')} · ${Number(e.done||0)}/${Number(e.total||0)} complete</span></a>`);
  h+=running.length?(mode==='list'?`<div class="card"><div class="table-wrap"><table><thead><tr><th>Test case running</th><th>Worker</th><th>Progress</th><th>Run</th></tr></thead><tbody>${running.map(e=>`<tr><td><a href="#/run/${esc(e.run_id||e.id)}">${esc(e.current_case_name||e.current_case_key||'Starting next case')}</a><div class="muted small">${esc(e.current_case_key||'')}</div></td><td>${esc((state.workers.find(w=>w.id===e.worker_id)||{}).name||e.worker_id||'Waiting')}</td><td>${Number(e.done||0)}/${Number(e.total||0)}</td><td><a href="#/run/${esc(e.run_id||e.id)}">Open →</a></td></tr>`).join('')}</tbody></table></div></div>`:`<div>${runningRows.join('')}</div>`):'<div class="card empty">No test cases are running right now.</div>';
  el('content').innerHTML=h;
}
function overviewRecentRunsHtml(){
  const rl=state.runsList||{rows:[],loaded:false,loading:false};
  if(!rl.loaded&&!rl.loading){loadRunsList(true);}
  const rows=(rl.rows||[]).slice(0,10);
  if(!rows.length){
    if(rl.loading)return `<div class="group-head"><h2>Recent runs</h2></div><div class="card"><div class="hp-body"><div class="skel" style="height:80px"></div></div></div>`;
    return `<div class="group-head"><h2>Recent runs</h2><a class="btn" href="#/runs-all">All runs →</a></div><div class="card empty">No runs have been queued yet. Create one with <a href="#/create-run">+ Create run</a>.</div>`;
  }
  const tbody=rows.map(r=>{
    const st=badge(r.status||'queued');
    const start=r.started_at||r.created_at;
    const elapsed=r.finished_at?dur(ms(r.finished_at)-ms(start)):(ACTIVE.has(String(r.status))?`<span data-elapsed="${esc(start)}">${dur(serverNow()-ms(start))}</span>`:'—');
    const name=esc(r.name||r.key||'Run');
    // Cumulative count across every worker in this run_group: done / total,
    // plus pass / fail / queued chips.
    const total=Number(r.total||0),done=Number(r.done||0),passed=Number(r.passed||0),failed=Number(r.failed||0),queued=Number(r.queued||Math.max(0,total-done));
    const workers=Number(r.executions||1);
    const workersChip=workers>1?` <span class="chip" title="${workers} worker executions in this run">${workers}×</span>`:'';
    const counts=`<span class="counts"><span><span class="kdot pass"></span><b>${passed}</b> pass</span><span><span class="kdot fail"></span><b>${failed}</b> fail</span>${queued?`<span><span class="kdot other"></span><b>${queued}</b> queued</span>`:''}</span>`;
    return `<tr data-run="${esc(r.id)}" class="clickable"><td><a href="#/run/${esc(r.id)}">${name}</a>${workersChip}<div class="muted small">${esc(r.key||'')}</div></td><td>${st}</td><td class="num">${done}/${total}</td><td>${counts}</td><td class="muted small">${esc(r.environment_name||r.environment_key||'—')}</td><td class="muted small">${esc(r.trigger_source||'manual')}</td><td class="muted small">${esc(r.application_version||'—')}</td><td class="muted small">${esc(when(start))}</td><td class="num">${elapsed}</td></tr>`;
  }).join('');
  return `<div class="group-head" style="margin-top:24px"><h2>Recent runs <span class="muted small">cumulative across workers · one row per run</span></h2><a class="btn" href="#/runs-all">All runs (${rl.total||rows.length}) →</a></div><div class="card"><div class="table-wrap"><table><thead><tr><th>Run</th><th>Status</th><th class="num">Done</th><th>Pass / Fail / Queued</th><th>Environment</th><th>Trigger</th><th>App version</th><th>Started</th><th>Duration</th></tr></thead><tbody>${tbody}</tbody></table></div></div>`;
}
function typeRunSelectorHtml(){
  const tl=typeList();
  const rows=tl.map(t=>{
    const n=casesForType(t.id).length;
    return `<label class="type-check"><input type="checkbox" data-typesel="${esc(t.id)}"${state.selectedTypes.has(t.id)?' checked':''}${n?'':' disabled'}> ${esc(t.title)} <span class="muted small">(${n})</span></label>`;
  }).join('');
  const total=[...state.selectedTypes].reduce((n,id)=>n+casesForType(id).length,0);
  // Run / Schedule buttons live in the shared action bar above (one row).
  return `<div class="card"><div class="card-head"><div><h2>Run by test type</h2><div class="muted small">Select one or more test types; use <b>Run selected types</b> above to run every case in them together${total?' ('+total+' cases)':''}.</div></div></div><div class="hp-body"><div class="type-check-grid">${rows}</div></div></div>`;
}
function suiteTile(s,accent){return {key:'suite:'+s.id,suiteId:s.id,title:s.name||s.key,sub:s.key,cases:casesInSuite(s.id),inline:true,accent};}
function renderTypeView(typeId){
  const t=typeList().find(x=>x.id===typeId)||{title:typeTitle(typeId),summary:''};
  el('viewTitle').textContent=t.title;
  if(typeId==='recordAndPlay')return renderRecordAndPlayPane(t);
  const suites=suitesForType(typeId);
  const total=countForType(typeId);
  // Suites row (if present) still relies on summary data for its per-tile status
  // breakdown; it renders empty-looking tiles until summary lands.
  const tiles=suites.length?suites.map(s=>suiteTile(s)):[{key:'type:'+typeId,title:t.title,sub:t.summary,cases:casesForType(typeId),total,inline:true}];
  const sel=suites.find(s=>s.id===state.suiteId)||null;
  // The case list at the bottom now pages from /api/v1/ui/cases — it never
  // downloads the whole type unless the user scrolls through it. The old
  // in-memory slice (which capped effectively at 1000 after 10 Show-more
  // clicks) is gone.
  const head=liveStripHtml()+statsRowHtml(casesForType(typeId),t.summary)+
    tileGroupHtml({title:suites.length?'Suites':'Cases',sub:suites.length?`${plural(suites.length,'suite')} · select a tile for its run history`:'No suites — grouped by type tag',tiles});
  // Reset the pager when switching type or suite.
  const scopeKey=`type:${typeId}:suite:${sel?sel.id:''}`;
  if(!state.typePage||state.typePage.scopeKey!==scopeKey){
    state.typePage={scopeKey,typeId,suiteId:sel?sel.id:null,title:sel?sel.name:`${t.title} — all cases`,sub:sel?sel.key:'',rows:[],total:null,offset:0,pageSize:50,loading:false,search:'',loaded:false};
    loadTypeCasesPage(true);
  }
  el('content').innerHTML=head+typeCasesSectionHtml();
}
async function loadTypeCasesPage(reset){
  const p=state.typePage;if(!p)return;
  // A fresh request supersedes any in-flight one — the user may be typing in
  // the search box and we only want the latest response to survive.
  const reqId=(p.reqSeq=(p.reqSeq||0)+1);
  if(reset){p.rows=[];p.offset=0;p.loaded=false;}
  p.loading=true;
  if(state.view==='type'||state.view==='baseline')renderCurrentView();
  try{
    const url='/api/v1/ui/cases'+appQuery()+envQuery()
      +'&limit='+p.pageSize
      +'&offset='+p.offset
      +(p.typeId?'&type_id='+encodeURIComponent(p.typeId):'')
      +(p.suiteId?'&suite_id='+encodeURIComponent(p.suiteId):'')
      +(p.search?'&q='+encodeURIComponent(p.search):'');
    const res=await api(url);
    if(reqId!==p.reqSeq)return; // a newer request has already run — this response is stale
    p.rows=reset?(res.data||[]):p.rows.concat(res.data||[]);
    p.total=Number(res.total||0);
    p.offset=p.rows.length;
    p.loaded=true;
    hydrateCases(res.data||[]);
  }catch(e){if(reqId===p.reqSeq)p.error=e.message;}
  finally{if(reqId===p.reqSeq)p.loading=false;}
  if(state.view==='type'||state.view==='baseline')renderCurrentView();
}
function typeCasesSectionHtml(){
  const p=state.typePage;if(!p)return '';
  const total=p.total==null?'…':p.total;
  const rows=p.rows.map(c=>{
    const st=c.last_status?badge({status:c.last_status}):'<span class="badge never">Never run</span>';
    const dur=c.last_duration_ms?secs(c.last_duration_ms):'';
    return `<tr><td><a href="#/case/${esc(c.id)}">${esc(c.name||c.key)}</a><div class="key small">${esc(c.key)}</div></td><td>${esc(c.execution_method||'')}</td><td>${st}</td><td>${esc(dur)}</td><td class="muted small">${esc(c.last_at?when(c.last_at):'—')}</td></tr>`;
  }).join('');
  const bar=`<div class="toolbar" style="border:none;padding:6px 0 10px;gap:8px;align-items:center;flex-wrap:wrap">
    <input type="search" data-action="type-search" placeholder="Search within these cases…" value="${esc(p.search||'')}" style="flex:1 1 240px;max-width:360px">
    <span class="muted small">${p.rows.length} of ${total} loaded</span>
  </div>`;
  const more=p.rows.length<Number(p.total||0)
    ?`<div class="more"><button class="btn" data-action="type-more"${p.loading?' disabled':''}>${p.loading?'Loading…':`Load next ${p.pageSize}`}</button></div>`
    :'';
  const body=p.loaded&&!p.rows.length?'<div class="empty">No cases match these filters.</div>'
    :(p.rows.length?`<div class="table-wrap"><table><thead><tr><th>Case</th><th>Method</th><th>Latest</th><th>Duration</th><th>Last run</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<div class="hp-loading"><div class="skel" style="height:120px"></div></div>');
  return `<div class="card"><div class="card-head"><h2>${esc(p.title)}</h2><span class="muted small">${esc(p.sub||'')}</span></div><div class="hp-body">${bar}${body}${more}</div></div>`;
}

// Record & play: the pane is the record form itself. Existing recordings sit
// in a compact right rail so the user can jump back to one.
function renderRecordAndPlayPane(t){
  const cases=casesForType('recordAndPlay');
  const header=`<div class="card" style="margin:0 0 10px"><div class="card-head"><div><h2 style="margin:0">Record & play</h2><div class="muted small">${esc(t.summary||'')} · ${plural(cases.length,'recording')} saved</div></div></div></div>`;
  const form=renderRecordNewView({compact:true});
  const list=cases.length?`<div class="card" style="margin:0"><div class="card-head"><div><h3 style="margin:0;font-size:13px">Existing recordings</h3></div></div><div class="hp-body" style="display:grid;gap:6px">${cases.map(c=>`<a class="tb-chip" href="#/case/${esc(c.id)}" title="${esc(c.name||c.key)}" style="display:block;padding:6px 8px"><div style="font-weight:600">${esc(c.name||c.key)}</div><div class="muted small">${esc(c.key)} · ${(c.steps||[]).length||0} steps</div></a>`).join('')}</div></div>`:'<div class="muted small" style="padding:12px">No recordings yet. Fill the form on the left to make the first one.</div>';
  el('content').innerHTML=header+`<div class="tb-layout suite-two" style="gap:16px"><div>${form}</div><div>${list}</div></div>`;
  startRecordAgentPoll();
}

// Record & play: queue a recording to the host agent (visible browser) or import a pasted script.
const RECORD_BROWSERS=['chromium','firefox','webkit'];
function recordAgentBanner(){
  const r=state.record;const a=r.agent;
  if(!a)return '<div class="muted small">Checking host record agent…</div>';
  if(!a.online){
    const starting=r.agentStarting?' · <span class="muted small">starting…</span>':'';
    const err=r.agentStartError?`<div class="muted small" style="color:#c62828;margin-top:4px">${esc(r.agentStartError)}</div>`:'';
    return `<div class="card" style="margin:0;padding:10px;border:1px solid var(--line);background:var(--panel2)">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <div style="flex:1;min-width:200px"><b>Host record agent is not running on this machine.</b><div class="muted small">A real browser can only open when the host agent is up. Click to start it; the infra-agent on this machine will spawn it.</div></div>
        <button class="btn primary" data-action="record-agent-start" ${r.agentStarting?'disabled':''}>Start host record agent${starting}</button>
      </div>${err}
    </div>`;
  }
  const bs=(a.browsers||[]).join(', ')||'(none installed)';
  const sel=r.browser;
  const missing=sel&&!a.browsers.includes(sel);
  return `<div class="muted small">Host agent connected${a.machine?' on <b>'+esc(a.machine)+'</b>':''} · installed browsers: ${esc(bs)}${missing?' · <span style="color:#c62828"><b>'+esc(sel)+'</b> is not installed — <code>npx playwright install '+esc(sel)+'</code> on this machine</span>':''}</div>`;
}
function renderRecordNewView(opts){
  opts=opts||{};
  el('viewTitle').textContent=opts.compact?'':'Record a new case';
  const r=state.record;
  const s=r.session;
  const busy=r.saving;
  const recording=s&&(s.state==='queued'||s.state==='launching'||s.state==='recording');
  const done=s&&s.state==='done';
  const a=r.agent||{online:false,browsers:[]};
  const sel=r.browser||'chromium';
  const canStart=state.appKey&&a.online&&a.browsers.includes(sel)&&!recording&&!done;
  const browserPick=RECORD_BROWSERS.map(b=>{
    const installed=a.browsers.includes(b);
    const disabled=!installed||recording;
    return `<label class="type-check" title="${installed?'':b+' is not installed on your machine'}"><input type="radio" name="recBrowser" value="${b}" ${sel===b?'checked':''} ${disabled?'disabled':''} data-action="record-pick-browser"> ${b}${installed?'':' (not installed)'}</label>`;
  }).join('');
  const modeTab=(id,label)=>`<button class="tab-btn${r.mode===id?' active':''}" data-action="record-mode" data-mode="${id}">${label}</button>`;
  const spawnForm=`
    <div class="hp-body" style="display:grid;gap:10px">
      ${recordAgentBanner()}
      <label style="display:grid;gap:4px">
        <span class="muted small">Starting URL</span>
        <input type="url" id="recUrl" value="${esc(r.url)}" placeholder="https://..." required ${recording?'disabled':''}>
      </label>
      <div style="display:grid;gap:4px">
        <span class="muted small">Browser</span>
        <div class="type-check-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${browserPick}</div>
      </div>
      <label style="display:grid;gap:4px">
        <span class="muted small">Title (optional — the engine fills one from the URL)</span>
        <input type="text" id="recTitle" value="${esc(r.title)}" placeholder="e.g. Operator approves a tenant invoice" ${recording?'disabled':''}>
      </label>
      <label style="display:grid;gap:4px">
        <span class="muted small">Pre-existing data this flow depends on (optional — e.g. a logged-in operator, an open order in state X)</span>
        <textarea id="recPrecond" rows="3" placeholder="Describe anything that must already be in the system before a replay can succeed." ${recording?'disabled':''}>${esc(r.preconditions)}</textarea>
      </label>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${!s?`<button class="btn primary" data-action="record-start" ${canStart?'':'disabled'} title="${canStart?'Open '+sel+' on this machine with the URL above':'Pre-flight: agent + installed browser + URL required'}">Start recording in ${esc(sel)}</button>`:''}
        ${s&&!r.lastCaseId?`<button class="btn primary" data-action="record-stop" ${busy?'disabled':''}>${done?'Save as a case':'Stop & save as a case'}</button>`:''}
        ${s&&!r.lastCaseId&&!done?`<button class="btn" data-action="record-cancel">Cancel</button>`:''}
        ${r.lastCaseId?`<a class="btn primary" href="#/case/${esc(r.lastCaseId)}">Open the recorded case →</a>`:''}
        ${s?`<button class="btn" data-action="record-reset">Record another</button>`:''}
      </div>
      ${s?`<div class="muted small">Session <code>${esc(s.id)}</code> · state <b>${esc(s.state)}</b>${s.message?' · '+esc(s.message):''}${s.snapshot?' · snapshot: “'+esc(s.snapshot.title||'(no title)')+'”':''}</div>`:''}
      ${recording?'<p class="muted small">A real '+esc(sel)+' window should be opening on this machine. Click, type and navigate exactly the way a user would. When you are done, <b>close that browser window</b> — the engine then saves the recording. You can also click <b>Stop &amp; save</b> above.</p>':''}
      ${recording&&s&&s.live_steps&&s.live_steps.length?`<div class="card" style="margin:4px 0;padding:8px"><div class="muted small" style="margin-bottom:4px">Live steps · ${esc(String(s.live_step_count||s.live_steps.length))} captured so far</div><ol style="margin:0;padding-left:20px;font-size:13px">${s.live_steps.map(ls=>`<li><span class="muted small">[${esc(ls.action)}]</span> ${esc(ls.text||'')}</li>`).join('')}</ol></div>`:''}
      ${done&&!r.review&&!r.lastCaseId?'<p class="muted small">The browser closed. Click <b>Save as a case</b> to parse the recording — you will see the steps and can amend them before committing.</p>':''}
      ${r.error?`<div class="banner">${esc(r.error)}</div>`:''}
      ${r.warnings&&r.warnings.length?`<details><summary class="muted small">${plural(r.warnings.length,'line')} the engine could not translate</summary><ul class="muted small">${r.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></details>`:''}
      ${r.review?recordReviewHtml():''}
    </div>`;
  const importForm=`
    <div class="hp-body" style="display:grid;gap:10px">
      <p class="muted small">If the host agent is not available, record on your own machine with <code>npx playwright codegen &lt;url&gt;</code> and paste the TypeScript it writes here. The engine extracts the URL, actions and data as plain-language steps and creates a case.</p>
      <label style="display:grid;gap:4px">
        <span class="muted small">Starting URL (optional — read from the <code>page.goto</code> if present)</span>
        <input type="url" id="recUrl" value="${esc(r.url)}" placeholder="https://..." ${busy?'disabled':''}>
      </label>
      <label style="display:grid;gap:4px">
        <span class="muted small">Title (optional)</span>
        <input type="text" id="recTitle" value="${esc(r.title)}" placeholder="e.g. Operator approves a tenant invoice" ${busy?'disabled':''}>
      </label>
      <label style="display:grid;gap:4px">
        <span class="muted small">Pre-existing data this flow depends on (optional)</span>
        <textarea id="recPrecond" rows="3" placeholder="Describe anything that must already be in the system before a replay can succeed." ${busy?'disabled':''}>${esc(r.preconditions)}</textarea>
      </label>
      <label style="display:grid;gap:4px">
        <span class="muted small">Codegen output (the full <code>test('test', async ({ page }) =&gt; {...})</code>)</span>
        <textarea id="recScript" rows="10" style="font-family:monospace;font-size:12px" ${busy?'disabled':''} placeholder="await page.goto('https://...');\nawait page.getByLabel('Username').fill('analyst');\n...">${esc(r.script)}</textarea>
      </label>
      <div class="row" style="gap:8px">
        <button class="btn primary" data-action="record-import" ${state.appKey&&!busy?'':'disabled'}>Create case from script</button>
      </div>
      ${r.error?`<div class="banner">${esc(r.error)}</div>`:''}
      ${r.warnings&&r.warnings.length?`<details><summary class="muted small">${plural(r.warnings.length,'line')} the engine could not translate</summary><ul class="muted small">${r.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></details>`:''}
    </div>`;
  const header=opts.compact?'':`<div class="card"><div class="card-head"><div><h2 style="margin:0">Record a new case</h2><div class="muted small">The recording lands under <a href="#/type/recordAndPlay">Record &amp; play</a> on ${esc(state.appKey||'the current application')}.</div></div></div></div>`;
  const body=`<div class="card" style="margin:0 0 10px"><div style="display:flex;gap:4px;padding:8px 12px 0">${modeTab('spawn','Record in a real browser')}${modeTab('import','Import a pasted codegen script')}</div>${r.mode==='import'?importForm:spawnForm}</div>`;
  if(opts.compact)return body;
  el('content').innerHTML=header+body;
  startRecordAgentPoll();
}

// Review+amend list for a finished recording. Each step is an editable row;
// Save as a case sends the (possibly edited) steps to /record/:id/commit.
function recordReviewHtml(){
  const r=state.record;
  if(!r.review)return '';
  const steps=r.review.steps;
  const rows=steps.map((st,i)=>{
    if(st._deleted)return `<div class="muted small" style="padding:6px;text-decoration:line-through">Step ${i+1} removed — <button class="btn" style="padding:1px 6px;font-size:11px" data-action="record-undelete-step" data-i="${i}">restore</button></div>`;
    const sel=st.selector?`<label style="display:grid;gap:2px"><span class="muted small">Selector</span><input type="text" id="recStepSel-${i}" value="${esc(st.selector)}" style="font-family:monospace;font-size:12px"></label>`:'';
    return `<div class="card" style="margin:0;padding:8px;display:grid;gap:6px">
      <div class="row" style="justify-content:space-between;align-items:center"><div><b>Step ${i+1}</b> · <span class="muted small">[${esc(st.action)}]</span></div><button class="btn" style="padding:1px 6px;font-size:11px" data-action="record-delete-step" data-i="${i}" title="Remove this step from the saved case">Remove</button></div>
      <label style="display:grid;gap:2px"><span class="muted small">What is done</span><input type="text" id="recStepText-${i}" value="${esc(st.text||'')}"></label>
      <label style="display:grid;gap:2px"><span class="muted small">What should happen</span><input type="text" id="recStepExpected-${i}" value="${esc(st.expected||'')}"></label>
      ${st.testData!==undefined?`<label style="display:grid;gap:2px"><span class="muted small">Data used</span><input type="text" id="recStepData-${i}" value="${esc(st.testData||'')}"></label>`:''}
      ${sel}
    </div>`;
  }).join('');
  const live=steps.filter(s=>!s._deleted).length;
  const draftKey=r.session&&r.session.draft_case_key;
  const draftId=r.session&&r.session.draft_case_id;
  const draftAlert=draftKey?`<div class="card" style="margin:0 0 8px;padding:8px 10px;background:#fff7ed;border:1px solid #f59e0b;color:#92400e">
    <b>The recording was auto-saved as a draft</b> — <a href="#/case/${esc(draftId)}">${esc(draftKey)}</a>. Review the steps below (edit, remove, add preconditions) and click <b>Save as a case</b> to activate it so it joins the Record &amp; play suite. If you close this tab without saving, the draft stays in the catalog as a draft.
  </div>`:'';
  return `<div class="card" style="margin:8px 0 0;padding:10px">
    ${draftAlert}
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
      <div><h3 style="margin:0;font-size:14px">Review the recorded steps · ${esc(String(live))} of ${esc(String(steps.length))}</h3><div class="muted small">Edit anything before saving as a test case. Auto-assertions sit at the end — remove any that look wrong.</div></div>
      <div class="row" style="gap:8px">
        <button class="btn primary" data-action="record-commit" ${state.record.saving?'disabled':''}>Save as a case</button>
      </div>
    </div>
    <div style="display:grid;gap:8px">${rows}</div>
  </div>`;
}
function recordUndeleteStep(i){
  const r=state.record;if(!r.review||!r.review.steps[i])return;
  r.review.steps[i]._deleted=false;renderCurrentView();
}

// Poll /api/v1/record/agent while the record form or type page is visible, so
// the "agent connected" and installed-browser list stay fresh without reload.
// Also look for any adoptable session (started outside this tab, or left over
// after a reload) so the review+save flow is always available where the
// engine has state waiting for it.
async function recordAgentCheck(){
  try{const res=await api('/api/v1/record/agent');state.record.agent=res.data;}catch(e){state.record.agent={online:false,browsers:[]};}
  await recordAdoptPending();
  if(state.view==='record-new'||(state.view==='type'&&state.typeId==='recordAndPlay'))renderCurrentView();
}
async function recordAdoptPending(){
  const r=state.record;
  // Nothing to adopt if we already have a session in flight or in review.
  if(r.lastCaseId||r.review||(r.session&&r.session.state!=='done'&&r.session.state!=='error'&&r.session.state!=='cancelled'))return;
  if(!state.appKey)return;
  try{
    const res=await api('/api/v1/record/sessions/pending-ui?application_key='+encodeURIComponent(state.appKey));
    const list=res.data||[];
    if(!list.length)return;
    const s=list[0];
    // Skip anything we already saw and dismissed.
    if(r.session&&r.session.id===s.id&&r.review===null&&(s.state==='done'||s.state==='cancelled'||s.state==='error'))return;
    r.session=s;
    if(s.state==='queued'||s.state==='launching'||s.state==='recording'){
      if(!r.poll)r.poll=setInterval(recordPoll,1500);
    }else if(s.state==='done'&&!r.review){
      // Pull the parsed preview so the review panel renders.
      try{
        const stop=await postJson('/api/v1/record/'+encodeURIComponent(s.id)+'/stop',{});
        const d=stop.data||stop;
        r.session=d.session||s;
        r.warnings=d.warnings||[];
        r.review={steps:(d.steps||[]).map(x=>({...x})),startUrl:d.start_url||s.url};
        // Alert the user that the recording has been auto-saved as a draft and
        // only needs a review+Save to join the suite as an active case.
        const dk=r.session&&r.session.draft_case_key;
        if(dk&&!r._alertedDraft){toast('Recording auto-saved as draft '+dk+' — review & Save to activate','#/case/'+r.session.draft_case_id);r._alertedDraft=true;}
      }catch(e){/* ignore */}
    }
  }catch(e){/* ignore */}
}
function startRecordAgentPoll(){
  if(state.record.agentPoll)return;
  recordAgentCheck();
  state.record.agentPoll=setInterval(recordAgentCheck,3000);
}
function stopRecordAgentPoll(){
  if(state.record.agentPoll){clearInterval(state.record.agentPoll);state.record.agentPoll=null;}
}
function recordStateFromForm(){
  const r=state.record;
  const u=el('recUrl');if(u)r.url=u.value;
  const t=el('recTitle');if(t)r.title=t.value;
  const pc=el('recPrecond');if(pc)r.preconditions=pc.value;
  const sc=el('recScript');if(sc)r.script=sc.value;
}
async function recordPoll(){
  const r=state.record;
  if(!r.session)return;
  try{
    const res=await api('/api/v1/record/'+encodeURIComponent(r.session.id));
    r.session=res.data;
    if(['done','error','cancelled'].includes(r.session.state)){clearInterval(r.poll);r.poll=null;renderCurrentView();return;}
  }catch(err){r.error=err.message;clearInterval(r.poll);r.poll=null;}
  if(state.view==='record-new'||(state.view==='type'&&state.typeId==='recordAndPlay'))renderCurrentView();
}
async function recordStart(){
  recordStateFromForm();
  const r=state.record;
  if(!r.url){r.error='A starting URL is required.';renderCurrentView();return;}
  r.error='';r.warnings=[];r.lastCaseId=null;
  try{
    const res=await postJson('/api/v1/record/start',{url:r.url,application_key:state.appKey,browser:r.browser||'chromium'});
    r.session=res.data;
    if(r.poll)clearInterval(r.poll);
    r.poll=setInterval(recordPoll,1500);
    renderCurrentView();
  }catch(err){
    r.error=err.message;
    renderCurrentView();
  }
}
async function recordCancel(){
  const r=state.record;
  if(!r.session)return;
  try{await postJson('/api/v1/record/'+encodeURIComponent(r.session.id)+'/cancel',{});}catch(e){}
  if(r.poll){clearInterval(r.poll);r.poll=null;}
  r.session=null;renderCurrentView();
}
async function recordAgentStart(){
  const r=state.record;
  r.agentStarting=true;r.agentStartError='';renderCurrentView();
  try{
    await postJson('/api/v1/record/agent/start',{});
    // The agent takes a moment to spawn and heartbeat; let the 3s poll pick it up.
    setTimeout(recordAgentCheck,1500);
  }catch(err){
    r.agentStartError=err.message;
  }finally{
    r.agentStarting=false;
    renderCurrentView();
  }
}
// recordStop now fetches a preview — the parsed steps the user reviews and can
// amend before committing. recordCommit sends the final steps to the server.
async function recordStop(){
  recordStateFromForm();
  const r=state.record;
  if(!r.session){r.error='No active recording session.';renderCurrentView();return;}
  r.saving=true;r.error='';renderCurrentView();
  try{
    const res=await postJson('/api/v1/record/'+encodeURIComponent(r.session.id)+'/stop',{});
    const d=res.data||res;
    r.session=d.session||{...r.session,state:'done'};
    r.warnings=d.warnings||[];
    r.review={steps:(d.steps||[]).map(s=>({...s})),startUrl:d.start_url||r.url};
    r.saving=false;
    if(r.poll){clearInterval(r.poll);r.poll=null;}
    renderCurrentView();
  }catch(err){
    r.saving=false;
    r.error=err.message;
    renderCurrentView();
  }
}
async function recordCommit(){
  recordStateFromForm();
  const r=state.record;
  if(!r.review||!r.session){r.error='Nothing to save.';renderCurrentView();return;}
  r.saving=true;r.error='';renderCurrentView();
  // Collect any edits from the step inputs.
  const steps=r.review.steps.map((s,i)=>{
    const t=el('recStepText-'+i);const e=el('recStepExpected-'+i);const d=el('recStepData-'+i);const sel=el('recStepSel-'+i);
    return {...s,
      text:t?t.value:s.text,
      expected:e?e.value:s.expected,
      testData:d?d.value:s.testData,
      selector:sel&&sel.value?sel.value:s.selector,
    };
  }).filter(s=>!s._deleted);
  try{
    const res=await postJson('/api/v1/record/'+encodeURIComponent(r.session.id)+'/commit',{application_key:state.appKey,title:r.title,preconditions:r.preconditions,steps});
    r.lastCaseId=res.data.id;
    r.warnings=res.warnings||[];
    r.review=null;
    r.saving=false;
    toast('Recording saved as '+(res.data.key||res.data.name),'#/case/'+res.data.id);
    location.hash='#/case/'+res.data.id;
    state.record={...state.record,url:'',title:'',script:'',preconditions:''};
  }catch(err){
    r.saving=false;
    r.error=err.message;
    renderCurrentView();
  }
}
function recordDeleteStep(i){
  const r=state.record;if(!r.review||!r.review.steps[i])return;
  r.review.steps[i]._deleted=true;renderCurrentView();
}
async function recordImport(){
  recordStateFromForm();
  const r=state.record;
  if(!r.script.trim()){r.error='Paste a codegen script first.';renderCurrentView();return;}
  r.saving=true;r.error='';r.warnings=[];renderCurrentView();
  try{
    const res=await postJson('/api/v1/record/import',{script:r.script,application_key:state.appKey,url:r.url,title:r.title,preconditions:r.preconditions});
    r.lastCaseId=res.data.id;
    r.warnings=res.warnings||[];
    r.saving=false;
    toast('Recording imported as '+(res.data.key||res.data.name),'#/case/'+res.data.id);
    location.hash='#/case/'+res.data.id;
    state.record={...state.record,url:'',title:'',script:''};
  }catch(err){
    r.saving=false;
    r.error=err.message;
    renderCurrentView();
  }
}
function recordReset(){
  if(state.record.poll)clearInterval(state.record.poll);
  const keep={mode:state.record.mode,browser:state.record.browser,agent:state.record.agent,agentPoll:state.record.agentPoll};
  state.record={...keep,url:'',title:'',preconditions:'',session:null,status:'',saving:false,error:'',warnings:[],script:'',poll:null};
  renderCurrentView();
}
async function recordImportBrowser(){/* reserved: import tab reuses the picker */}
function renderSitView(groupId){
  const g=groupId?SIT_GROUPS.find(x=>x.id===groupId):null;
  el('viewTitle').textContent=g?('SIT · '+g.title):'SIT console · All cases';
  if(!state.loaded){el('content').innerHTML=skeletonHtml();return;}
  let h=liveStripHtml();
  if(!g){
    const tiles=SIT_GROUPS.map(x=>({key:'sit:'+x.id,title:x.title,sub:x.summary,cases:state.idx.sitGroupCases.get(x.id)||[],href:'#/sit/'+x.id,accent:'sit'}));
    h+=statsRowHtml(sitCases(),'imported SIT definitions')+tileGroupHtml({title:'SIT areas',sub:'select a tile for its run history',tiles})+caseSectionHtml({title:'All SIT cases',cases:sitCases(),sit:true,label:'SIT selection'});
  }else{
    const suites=state.idx.sitGroupSuites.get(g.id)||[];
    const groupCases=state.idx.sitGroupCases.get(g.id)||[];
    const sel=suites.find(s=>s.id===state.suiteId)||null;
    const tiles=suites.length?suites.map(s=>suiteTile(s,'sit')):[{key:'sit:'+g.id,title:g.title,sub:g.summary,cases:groupCases,inline:true,accent:'sit'}];
    h+=statsRowHtml(groupCases,g.summary)+tileGroupHtml({title:'SIT suites',sub:suites.length?`${plural(suites.length,'suite')} · select a tile for its run history`:'',tiles})+
      caseSectionHtml({title:sel?(sel.name||sel.key):`${g.title} — all cases`,sub:sel?sel.key:'',cases:sel?casesInSuite(sel.id):groupCases,suiteId:sel&&sel.id,clear:!!sel,sit:true,label:sel?(sel.name||sel.key):'SIT '+g.title,note:suites.length?'':'No SIT suites in this area yet — set IMPORT_SIT=true and redeploy.'});
  }
  el('content').innerHTML=h;
}
function runsFilterBarHtml(){
  const f=state.runsFilter;
  const envOptions='<option value="">All environments</option>'+state.environments.map(e=>`<option value="${esc(e.id)}"${f.environment_id===e.id?' selected':''}>${esc(e.name||e.key)}</option>`).join('');
  const statuses=['','queued','preparing','running','passed','failed','skipped','blocked','cancelled','error','timed_out'];
  const statusOptions=statuses.map(s=>`<option value="${s}"${f.status===s?' selected':''}>${s?esc(s.replace(/_/g,' ')):'All statuses'}</option>`).join('');
  const facets=(state.runsList&&state.runsList.facets)||{triggers:[],versions:[]};
  const triggers=['',...(facets.triggers||[])];
  const triggerOptions=triggers.map(t=>`<option value="${esc(t)}"${f.trigger_source===t?' selected':''}>${t?esc(t):'All triggers'}</option>`).join('');
  const versions=['',...(facets.versions||[])];
  const versionOptions=versions.map(v=>`<option value="${esc(v)}"${f.application_version===v?' selected':''}>${v?esc(v):'All versions'}</option>`).join('');
  const active=f.environment_id||f.status||f.trigger_source||f.application_version||f.from||f.to;
  return `<div class="toolbar" style="flex-wrap:wrap">
    <select id="runsEnvFilter" aria-label="Filter by environment">${envOptions}</select>
    <select id="runsStatusFilter" aria-label="Filter by status">${statusOptions}</select>
    <select id="runsTriggerFilter" aria-label="Filter by trigger source">${triggerOptions}</select>
    <select id="runsVersionFilter" aria-label="Filter by application version" title="e.g. main, a branch name, a tag — populated from past runs">${versionOptions}</select>
    <input type="date" id="runsFromFilter" value="${esc(f.from)}" aria-label="From date">
    <span class="muted small">to</span>
    <input type="date" id="runsToFilter" value="${esc(f.to)}" aria-label="To date">
    <button class="btn" data-action="apply-run-filters">Apply</button>
    ${active?'<button class="btn" data-action="clear-run-filters">Clear filters</button>':''}
  </div>`;
}
function runsTableHtml(){
  const rl=state.runsList;
  const sel=state.runsSel||new Set();
  const allChecked=rl.rows.length>0&&rl.rows.every(e=>sel.has(e.id));
  const rows=rl.rows.map(e=>{
    const end=e.finished_at?ms(e.finished_at):null,start=ms(e.started_at||e.created_at);
    const running=ACTIVE.has(String(e.status));
    const durVal=running?`<span data-elapsed="${esc(e.started_at||e.created_at)}">${dur(serverNow()-start)}</span>`:end?dur(end-start):'—';
    const picked=sel.has(e.id);
    return `<tr class="clickable${picked?' row-picked':''}" data-run="${esc(e.id)}">
      <td class="runs-pick" onclick="event.stopPropagation()"><input type="checkbox" data-run-pick="${esc(e.id)}"${picked?' checked':''} aria-label="Select run ${esc(e.key)}"></td>
      <td>${esc(e.name||e.key)}<div class="key small">${esc(e.key)}</div></td>
      <td>${badge(e.status)}</td>
      <td style="min-width:150px">${progressHtml(e,'thin')}</td>
      <td class="small nowrap">${countsHtml(e)}</td>
      <td class="muted small">${esc(e.application_name||'—')}</td>
      <td class="muted small">${esc(e.application_version||'—')}</td>
      <td class="muted small">${esc(e.environment_name||'—')}</td>
      <td class="muted small">${esc(e.trigger_source||'—')}</td>
      <td class="muted small" title="${esc(when(e.created_at))}">${e.created_at?`<span data-ago="${esc(e.created_at)}">${ago(e.created_at)}</span>`:'—'}</td>
      <td class="muted small">${e.finished_at?esc(when(e.finished_at)):'—'}</td>
      <td class="muted small">${durVal}</td></tr>`;
  }).join('');
  if(rl.error)return `<div class="empty">Could not load runs: ${esc(rl.error)}</div>`;
  if(!rl.loaded)return '<div class="hp-loading"><div class="skel" style="height:160px"></div></div>';
  if(!rows)return '<div class="empty">No executions match these filters.</div>';
  // How many of the selected rows are still in a cancellable state — a row's
  // "live" status comes from the ui/runs feed (queued/preparing/running).
  const CANCELLABLE=new Set(['queued','preparing','running','claiming']);
  const cancellableSel=rl.rows.filter(r=>sel.has(r.id)&&CANCELLABLE.has(String(r.status||'').toLowerCase())).length;
  const batchBar=`<div class="toolbar" style="border:none;padding:6px 0 0;align-items:center">
    <span class="muted small">${sel.size} selected${cancellableSel?` · ${cancellableSel} cancellable`:''}</span>
    <span class="spacer" style="flex:1"></span>
    <button class="btn" data-action="runs-clear-sel"${sel.size?'':' disabled'}>Clear selection</button>
    <button class="btn" data-action="runs-cancel-selected"${cancellableSel?'':' disabled'} title="Cancel the queued/running runs in the selection">⏹ Cancel selected${cancellableSel?' ('+cancellableSel+')':''}</button>
    <button class="btn" data-action="runs-delete-selected"${sel.size?'':' disabled'} style="border-color:var(--red);color:var(--red)">Delete selected${sel.size?' ('+sel.size+')':''}</button>
  </div>`;
  const curSize=[25,50,75,100,200].includes(Number(state.runsPageSize))?Number(state.runsPageSize):25;
  const sizeOpts=[25,50,75,100,200].map(n=>`<option value="${n}"${n===curSize?' selected':''}>${n}</option>`).join('');
  const sizePicker=`<label class="muted small" style="display:inline-flex;align-items:center;gap:6px">Rows per page <select data-action="runs-page-size" aria-label="Rows per page">${sizeOpts}</select></label>`;
  const more=rl.rows.length<rl.total
    ?`<div class="more"><button class="btn" data-action="runs-more"${rl.loading?' disabled':''}>${rl.loading?'Loading…':'Load more'}</button><span class="muted small">${rl.rows.length} of ${rl.total} shown</span>${sizePicker}</div>`
    :`<div class="more"><span class="muted small">${plural(rl.total,'run')} total</span>${sizePicker}</div>`;
  return `${batchBar}<div class="table-wrap"><table><thead><tr><th><input type="checkbox" data-run-pickall="1"${allChecked?' checked':''} aria-label="Select all shown runs"></th><th>Run</th><th>Status</th><th>Progress</th><th>Results</th><th>Application</th><th>App version</th><th>Environment</th><th>Trigger</th><th>Created</th><th>Ended</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table></div>${more}`;
}
function gpwWorkerTile(){
  const live=state.workers.filter(workerFresh);
  const assigned=new Set(state.executions.filter(e=>e.status==='running'||e.status==='preparing').map(e=>e.worker_id));
  const busy=live.filter(w=>assigned.has(w.id)).length;
  return `<a href="#/workers" class="kpi gpw-tile"><div class="kpi-label">Workers</div><div class="kpi-value blue">${state.liveLoaded?busy:'—'}</div><div class="kpi-sub">Running here · ${live.length} online in pool</div></a>`;
}
// Reuse the form node across live refreshes so a heartbeat never discards
// the operator's draft. The application and revision scope the assignment.
const gpwPanels=new Map();
function showGpwPanel(){
  const c=state.gpwContext;
  if(!c||c.application!==state.appKey)return;
  const old=gpwPanels.get(c.application);
  if(old&&old.revision===c.revision&&old.reason===c.reason){
    el('content').prepend(old.panel);
    return;
  }
  const panel=document.createElement('section');
  panel.className='card';
  gpwPanels.set(c.application,{panel,revision:c.revision,reason:c.reason});
  el('content').prepend(panel);
  if(!c.ready){
    panel.innerHTML='<div class="hp-body"><b>GPW work blocked</b> · '+esc(c.reason)+'</div>';
    return;
  }
  panel.innerHTML='<div class="card-head"><h3>Application guidance</h3><a class="btn primary" href="#/workers/gpw">Open the GPW board</a><details><summary>'+c.sources.length+' sources · '+esc(c.revision.slice(0,12))+'</summary><ul>'+
    c.sources.map(s=>'<li>'+esc(s.kind)+' · '+esc(s.path)+'</li>').join('')+'</ul></details></div>'+
    '<div class="hp-body"><p class="muted small">Prepare a read-only brief using the application’s rules and code.</p>'+
    '<form class="hp-actions"><select aria-label="Worker role">'+c.roles.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.title)+'</option>').join('')+'</select>'+
    '<input type="text" aria-label="Assignment objective" style="flex:1;min-width:210px" required minlength="3" maxlength="1000" placeholder="What should the worker investigate?">'+
    '<button type="submit" class="btn primary">Prepare brief</button></form><div role="status"></div></div>';
  const out=panel.querySelector('[role=status]'),button=panel.querySelector('button');
  panel.querySelector('form').onsubmit=async event=>{
    event.preventDefault();
    const role=panel.querySelector('select').value,objective=panel.querySelector('input').value.trim();
    button.disabled=true;
    out.textContent='Requesting a worker…';
    try{
      let job=(await postJson('/api/v1/gpw/assignments',{application:c.application,role,objective})).data;
      while(['queued','working'].includes(job.status)){
        out.textContent='Assignment '+job.status+' · '+job.id;
        await new Promise(resolve=>setTimeout(resolve,2500));
        if(gpwPanels.get(c.application)?.panel!==panel)return;
        job=(await api('/api/v1/gpw/assignments/'+encodeURIComponent(job.id))).data;
      }
      const b=job.brief;
      if(!b){out.textContent=job.blocked_reason||job.status;return;}
      out.innerHTML='<h3>'+esc(b.deliverable)+'</h3><p>'+esc(b.objective)+' · '+esc(job.worker_id)+'</p>'+
        '<ol>'+b.steps.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ol>'+
        '<h4>Application requirements</h4><ul>'+b.requirements.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>'+
        '<h4>Relevant implementation</h4><ul>'+b.code.map(s=>'<li>'+esc(s.path)+(s.symbols.length?' · ':'')+esc(s.symbols.map(x=>x.name+' (line '+x.line+')').join(', '))+'</li>').join('')+'</ul>'+
        b.documents.map(s=>'<details><summary>'+esc(s.path)+' · '+esc(s.heading||s.kind)+' (line '+s.line+')</summary><p>'+esc(s.extract)+'</p></details>').join('')+
        '<p class="muted small">'+b.limits.map(s=>esc(s)).join(' ')+'</p>';
    }catch(e){out.textContent=e.message;}
    finally{button.disabled=false;}
  };
}
// The Workers View has two tabs: the workers list (#/workers) and the GPW board (#/workers/gpw, gpw-board.js).
const workersTabs=tab=>`<nav class="tabs workers-tabs" aria-label="Workers View sections"><a class="tab-btn${tab==='list'?' active':''}" href="#/workers"${tab==='list'?' aria-current="page"':''}>Workers</a><a class="tab-btn${tab==='gpw'?' active':''}" href="#/workers/gpw"${tab==='gpw'?' aria-current="page"':''}>GPW board</a></nav>`;
// The mounted board is kept while it is on screen so a live refresh never wipes the operator's draft.
let gpwBoard=null;
async function renderGpwBoardTab(){
  const app=state.appKey,run=state.hashQuery.get('run')||'',delivery=state.hashQuery.get('delivery'),key=[app,run,delivery].join('|');
  const shown=()=>gpwBoard&&gpwBoard.key===key&&gpwBoard.node.isConnected;
  if(shown())return;
  el('content').innerHTML=workersTabs('gpw')+'<div class="hp-loading"><div class="skel" style="height:160px"></div></div>';
  try{await loadBundle('/catalog/gpw-board.js');}
  catch(e){el('content').innerHTML=workersTabs('gpw')+`<div class="card empty">Could not load the GPW board (${esc(e.message)}).</div>`;return;}
  if(state.view!=='workers'||state.workersTab!=='gpw'||state.appKey!==app||shown())return;
  const node=run?gpwBriefing(run):gpwBoardMount(app,delivery);
  gpwBoard={key,node};
  el('content').innerHTML=workersTabs('gpw');
  el('content').append(node);
}
function renderWorkersView(){
  el('viewTitle').textContent='Workers View · '+envName();
  if(state.workersTab==='gpw')return renderGpwBoardTab();
  const workers=(state.workers||[]).filter(workerFresh);
  const executions=(state.executions||[]).filter(e=>['running','preparing'].includes(e.status)&&e.worker_id);
  const byWorker=new Map();for(const e of executions){if(!byWorker.has(e.worker_id))byWorker.set(e.worker_id,[]);byWorker.get(e.worker_id).push(e);}
  const mode=state.workersViewMode||'list';
  const controls=`<div class="group-head first"><div><h2>Workers View</h2><span class="muted small">${workers.filter(w=>byWorker.has(w.id)).length} running here · ${workers.filter(w=>w.reviewing).length} reviewing in pool · ${workers.length} online</span></div><div class="hp-actions"><button class="btn${mode==='list'?' primary':''}" data-action="workers-view-mode" data-mode="list">List</button><button class="btn${mode==='cards'?' primary':''}" data-action="workers-view-mode" data-mode="cards">Cards</button></div></div>`;
  const rows=workers.map(w=>{
    const jobs=byWorker.get(w.id)||[];
    const work=jobs.map(e=>{
      const title=e.current_case_name||e.current_case_key||'Starting next case';
      let avg=Number(e.current_case_avg_ms||0);const estimated=String(e.current_case_estimated_duration||'').match(/(\d+(?:\.\d+)?)\s*(ms|msec|s|sec|secs|second|seconds|min|mins|minute|minutes|m)\b/i);if(!avg&&estimated){const n=Number(estimated[1]),u=estimated[2].toLowerCase();avg=n*(u==='ms'||u==='msec'?1:['m','min','mins','minute','minutes'].includes(u)?60000:1000);}const started=e.current_case_started_at;
      const finish=avg>60000&&started?new Date(Date.parse(started)+avg).toISOString():null;
      return `<div class="worker-job"><a href="#/run/${encodeURIComponent(e.id)}"><b>${esc(e.run_id||e.key)} · ${esc(title)}</b></a>${e.current_case_key&&e.current_case_name?` <span class="muted small">${esc(e.current_case_key)}</span>`:''}<div class="muted small">${esc(e.current_case_method||'')} · ${Number(e.done||0)}/${Number(e.total||0)} cases complete${finish?` · estimated finish ${esc(when(finish))}`:''}</div></div>`;
    }).join('')||`<span class="muted small">${w.status==='busy'?'Working outside this selection':'No execution assigned'}</span>`;
    const name=esc(w.name||w.id),status=jobs.length?'running':w.reviewing?'reviewing':w.status;
    const link=jobs.length?`<a href="#/run/${encodeURIComponent(jobs[0].id)}">${name}</a>`:name;
    const role=w.job&&!['idle','offline'].includes(w.job.kind)?`<div class="worker-role">${esc(w.job.label)}</div>`:'';
    return `<div class="card worker-card"><div class="card-head"><h3>${link}</h3>${badge(status)}</div>${role}<div class="muted small">${Number(w.current_load||jobs.length)}/${Number(w.max_concurrency||1)} execution slots · heartbeat ${esc(w.last_heartbeat?ago(w.last_heartbeat):'unknown')}${w.gpw?' · QA/QC':''}${w.reviewing?' · reviewing '+plural(w.reviewing,'result'):''}</div><div class="hp-body">${work}</div></div>`;
  });
  setTimeout(()=>{fetch('/api/v1/workers/allocation').then(r=>r.json()).then(j=>{const b=el('allocBanner');if(b&&j.data&&j.data.summary){b.hidden=false;b.textContent=j.data.summary;}}).catch(()=>{});},0);
  // Owner decision 2026-12-24: count the workers by the job they are doing (worker-jobs.ts sets w.job / fixer.job).
  const fixers=state.fixers||[];
  const jobs=[...workers.map(w=>w.job||{kind:'idle'}),...fixers.map(f=>f.job||{kind:'fixing'})];
  const kinds=[['running','Running cases'],['fixing','Fixing a case'],['code_work','Fixing application code'],['test_review','Test review'],['qa_review','QA/QC review'],['gpw_role','GPW role work'],['idle','Idle']];
  const counts=`<div class="job-counts" aria-label="Workers by job">${kinds.map(([k,label])=>{const n=jobs.filter(j=>j.kind===k).length;return `<span class="job-count${k==='idle'||!n?' quiet':''}"><b>${n}</b> ${esc(label)}</span>`;}).join('')}</div>`;
  const fixerCards=fixers.map(f=>`<div class="card worker-card"><div class="card-head"><h3>${esc(f.agent_id||'fix agent')}</h3>${badge('running')}</div><div class="worker-role">${esc(f.job?.label||'Fixing a case')}</div><div class="muted small">fix agent on the host · claimed ${esc(f.claimed_at?ago(f.claimed_at):'unknown')}</div></div>`).join('');
  const fixerSection=fixers.length?`<div class="group-head"><div><h2>Fix agents</h2><span class="muted small">${plural(fixers.length,'agent')} holding a fix or review</span></div></div><div style="display:flex;flex-direction:column;gap:8px">${fixerCards}</div>`:'';
  el('content').innerHTML=`<div id="allocBanner" class="muted small" hidden style="margin-bottom:8px"></div>`+controls+counts+(rows.length?`<div class="${mode==='list'?'worker-list':'worker-grid'}" style="${mode==='list'?'display:flex;flex-direction:column;gap:8px':'display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px'}">${rows.join('')}</div>`:'<div class="card empty">No live workers are reporting heartbeats.</div>')+fixerSection;
  const progress=document.createElement('section');
  el('content').prepend(progress);
  fetch('/catalog/worker-progress.json',{cache:'no-store'}).then(response=>{
    if(!response.ok) throw Error();
    return response.json();
  }).then(snapshot=>{
    const repairs=snapshot.repairs.map(item=>`<li><a href="#/workers/gpw?run=${encodeURIComponent(item.run)}">${esc(item.caseKey)}</a> · reproduced by ${esc(item.worker)} · repaired version ${esc(item.version??'pending')} · ${Number(item.verified)} verified executions at repair · commit ${esc(item.commit?.slice(0,8)||'pending')}</li>`);
    progress.innerHTML=`<div class="card"><h3>Sand Bench repair campaign</h3><p>${esc(snapshot.phase||'Awaiting supervisor')} · ${esc(snapshot.reason||'')} · snapshot ${esc(snapshot.at)}</p><p>${snapshot.enrolled} enrolled · ${snapshot.assigned} assigned · ${snapshot.results} campaign results</p><h4>Repair history</h4><ul>${repairs.join('')}</ul></div>`;
  }).catch(()=>{progress.textContent='Sand Bench repair campaign status unavailable.'});
  showGpwPanel();
  el('content').insertAdjacentHTML('afterbegin',workersTabs('list'));
}
function renderHistory(){
  const V=state.view;
  const titles={'runs-running':'Running now','history':'Test runs','runs-all':'All runs'};
  el('viewTitle').textContent=titles[V]||'Test runs';
  let body;
  if(V==='runs-running'){
    const live=activeRuns();
    const hot=live.filter(e=>!isStalled(e)).length;
    const head=`<div class="group-head first"><h2>${live.length?liveHeading(live):'Running now'}</h2><div class="hp-actions"><span class="muted small">${hot?`${plural(hot,'run')} in progress · updates every ${POLL_ACTIVE/1000}s`:live.length?'No progress reported — cancel or restart the worker':'Nothing in progress'}</span>${live.length?'<button class="btn" data-action="cancel-all-runs">Cancel all</button>':''}</div></div>`;
    // KAN-2462: the board above is the selected environment; runs active in the other environments are summarised below it.
    const other=state.activeElsewhere||[];
    const otherRuns=other.reduce((n,g)=>n+(g.runs||0),0);
    const byEnv=new Map(other.map(g=>[g.environment_id,{id:g.environment_id,name:g.environment_name||'another environment',running:g.running||0,queued:g.queued||0,done:g.done||0,total:Math.max(g.total||0,g.done||0)}]));
    const elsewhereHtml=other.length?`<div class="group-head"><h2>Also running in other environments</h2><span class="muted small">${plural(otherRuns,'run')} in progress outside ${esc(envName())}</span></div><div class="card"><table><thead><tr><th>Environment</th><th>Runs</th><th>Cases done</th><th></th></tr></thead><tbody>${[...byEnv.values()].map(g=>`<tr><td>${esc(g.name)}</td><td>${g.running?`${g.running} running`:''}${g.running&&g.queued?' · ':''}${g.queued?`${g.queued} queued`:''}</td><td>${g.done} / ${g.total}</td><td><button class="btn" data-action="switch-env" data-env="${esc(g.id)}">Switch to ${esc(g.name)}</button></td></tr>`).join('')}</tbody></table></div>`:'';
    const emptyText=otherRuns?`Nothing is running in ${esc(envName())}, but ${plural(otherRuns,'run')} ${otherRuns===1?'is':'are'} in progress in other environments (below).`:'No runs in progress. Start one from any catalog page — it appears here with live per-case progress.';
    body=head+(live.length?`<div class="live-board">${live.map(liveCardHtml).join('')}</div>`:`<div class="card empty">${emptyText}</div>`)+elsewhereHtml;
  }else if(V==='history'){
    body=state.loaded
      ?`<div class="group-head first"><h2>Test runs</h2><span class="muted small">pass/fail across every engine-executed case</span></div>`+historyPanelHtml({key:'all',title:'All tests',sub:'Pass/fail per run across the whole repository',all:true,total:totalCases()},{fixed:true})
      :'<div class="hp-loading"><div class="skel" style="height:220px"></div></div>';
  }else{
    body=`<div class="group-head first"><h2>All runs</h2><span class="muted small">select a run for per-case results</span></div><div class="card"><div class="card-head"><h2>Filters</h2></div>${runsFilterBarHtml()}${runsTableHtml()}</div>`;
  }
  el('content').innerHTML=body;
}
// One card per performance case in the run: headline numbers plus response-time and throughput graphs
// from the per-window series the worker records in metrics.timeseries (drawn by drawCharts()).
function perfCardsHtml(r,names){
  return (r.results||[]).filter(x=>x.metrics&&Array.isArray(x.metrics.timeseries)&&x.metrics.timeseries.length).map((x,i)=>{
    const m=x.metrics,c=names.get(x.test_case_id)||{name:x.test_case_name||x.test_case_id};
    const id='perf'+i+'-'+state.charts.size;
    state.charts.set(id+'l',{type:'latency',runs:m.timeseries});
    state.charts.set(id+'t',{type:'throughput',runs:m.timeseries});
    const ms=v=>v==null?'—':esc(v)+' ms';
    return `<div class="card"><div class="card-head"><h2>Performance · ${esc(c.name)}</h2><span class="muted small">${esc(m.total_requests)} requests · ${esc(m.rps)} per second · ${esc(m.error_rate_pct)}% failed · typical ${ms(m.latency_p50_ms)} · slowest 5% ${ms(m.latency_p95_ms)}</span></div>
      <div class="hp-charts">
        <figure class="viz"><figcaption><span>Response time over the run</span><span class="legend"><span><i style="background:var(--viz-rate)"></i>Typical (p50)</span><span><i style="background:#e0ab52"></i>Slowest 5% (p95)</span></span></figcaption><div class="chart" data-chart="${id}l"></div></figure>
        <figure class="viz"><figcaption><span>Requests per second</span><span class="legend"><span><i style="background:var(--viz-pass)"></i>Succeeded</span><span><i style="background:var(--viz-fail)"></i>Failed</span></span></figcaption><div class="chart" data-chart="${id}t"></div></figure>
      </div></div>`;
  }).join('');
}
// ---------------------------------------------------------------------------
// Run view (#/run/<id>): what happened in this run — the header, then each case
// result with its steps (what is done / expected / actual / status / evidence).
// Test case definition details live on the case view, reached by the title link;
// the execution order lives on its own page (#/run/<id>/order).
// ---------------------------------------------------------------------------
function rvState(){
  if(state.rvFor!==state.runId){state.rvFor=state.runId;state.rvOpen=new Set();state.rvSteps=new Map();state.rvFilter='all';state.rvLimit=200;state.rvAutoOpened=false;}
  return state;
}
function rvBytes(n){n=Number(n)||0;return n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B';}
const RV_KIND={screenshot:'Screenshot',log:'Log',http_transcript:'Request and response',metric:'Measurements',video:'Video',har:'Network recording (HAR)',config:'Configuration',script:'Script',trace:'Trace'};
function rvIsImage(v){return !!v.url&&(v.evidence_type==='screenshot'||String(v.content_type||'').startsWith('image/'));}
function rvFileLabel(v){
  const key=String(v.storage_key||'');const base=key.split('/').pop()||'';
  const kind=/-steps-/.test(base)?'Step log':(RV_KIND[v.evidence_type]||String(v.evidence_type||'file').replace(/_/g,' '));
  return kind+(/\.json$/i.test(base)?' (JSON)':/\.(log|txt|tap)$/i.test(base)?' (text)':'');
}
function rvEvidenceHtml(list,caption){
  const shots=list.filter(rvIsImage),files=list.filter(v=>!rvIsImage(v));
  const thumbs=shots.length?`<div class="rv-thumbs">${shots.map(v=>{const cap=(caption?caption+' · ':'')+(v.metadata&&v.metadata.url?v.metadata.url:'screenshot');return `<button type="button" class="rv-thumb" data-rv="zoom" data-src="${esc(v.url)}" data-cap="${esc(cap)}" title="Click to enlarge"><img src="${esc(v.url)}" alt="Screenshot${caption?' — '+esc(caption):''}" loading="lazy"></button>`;}).join('')}</div>`:'';
  const links=files.length?`<div class="rv-files">${files.map(v=>`<a class="rv-file" href="${esc(v.url||'#')}" target="_blank" rel="noopener" download>⬇ ${esc(rvFileLabel(v))}<span class="muted">${esc(rvBytes(v.size_bytes))}</span></a>`).join('')}</div>`:'';
  return thumbs+links;
}
const RV_STEP_STATUS={passed:'passed',failed:'failed',not_run:'skipped',not_recorded:'other'};
const RV_STEP_LABEL={passed:'Passed',failed:'Failed',not_run:'Not run',not_recorded:'Not recorded'};
function rvStepsHtml(d,caseName){
  const steps=d.steps||[];
  const note=d.source==='recorded'?'':d.source==='remarks'?'<div class="muted small" style="margin:0 0 6px">Actual results are taken from the remarks the runner recorded for each step.</div>':'<div class="muted small" style="margin:0 0 6px">The runner recorded the result of the case as a whole, not step by step.</div>';
  const table=steps.length?`${note}<div class="table-wrap"><table class="rv-steps"><thead><tr><th>#</th><th>What is done</th><th>Expected result</th><th>Actual result</th><th>Status</th><th>Evidence</th></tr></thead><tbody>${steps.map(s=>`<tr class="${s.status==='failed'?'failed':''}"><td class="n">${esc(s.step)}</td><td data-l="What is done">${esc(s.text)}${s.test_data?`<div class="rv-data">Data: ${esc(s.test_data)}</div>`:''}</td><td data-l="Expected">${esc(s.expected)}</td><td data-l="Actual">${esc(s.actual)}${s.duration_ms!=null?`<div class="rv-data">${esc(secs(s.duration_ms))}</div>`:''}</td><td data-l="Status"><span class="badge ${esc(RV_STEP_STATUS[s.status]||'other')}">${esc(RV_STEP_LABEL[s.status]||s.status)}</span></td><td data-l="Evidence">${(s.evidence||[]).length?rvEvidenceHtml(s.evidence,caseName+' · step '+s.step):'<span class="muted small">—</span>'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="muted small">This case has no steps written down.</div>';
  const rest=(d.evidence||[]);
  return table+(rest.length?`<div class="rv-ev-h">Evidence of the whole case</div>${rvEvidenceHtml(rest,caseName)}`:'')+(!steps.some(s=>(s.evidence||[]).length)&&!rest.length?'<div class="muted small" style="margin-top:8px">No evidence was stored for this result.</div>':'');
}
function rvLoadSteps(resultId){
  const S=rvState();if(S.rvSteps.has(resultId))return;
  S.rvSteps.set(resultId,{loading:true});
  api('/api/v1/execution-results/'+encodeURIComponent(resultId)+'/steps')
    .then(res=>{S.rvSteps.set(resultId,{data:res.data});})
    .catch(e=>{S.rvSteps.set(resultId,{error:e.message});})
    .then(()=>{if(state.view==='run'&&state.runTab!=='order')renderCurrentView();});
}
function gpwNote(x){
  if(['blocked','stale'].includes(x.review_status))return '<p class="muted small">GPW review · '+esc(x.review_status)+'</p>';
  const f=x.gpw;
  const ai=x.gpw_diagnosis;
  if(!f)return x.review_status?`<p class="muted small">GPW review · ${esc(x.review_status)}</p>`:'';
  const history=f.matches.map(m=>`<li><a href="#/run/${encodeURIComponent(m.execution_id)}">${esc(m.execution_key)}</a> · ${m.identical_evidence?'identical evidence':m.same_step?'same recorded step':'matching message'} · <a href="/api/v1/execution-results/${encodeURIComponent(m.result_id)}/steps" target="_blank" rel="noopener">Steps and evidence</a></li>`).join('');
  const page=/^https:\/\//.test(x.gpw_url||'')?` · <a href="${esc(x.gpw_url)}" target="_blank" rel="noopener">Confluence report</a>`:'';
  return `<section class="gpw-note"><b>GPW QA/QC</b> · ${esc(x.reviewer)} · ${f.compared} earlier runs, ${f.failures} failures
    ${f.quality_reference?'<div class="muted small">Quality guidance · '+esc(f.quality_reference.path)+' (line '+esc(f.quality_reference.line)+')</div>':''}
    <div>${esc(f.summary)} ${f.matches.length?'Match confidence '+esc(f.confidence)+'.':''}</div>
    <div class="muted">${esc(f.observation)}${f.baseline_ms?' · median pass '+esc(secs(f.baseline_ms)):''}</div>
    ${history?'<ul>'+history+'</ul>':''}${esc(f.next_step)}
    ${f.suggestions.length?'<ul>'+f.suggestions.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':''}
    ${x.publication_status?'Confluence · '+esc(x.publication_status):''}${page}
    ${ai?`<div><b>Analyst hypothesis</b> · ${esc(ai.hypothesis)}</div>
      ${[['Supporting facts',ai.supporting_facts],['Missing information',ai.missing_information],['Next checks',ai.next_checks]].map(([label,items])=>items.length?`<b>${label}</b><ul>${items.map(i=>'<li>'+esc(i)+'</li>').join('')}</ul>`:'').join('')}`:''}
    ${FAILED.has(x.status)?`<div class="hp-actions">
      ${state.run.gpw_ai&&!ai?`<button class="btn" data-action="gpw-diagnose" data-id="${esc(x.id)}">Request AI diagnosis</button>`:''}
      ${state.run.gpw_publishing&&(!x.publication_status||x.publication_status==='failed')?`<button class="btn" data-action="gpw-publish" data-id="${esc(x.id)}">Publish to Confluence</button>`:''}
      ${state.run.gpw_proposals?`<button class="btn" data-action="gpw-propose" data-id="${esc(x.id)}">Request a test fix proposal</button>`:''}</div>`:''}</section>`;
}
function gpwProgress(r,ids,names,results,active){
  const done=new Set(results.map(x=>x.test_case_id)),remaining=ids.filter(id=>!done.has(id));
  const reviewed=results.filter(x=>x.review_status==='reviewed').length,repeats=results.filter(x=>x.review_status==='reviewed'&&x.gpw?.outcome==='repeat').length;
  const retry=r.gpw_context?.ready&&results.some(x=>!x.review_status||['failed','stale'].includes(x.review_status));
  const current=active&&r.execution_count===1&&r.status==='running'?remaining[0]:null;
  return `<div class="card"><div class="card-head"><h2>GPW QA/QC</h2><span class="muted small">${reviewed} of ${results.length} reviewed · ${repeats} recurring</span>
    <div class="hp-actions">${retry?`<button class="btn" data-action="gpw-review" data-id="${esc(r.id)}">Review missing results</button>`:''}
    <a class="btn" href="#/workers/gpw?run=${encodeURIComponent(r.id)}">Open briefing</a></div></div>
    <div class="hp-body">${esc(r.gpw_blocked||r.gpw_context?.reason||r.worker_id||'Waiting for a worker')} · ${done.size}/${ids.length} cases reported
      ${r.gpw_context?.ready?' · Application guidance '+esc(r.gpw_context.revision.slice(0,12)):''}
      ${active&&remaining.length&&r.execution_count===1?`<div class="gpw-queue">${remaining.map(id=>`<div class="gpw-case"><a href="#/case/${encodeURIComponent(id)}">${esc(names.get(id)?.name||id)}</a>${badge(id===current?'running':'queued')}</div>`).join('')}</div>`:''}
    </div></div>`;
}
async function requestGpw(node,action){
  node.disabled=true;
  try{
    const id=encodeURIComponent(node.dataset.id),runId=state.runId;
    const path=action==='review'?'runs/'+id+'/review':'results/'+id+'/'+action;
    const res=await postJson('/api/v1/gpw/'+path,{});
    if(action==='propose'){toast('Test fix proposal requested','#/fixes');return;}
    if(action==='review')toast(plural(res.data.queued,'review')+' queued');
    if(action==='publish')toast('Confluence report requested');
    if(state.runId===runId){await loadRun(runId);renderCurrentView();}
  }catch(e){toast(e.message);}finally{node.disabled=false;}
}
function rvCaseHtml(x,idx,c,evList){
  const S=rvState();
  const open=S.rvOpen.has(x.id);
  const bad=x.status!=='passed'&&x.status!=='skipped';
  const shots=evList.filter(rvIsImage).length;
  const evTxt=evList.length?`${plural(evList.length,'evidence item')}${shots?' · '+plural(shots,'screenshot'):''}`:'no evidence';
  const remark=x.message||((Array.isArray(x.remarks)&&x.remarks.length)?x.remarks[x.remarks.length-1]:'');
  let body='';
  if(open){
    const st=S.rvSteps.get(x.id);
    body=`<div class="rv-body">${!st||st.loading?'<div class="skel" style="height:90px"></div>':st.error?`<div class="empty">Could not load the steps (${esc(st.error)}).</div>`:rvStepsHtml(st.data,c.name||c.key||'')}</div>`;
  }
  return `<div class="rv-case${bad?' bad':''}" data-result="${esc(x.id)}">
    <div class="rv-case-head" data-rv="toggle" data-id="${esc(x.id)}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="rv-caret">${open?'▼':'▶'}</span>
      <div><div class="rv-case-title"><a href="#/case/${esc(x.test_case_id)}" title="Open the test case">${esc(c.name||x.test_case_id)}</a> <span class="key small">${esc(c.key||'')}</span></div>${remark?`<div class="rv-msg">${esc(remark)}</div>`:''}</div>
      <div class="rv-case-meta">${badge(x.status)}<span class="muted small">${x.duration_ms!=null?esc(secs(x.duration_ms)):'—'}</span><span class="muted small">${esc(evTxt)}</span></div>
    </div>${open?gpwNote(x):''}${body}</div>`;
}
function renderRun(){
  if(state.runTab==='order')return renderRunOrder();
  const r=state.run;
  el('viewTitle').textContent='Run';
  if(!r||(r.id!==state.runId&&r.key!==state.runId)){el('content').innerHTML='<div class="skel" style="height:140px;margin-bottom:16px"></div><div class="skel" style="height:320px"></div>';return;}
  if(r.error){el('content').innerHTML=`<div class="card empty">Run not found (${esc(r.error)}). <a href="#/history">Back to test runs</a></div>`;return;}
  const S=rvState();
  el('viewTitle').textContent=r.name||('Run '+r.key);
  const names=new Map((r.cases||[]).map(c=>[c.id,c]));
  const ids=[...(r.test_case_ids||[])];for(const x of r.results)if(!ids.includes(x.test_case_id))ids.push(x.test_case_id);
  const order=new Map(ids.map((id,i)=>[id,i]));
  const results=r.results.slice().sort((a,b)=>(order.get(a.test_case_id)??0)-(order.get(b.test_case_id)??0)||ms(a.finished_at)-ms(b.finished_at));
  const active=ACTIVE.has(String(r.status));
  const passed=results.filter(x=>x.status==='passed').length,failed=results.filter(x=>FAILED.has(String(x.status))).length,skipped=results.filter(x=>x.status==='skipped').length;
  const other=results.length-passed-failed-skipped,pending=Math.max(0,ids.length-new Set(results.map(x=>x.test_case_id)).size);
  const lastResult=results.reduce((m,x)=>Math.max(m,ms(x.finished_at)),0);
  const e={...r,total:ids.length,done:results.length,passed,failed,last_activity_at:lastResult?new Date(Math.max(lastResult,ms(r.started_at))).toISOString():r.started_at};
  const stalled=isStalled(e);
  const start=r.started_at||r.created_at;
  const elapsed=active?`<span data-elapsed="${esc(start)}">${dur(serverNow()-ms(start))}</span>`:r.finished_at&&start?dur(ms(r.finished_at)-ms(start)):'—';
  const meta=r.metadata||{};
  const app=(state.applications||[]).find(a=>a.key===meta.application_key);
  const evBy=new Map();for(const v of (r.evidence||[])){const k=v.execution_result_id;if(!evBy.has(k))evBy.set(k,[]);evBy.get(k).push(v);}
  // Small runs open every case; larger ones open the first failure (or the first case)
  // so a set of steps is in view straight away.
  if(!S.rvAutoOpened&&results.length){
    S.rvAutoOpened=true;
    if(results.length<=3)results.forEach(x=>S.rvOpen.add(x.id));
    else S.rvOpen.add((results.find(x=>FAILED.has(String(x.status)))||results[0]).id);
  }
  const shotsOf=x=>(evBy.get(x.id)||[]).some(rvIsImage);
  const withShots=results.filter(shotsOf).length;
  const shown=S.rvFilter==='failed'?results.filter(x=>x.status!=='passed'&&x.status!=='skipped'):S.rvFilter==='passed'?results.filter(x=>x.status==='passed'):S.rvFilter==='shots'?results.filter(shotsOf):results;
  // A new filter opens its first case when none of its cases is open.
  if(S.rvOpenFirst){S.rvOpenFirst=false;if(shown.length&&!shown.some(x=>S.rvOpen.has(x.id)))S.rvOpen.add(shown[0].id);}
  for(const id of S.rvOpen)rvLoadSteps(id);
  const counts=`<span class="chip">${passed} passed</span><span class="chip">${failed} failed</span>${skipped?`<span class="chip">${skipped} skipped</span>`:''}${other?`<span class="chip">${other} other</span>`:''}${pending?`<span class="chip">${pending} still to run</span>`:''}`;
  const ops=(Array.isArray(r.remarks)?r.remarks:[]);
  const remarksCard=`<div class="card"><div class="card-head"><h2>Remarks</h2><span class="muted small">notes from people reviewing this run</span></div><div class="hp-body">${ops.length?ops.map(x=>`<div class="tb-note"><div class="who">${esc(x.author||'console')} · ${esc(when(x.at))}</div>${esc(x.text||'')}</div>`).join(''):'<p class="muted small" style="margin:0">No remarks added yet.</p>'}<div class="tb-addrem" style="padding:10px 0 0"><input type="text" id="tb-remark-text" placeholder="Add a remark about this run… (what you observed, what to do next)"><button class="btn" data-tb="add-run-remark" data-id="${esc(r.id)}">Add remark</button></div></div></div>`;
  const filterBtn=(k,label,n)=>`<button class="btn${S.rvFilter===k?' primary':''}" data-rv="filter" data-f="${k}">${esc(label)} (${n})</button>`;
  const allOpen=shown.length&&shown.slice(0,Math.min(S.rvLimit||200,50)).every(x=>S.rvOpen.has(x.id));
  // A run of thousands of cases is shown a page at a time.
  const limit=S.rvLimit||200;
  const more=shown.length>limit?`<div class="more"><button class="btn" data-rv="more">Show ${Math.min(200,shown.length-limit)} more</button><span class="muted small">${limit} of ${shown.length} shown</span></div>`:'';
  S.rvShown=shown.slice(0,limit).map(x=>x.id);
  const list=shown.length?shown.slice(0,limit).map((x,i)=>rvCaseHtml(x,i,names.get(x.test_case_id)||{},evBy.get(x.id)||[])).join('')+more:`<div class="empty">${results.length?'No case matches this filter.':active?'No case has reported yet — results appear here as each case finishes.':'No case reported a result in this run.'}</div>`;
  el('content').innerHTML=`<div class="card run-head">
      <div class="card-head"><div class="live-head">${active&&!stalled?`<span class="pulse ${esc(r.status)}"></span>`:''}<span class="run-key big">${esc(r.name||r.key)}</span>${badge(r.status)}${stalled?'<span class="stall">stalled — no new results</span>':''}</div>
        <div class="hp-actions"><button class="btn" data-action="nav-back">← Back</button><a class="btn" href="#/run/${esc(r.id)}/order" title="The order the worker runs the cases in">Execution order</a><button class="btn" data-action="rerun"${ids.length?'':' disabled'}>Run again</button>${active?`<button class="btn" data-action="cancel-run" data-id="${esc(r.id)}">Cancel</button>`:''}</div></div>
      <div class="run-body">
        ${active?progressHtml(e,'big'):''}
        <div class="live-meta">${counts}</div>
        <dl class="kv run-kv"><dt>Run</dt><dd class="key">${esc(r.key)}</dd><dt>Application</dt><dd>${esc((app&&app.name)||meta.application_key||'—')}</dd><dt>Application version</dt><dd class="key">${esc(meta.application_version||'—')}</dd><dt>Environment</dt><dd>${esc(r.environment_name||'—')}</dd>${r.suite_name?`<dt>Suite</dt><dd>${esc(r.suite_name)}</dd>`:''}<dt>Triggered by</dt><dd>${esc(r.requested_by||'—')}${r.trigger_source?` <span class="muted small">(${esc(r.trigger_source)})</span>`:''}</dd><dt>Started</dt><dd>${r.started_at?esc(when(r.started_at)):'not started yet'}</dd><dt>Finished</dt><dd>${r.finished_at?esc(when(r.finished_at)):'—'}</dd><dt>${active?'Elapsed':'Duration'}</dt><dd>${elapsed}</dd></dl>
      </div></div>
    ${gpwProgress(r,ids,names,results,active)}
    <div class="card"><div class="card-head"><h2>Results</h2><span class="muted small">${plural(results.length,'case')} reported · click a case for QA findings, steps and evidence</span></div>
      <div class="rv-filter">${filterBtn('all','All',results.length)}${filterBtn('failed','Not passed',results.length-passed-skipped)}${filterBtn('passed','Passed',passed)}${filterBtn('shots','With screenshots',withShots)}<span style="flex:1"></span>${shown.length?`<button class="btn" data-rv="${allOpen?'collapse-all':'expand-all'}">${allOpen?'Collapse all':'Expand all'}</button>`:''}</div>
      ${list}</div>
    ${perfCardsHtml(r,names)}
    ${remarksCard}`;
}
(function rvWire(){
  const zoom=(src,cap)=>{const o=document.createElement('div');o.className='rv-lightbox';o.setAttribute('role','dialog');o.setAttribute('aria-label','Screenshot');o.innerHTML=`<img src="${esc(src)}" alt="Screenshot"><div class="rv-cap">${esc(cap||'')} · <a href="${esc(src)}" target="_blank" rel="noopener" style="color:#fff">open in a new tab</a> · click anywhere or press Esc to close</div>`;
    const close=()=>{o.remove();document.removeEventListener('keydown',onKey);};const onKey=ev=>{if(ev.key==='Escape')close();};
    o.addEventListener('click',ev=>{if(!ev.target.closest('a'))close();});document.addEventListener('keydown',onKey);document.body.appendChild(o);};
  const act=(n,ev)=>{
    const S=rvState(),k=n.dataset.rv;
    if(k==='zoom'){ev.preventDefault();ev.stopPropagation();zoom(n.dataset.src,n.dataset.cap);return;}
    if(k==='toggle'){if(ev.target.closest('a'))return;const id=n.dataset.id;if(S.rvOpen.has(id))S.rvOpen.delete(id);else{S.rvOpen.add(id);rvLoadSteps(id);}}
    else if(k==='filter'){S.rvFilter=n.dataset.f||'all';S.rvLimit=200;S.rvOpenFirst=true;}
    else if(k==='more')S.rvLimit=(S.rvLimit||200)+200;
    else if(k==='expand-all'||k==='collapse-all'){
      // Expanding loads each case's steps: only the first 50 cases on screen.
      const ids=S.rvShown||[];
      if(k==='expand-all')for(const id of ids.slice(0,50)){S.rvOpen.add(id);rvLoadSteps(id);}
      else for(const id of ids)S.rvOpen.delete(id);
    }
    renderCurrentView();
  };
  document.addEventListener('click',ev=>{const n=ev.target.closest('[data-rv]');if(n&&state.view==='run')act(n,ev);},true);
  document.addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.matches&&ev.target.matches('[data-rv="toggle"]')&&state.view==='run'){ev.preventDefault();act(ev.target,ev);}});
})();
// The run's execution order (#/run/<id>/order): the plan the worker follows. Kept
// apart from the run view itself, which shows what happened in each case.
function renderRunOrder(){
  const r=state.run;
  el('viewTitle').textContent='Execution order';
  if(!r||(r.id!==state.runId&&r.key!==state.runId)){el('content').innerHTML='<div class="skel" style="height:140px;margin-bottom:16px"></div><div class="skel" style="height:320px"></div>';return;}
  if(r.error){el('content').innerHTML=`<div class="card empty">Run not found (${esc(r.error)}). <a href="#/history">Back to test runs</a></div>`;return;}
  el('viewTitle').textContent='Execution order · '+(r.name||('Run '+r.key));
  const byCase=new Map();for(const x of r.results)byCase.set(x.test_case_id,x);
  const names=new Map((r.cases||[]).map(c=>[c.id,c]));
  const ids=[...(r.test_case_ids||[])];for(const x of r.results)if(!ids.includes(x.test_case_id))ids.push(x.test_case_id);
  const active=ACTIVE.has(String(r.status));
  const current=r.status==='running'?ids.find(id=>!byCase.has(id)):null;
  const passed=r.results.filter(x=>x.status==='passed').length,failed=r.results.filter(x=>FAILED.has(String(x.status))).length;
  const lastResult=r.results.reduce((m,x)=>Math.max(m,ms(x.finished_at)),0);
  const e={...r,total:ids.length,done:byCase.size,passed,failed,last_activity_at:lastResult?new Date(Math.max(lastResult,ms(r.started_at))).toISOString():r.started_at};
  const stalled=isStalled(e);
  const start=r.started_at||r.created_at;
  const elapsed=active?`<span data-elapsed="${esc(start)}">${dur(serverNow()-ms(start))}</span>`:r.finished_at?dur(ms(r.finished_at)-ms(start)):'—';
  // Order of execution: the engine runs these cases strictly in the order the
  // test_case_ids list defines, on the single worker that claims the run.
  // Cases of the same execution_method are grouped visually so the user can see
  // how many workers of each kind the run would saturate if it were parallelised
  // across more than one claim — today one run = one worker; cross-run parallelism
  // comes from workers claiming different runs.
  const planRows=ids.map((cid,idx)=>{
    const c=names.get(cid)||{};
    const res=byCase.get(cid);
    const resStatus=res?String(res.status||'').toLowerCase():(cid===current?'running':'queued');
    const method=String(c.execution_method||'other').toLowerCase();
    return {idx,id:cid,name:c.name||cid,key:c.key||'',status:resStatus,method,duration_ms:res?res.duration_ms:null};
  });
  const methodChipClass=m=>({http:'badge',selenium:'badge',playwright:'badge',performance:'badge',e2e:'badge'})[m]||'badge';
  const methodCounts=planRows.reduce((m,r)=>{m[r.method]=(m[r.method]||0)+1;return m;},{});
  const methodSummary=Object.entries(methodCounts).sort((a,b)=>b[1]-a[1]).map(([m,n])=>`<span class="chip">${esc(m)} × ${n}</span>`).join(' ');
  const planBody=planRows.length
    ?`<ol class="run-plan">${planRows.map(p=>{
        const statusDot=p.status==='passed'?'<span class="rc-icon passed">✓</span>'
          :FAILED.has(p.status)?'<span class="rc-icon failed">✗</span>'
          :p.status==='running'?'<span class="pulse running"></span>'
          :p.status==='skipped'?'<span class="rc-icon skipped">—</span>'
          :'<span class="rc-icon queued">·</span>';
        const durTxt=p.duration_ms!=null?` <span class="muted small">${esc(secs(p.duration_ms))}</span>`:'';
        return `<li class="run-plan-row"><span class="run-plan-pos">${p.idx+1}</span>${statusDot}<a class="run-plan-name" href="#/case/${esc(p.id)}">${esc(p.name)}</a>${p.key?`<span class="muted small key">${esc(p.key)}</span>`:''}<span class="${esc(methodChipClass(p.method))}" title="Needs a worker that supports ${esc(p.method)}">${esc(p.method)}</span>${durTxt}${badge(p.status)}</li>`;
      }).join('')}</ol>`
    :'<div class="empty">This run has no planned cases.</div>';
  const parallelNote=`<div class="muted small" style="margin-top:8px">The engine runs these cases strictly in the order shown — one worker claims the run and executes each case before the next. Parallel execution happens across runs: another worker can be claiming a different run at the same time.</div>`;
  const planCard=`<div class="card"><div class="card-head"><h2>Order of execution</h2><span class="muted small">${plural(planRows.length,'case')} · ${methodSummary||'no methods declared'}</span></div><div class="hp-body">${planBody}${parallelNote}</div></div>`;
  // SLA banner: planner output + live breach status. r.sla is produced by
  // apps/api/src/routes/trigger.ts's /api/v1/runs/:runId handler.
  const slaHtml=(()=>{
    const s=r.sla;if(!s)return '';
    const p=s.plan||{};
    const tone=s.breached?'red':(s.on_track?'green':'amber');
    const mins=v=>Math.round(Number(v||0)/60);
    const label=s.breached?'SLA breached':(s.on_track?'On track':'At risk');
    const bottleneck=p.bottleneck?`<div class="muted small" style="margin-top:4px">⚠ ${esc(p.bottleneck)}</div>`:'';
    const breach=s.breached?`<div class="muted small" style="margin-top:4px"><b>Breach reason:</b> ${esc(s.breach_reason||'')}</div>`:'';
    // Stored plans carry only the count of exempt cases (trigger.ts); older ones the list.
    const exemptN=Number(p.cases_excluded_count??(p.cases_excluded||[]).length)||0;
    const excluded=exemptN?` · ${exemptN} exempt`:'';
    const projFin=s.projected_finish_at?when(s.projected_finish_at):'—';
    return `<div class="card" style="border-left:3px solid var(--dot-${tone},#888)"><div class="card-head"><h2>Run SLA plan — ${esc(label)}</h2><span class="muted small">rate ${Number(p.observed_rate_cases_per_slot_s||0).toFixed(2)} cases/slot/s · ${esc(p.learning_applied||'')}</span></div><div class="hp-body"><dl class="kv run-kv"><dt>Target</dt><dd>${mins(p.sla_target_s)} min for ${p.cases_in_sla} cases${excluded}</dd><dt>Workers</dt><dd>${p.available_workers}/${p.target_workers} needed · ${p.worker_max_concurrency}× concurrent</dd><dt>Started</dt><dd>${esc(when(s.started_at))}</dd><dt>Projected finish</dt><dd>${esc(projFin)}</dd><dt>Deadline</dt><dd>${esc(when(s.deadline_at))}</dd>${s.actual_finish_at?`<dt>Actual finish</dt><dd>${esc(when(s.actual_finish_at))}</dd>`:''}</dl>${bottleneck}${breach}</div></div>`;
  })();
  el('content').innerHTML=slaHtml+`<div class="card run-head">
      <div class="card-head"><div class="live-head">${active&&!stalled?`<span class="pulse ${esc(r.status)}"></span>`:''}<span class="run-key big">${esc(r.name||r.key)}</span>${badge(r.status)}${stalled?'<span class="stall">stalled — no new results</span>':''}</div>
        <div class="hp-actions"><a class="btn" href="#/run/${esc(r.id)}">← Back to the run</a></div></div>
      <div class="run-body">
        ${progressHtml(e,'big')}
        <div class="live-meta"><span><b>${byCase.size}</b> / ${ids.length} done</span>${countsHtml(e)}${current?`<span>Now running <b>${esc((names.get(current)||{}).name||current)}</b></span>`:''}</div>
        <dl class="kv run-kv"><dt>Worker</dt><dd class="key">${esc(r.worker_id||(active?'waiting for a worker':'—'))}</dd><dt>Queued</dt><dd>${esc(when(r.created_at))}</dd><dt>${active?'Elapsed':'Duration'}</dt><dd>${elapsed}</dd></dl>
      </div></div>
    ${planCard}`;
}
function renderBuilds(){
  el('viewTitle').textContent='In-container build';
  if(!state.loaded){el('content').innerHTML=skeletonHtml();return;}
  const b=state.build;
  const tile={key:'build',kind:'build',title:'In-container build',sub:'Results posted by CI (npm run report:unit-container); the engine does not re-run them.'};
  let h='<div class="kpi-grid">'+
    kpi('Latest build',b?esc(String(b.build_id).slice(0,14)):'—',b?esc(when(b.reported_at)):'no CI results yet','sm')+
    kpi('Passed',b?b.passed:0,'latest build',b&&b.passed?'green':'')+
    kpi('Failed',b?b.failed:0,'latest build',b&&b.failed?'red':'')+
    kpi('Unit',b&&b.unit_total?`${b.unit_passed}/${b.unit_total}`:'—','unit tests passed')+
    kpi('Commit',b&&b.commit_sha?esc(String(b.commit_sha).slice(0,10)):'—',esc((b&&b.branch)||''),'sm')+
  '</div>';
  h+=historyPanelHtml(tile,{fixed:true});
  const rows=state.buildRows;
  const body=rows===null?'<div class="hp-loading"><div class="skel" style="height:160px"></div></div>':rows.length?`<div class="table-wrap"><table><thead><tr><th>Test</th><th>Suite</th><th>Status</th><th>Duration</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.test_name||r.test_key)}<div class="key small">${esc(r.test_key)}</div></td><td>${esc(r.suite||'—')}</td><td>${badge({status:r.status})}</td><td>${esc(secs(r.duration_ms))}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No build results yet. From Sand Bench CI or container: <code>npm run report:unit-container</code></div>';
  h+=`<div class="card"><div class="card-head"><h2>Latest build results</h2><span class="muted small">${esc((b&&b.build_id)||'none')}</span></div>${body}</div>`;
  el('content').innerHTML=h;
}
function renderCaseView(){
  const d=state.caseDetail;
  el('viewTitle').textContent='Test case';
  if(!d||d.id!==state.caseId){el('content').innerHTML='<div class="skel" style="height:220px"></div>';return;}
  if(d.error){el('content').innerHTML=`<div class="card empty">Could not load case (${esc(d.error)}). <a href="#/overview">Back to overview</a></div>`;return;}
  const c=d.case,lite=state.idx&&state.idx.caseById.get(c.id);
  el('viewTitle').textContent=c.name||c.key;
  const suites=((lite&&lite.suite_ids)||[]).map(s=>state.idx.suiteById.get(s)).filter(Boolean);
  const head=`<div class="card-head"><button class="btn" data-action="nav-back">← Back</button><h2 style="margin:0">${esc(c.name||c.key)}</h2></div>`;
  // Linked runs (every run that included the case, any environment) — testbench.js.
  const extras=TB.loadCaseExtras(c.id);
  const linked=extras&&extras.runs;
  const tabs=`<div class="tabs">
      <button class="tab-btn${state.caseTab==='details'?' active':''}" data-nav="#/case/${esc(c.id)}">Details</button>
      <button class="tab-btn${state.caseTab==='runs'?' active':''}" data-nav="#/case/${esc(c.id)}/runs">Runs (${linked&&linked.totals?Number(linked.totals.linked||0):d.runs.length})</button>
    </div>`;
  let body;
  if(state.caseTab==='runs'){
    body=`<div class="hp-body">${TB.linkedRunsHtml(linked||null)}</div>`;
  }else{
    // Details in the Test cases screen representation (testbench.js): the case's own fields
    // (ID, priority, status from the latest run, owner … objective, preconditions, steps)
    // and its linked runs. A run's own results live on the run screen.
    const runBlocked=c.suspended||c.removed;
    body=`<div class="hp-body"><dl class="kv">
      <dt>Type</dt><dd>${caseTypeLinkHtml(c)}</dd>
      <dt>Method</dt><dd>${c.execution_method?`<a href="#/method/${encodeURIComponent(c.execution_method)}">${esc(c.execution_method)}</a>`:'—'}</dd>
    </dl><div class="run-case-bar"><select id="runCaseEnv" aria-label="Environment to run in">${state.environments.map(e=>`<option value="${esc(e.id)}"${e.id===state.envId?' selected':''}>${esc(e.name||e.key)}</option>`).join('')||'<option value="">No environment available</option>'}</select><button class="btn primary" data-action="run-case" data-id="${esc(c.id)}" data-label="${esc(c.key)}"${runBlocked?` disabled title="${c.suspended?'Suspended — resume it to run it':'Removed — restore it to run it'}"`:c.execution_method==='manual'?' disabled title="A manual case is run by hand: record the outcome as a note"':''}>Run this case</button><button class="btn" data-action="schedule" data-what="case" data-key="${esc(c.key)}">Schedule…</button><button class="btn" data-action="report-case" data-key="${esc(c.key)}">Report…</button></div></div>
    ${TB.caseBodyHtml({...c,suites:c.suites||suites},{runs:(extras&&extras.runs)||null,defects:extras?extras.defects:null})}`;
  }
  el('content').innerHTML=`<div class="card">${head}${tabs}${body}</div>`;
}
// Method / tag / search views pull their case list from /ui/cases on demand —
// no eager state.cases filter. state.viewCases caches each scope keyed by
// (kind:value) so flipping back and forth doesn't re-hit the server.
async function loadViewCases(key,params){
  const prev=state.viewCases.get(key);
  if(prev&&prev.loaded&&!prev.error)return prev;
  if(prev&&prev.loading)return prev;
  const entry={loading:true,loaded:false,rows:[],total:0,error:null};
  state.viewCases.set(key,entry);
  try{
    const url='/api/v1/ui/cases'+appQuery()+envQuery()+'&limit=500'+params;
    const res=await api(url);
    entry.rows=res.data||[];entry.total=Number(res.total||0);entry.loaded=true;entry.loading=false;
    hydrateCases(entry.rows);
  }catch(e){entry.error=e.message;entry.loading=false;entry.loaded=true;}
  state.viewCases.set(key,entry);
  renderCurrentView();
  return entry;
}
function renderMethodView(name){
  el('viewTitle').textContent='Method · '+name;
  const key='method:'+String(name).toLowerCase();
  const entry=state.viewCases.get(key);
  if(!entry){loadViewCases(key,'&execution_method='+encodeURIComponent(name));el('content').innerHTML=skeletonHtml();return;}
  if(entry.loading&&!entry.rows.length){el('content').innerHTML=skeletonHtml();return;}
  if(entry.error){el('content').innerHTML=`<div class="card empty">Could not load cases for method <b>${esc(name)}</b>: ${esc(entry.error)}</div>`;return;}
  el('content').innerHTML=caseSectionHtml({title:name+' cases',cases:entry.rows,label:name});
}
function renderTagView(name){
  el('viewTitle').textContent='Tag · '+name;
  const key='tag:'+String(name).toLowerCase();
  const entry=state.viewCases.get(key);
  if(!entry){loadViewCases(key,'&tag='+encodeURIComponent(name));el('content').innerHTML=skeletonHtml();return;}
  if(entry.loading&&!entry.rows.length){el('content').innerHTML=skeletonHtml();return;}
  if(entry.error){el('content').innerHTML=`<div class="card empty">Could not load cases for tag <b>#${esc(name)}</b>: ${esc(entry.error)}</div>`;return;}
  el('content').innerHTML=caseSectionHtml({title:'#'+name,cases:entry.rows,label:name});
}
// Overview search — fetches matching cases from the server rather than
// filtering a client-side array. Debounced via overviewSearchDebounced.
function overviewSearchHtml(){
  const key='search:'+state.search.toLowerCase();
  const entry=state.viewCases.get(key);
  if(!entry){overviewSearchDebounced();return `<div class="card"><div class="card-head"><h2>Matching cases</h2><span class="muted small">Searching for “${esc(state.search)}”…</span></div><div class="hp-body"><div class="skel" style="height:120px"></div></div></div>`;}
  if(entry.loading&&!entry.rows.length)return `<div class="card"><div class="card-head"><h2>Matching cases</h2><span class="muted small">Searching…</span></div><div class="hp-body"><div class="skel" style="height:120px"></div></div></div>`;
  if(entry.error)return `<div class="card empty">Search failed: ${esc(entry.error)}</div>`;
  return caseSectionHtml({title:'Matching cases',cases:entry.rows,label:'search results',sub:`${entry.total} match${entry.total===1?'':'es'} for “${esc(state.search)}”`});
}
const overviewSearchDebounced=debounce(()=>{
  if(!state.search)return;
  loadViewCases('search:'+state.search.toLowerCase(),'&q='+encodeURIComponent(state.search));
},180);
// Catalog coverage: an audit of every active case against the plain-language fields
// (objective, preconditions, steps, expected result, test data) — so the operator can
// see at a glance which cases need more detail.
async function loadCoverage(){
  if(state.coverage&&state.coverage.loading)return;
  state.coverage={...(state.coverage||{}),loading:true};
  try{
    const d=(await api('/api/v1/test-cases/coverage?application_key='+encodeURIComponent(state.appKey||'sand-bench'))).data||{};
    state.coverage={...d,loading:false,error:null};
  }catch(e){state.coverage={loading:false,error:e.message};}
  if(state.view==='catalog-coverage'){renderSideNav();renderCurrentView();}
}
// Home view — a board of per-application tiles. Lands here when the user
// clicks the GAVRIQ logo in the top-left or lands on /catalog/ without a
// hash. Each tile shows the application's case + run metrics; clicking a
// tile switches the console context to that application and opens its
// Overview.
async function loadApplicationBoard(){
  if(state.appBoard&&state.appBoard.loading)return;
  state.appBoard={...(state.appBoard||{}),loading:true};
  try{
    const apps=state.applications&&state.applications.length?state.applications:((await api('/api/v1/applications')).data||[]);
    const perApp=await Promise.all(apps.map(async(a)=>{
      const [summary,runs]=await Promise.all([
        api('/api/v1/test-cases/summary?application_key='+encodeURIComponent(a.key)).catch(()=>null),
        api('/api/v1/ui/runs?application_key='+encodeURIComponent(a.key)+'&limit=1').catch(()=>null),
      ]);
      return {app:a, summary:summary||{}, runsTotal:(runs&&runs.total)||0, lastRun:runs&&runs.data&&runs.data[0]||null};
    }));
    state.appBoard={rows:perApp,loading:false,loaded:true,error:null};
  }catch(e){state.appBoard={loading:false,loaded:true,error:e.message};}
  if(state.view==='home')renderHomeView();
}
function renderHomeView(){
  el('viewTitle').textContent='Home';
  const b=state.appBoard;
  if(!b){loadApplicationBoard();el('content').innerHTML=skeletonHtml();return;}
  if(b.loading&&!b.rows){el('content').innerHTML=skeletonHtml();return;}
  if(b.error){el('content').innerHTML=`<div class="card empty">Could not load the application board: ${esc(b.error)} <button class="btn" data-action="home-refresh">Retry</button></div>`;return;}
  const rows=b.rows||[];
  const total={apps:rows.length,cases:rows.reduce((n,r)=>n+((r.summary&&r.summary.total)||0),0),runs:rows.reduce((n,r)=>n+(r.runsTotal||0),0)};
  const kpis=`<div class="kpi-grid">${kpi('Applications',total.apps,'onboarded')}${kpi('Test cases',total.cases,'across every application')}${kpi('Test runs',total.runs,'executed so far')}</div>`;
  const tiles=rows.map(r=>{
    const s=r.summary||{};
    const t=s.total||0,p=s.passing||0,f=s.failing||0,sk=s.blocked||0,nr=s.notRun||0; // passing + failing + skipped + never run = cases
    const rate=t?Math.round(p/t*100):null;
    const tone=f?'red':p===t&&t>0?'green':t?'amber':'never';
    const last=r.lastRun?`Last run ${esc(when(r.lastRun.created_at))} · ${esc(r.lastRun.status||'')}`:'No runs yet';
    return `<button type="button" class="app-tile tone-${tone}" data-action="home-pick" data-app="${esc(r.app.key)}">
      <div class="app-tile-head"><div class="app-tile-title">${esc(r.app.name||r.app.key)}</div><div class="app-tile-sub">${esc(r.app.key)}</div></div>
      <div class="app-tile-kpis"><span><b>${t}</b> cases</span><span><b>${p}</b> passing</span><span><b>${f}</b> failing</span>${sk?`<span title="latest result was skipped or blocked, so there is no verdict yet"><b>${sk}</b> skipped</span>`:''}${nr?`<span><b>${nr}</b> never run</span>`:''}<span><b>${r.runsTotal||0}</b> runs</span></div>
      <div class="app-tile-foot">${rate!=null?`<span class="chip chip-${tone}">${rate}% passing</span>`:'<span class="muted small">no runs yet</span>'}<span class="muted small">${last}</span></div>
    </button>`;
  }).join('')||'<div class="card empty">No applications onboarded yet. Add one in Settings → Applications.</div>';
  el('content').innerHTML=`<div class="group-head first"><h2>GAVRIQ Test Engine</h2><span class="muted small">Pick an application to open its catalog. ${esc(envName())} is selected · ${plural(total.apps,'application')} onboarded.</span><span style="flex:1"></span><button class="btn" data-action="home-refresh" title="Reload the board">Refresh</button></div>
    ${kpis}
    <div class="app-tiles">${tiles}</div>
    <p class="muted small" style="margin-top:14px">Click an application tile above to switch the console's context to it — the sidebar menus will populate with that application's test cases, suites, and runs.</p>`;
}
function renderCoverageView(){
  el('viewTitle').textContent='Catalog coverage · plain-language fields';
  const c=state.coverage;
  if(!c){loadCoverage();el('content').innerHTML=skeletonHtml();return;}
  if(c.loading&&!c.findings){el('content').innerHTML=skeletonHtml();return;}
  if(c.error){el('content').innerHTML=`<div class="card empty">Could not load coverage: ${esc(c.error)}</div>`;return;}
  const sev=(f)=>f.severity==='high'?'red':f.severity==='medium'?'amber':'';
  const rows=(c.findings||[]).map(f=>{
    const miss=f.missing.length?`<span class="chip chip-fail">missing: ${esc(f.missing.join(', '))}</span>`:'';
    const thin=f.thin.length?`<span class="chip chip-warn">thin: ${esc(f.thin.join(', '))}</span>`:'';
    return `<tr><td><a href="#/case/${esc(f.case_id)}">${esc(f.case_key)}</a></td><td>${esc(f.name)}</td><td class="muted small">${esc(f.application)} · ${esc(f.test_type)}</td><td>${miss} ${thin}</td><td><span class="chip chip-${sev(f)||'idle'}">${esc(f.severity)}</span></td></tr>`;
  }).join('')||'<tr><td colspan="5" class="empty">Every active case passes the plain-language audit.</td></tr>';
  const sum=`<div class="kpi-grid">${kpi('Cases audited',c.total,'active cases')}${kpi('Clean',c.clean,'all plain-language fields present',c.clean?'green':'')}${kpi('With findings',c.with_findings,'need review',c.with_findings?'amber':'')}${kpi('High severity',c.by_severity.high,'missing two or more of objective / steps / expected',c.by_severity.high?'red':'')}</div>`;
  el('content').innerHTML=`<div class="card"><div class="card-head"><h2>Catalog coverage</h2><button class="btn" data-action="coverage-refresh">Refresh</button></div><div class="hp-body"><p class="muted small">Every active case is checked for the plain-language fields the Test cases screen expects: <b>Objective</b> (≥ ${esc(c.min_objective_chars)} characters), <b>Preconditions</b>, <b>Steps</b>, <b>Expected result</b>, and <b>Test data</b> (either <code>test_data</code> or <code>test_data_ref</code>). Script-driven cases skip the steps check — their steps live in the automation script. Click a case key to open it and fill in the gaps.</p>${sum}<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Case</th><th>Name</th><th>Application · Type</th><th>Findings</th><th>Severity</th></tr></thead><tbody>${rows}</tbody></table></div></div></div>`;
}
// Each settings sub-page returns its own card HTML with its own Save button.
// The dispatcher at the bottom of this block picks one based on state.view.
function renderConfigRetentionCard(s){
  return `<div class="card"><div class="card-head"><h2>Run retention</h2></div>
    <div class="hp-body">
      <p class="muted small">Test runs older than this many days are deleted automatically by a routine job, along with their evidence — including runs kept for compliance. Test cases themselves are never deleted. Minimum 5 days.</p>
      <div class="toolbar" style="border:none;padding:0">
        <input type="number" id="retentionDays" min="5" max="365" value="${esc(s.run_retention_days)}" style="width:90px">
        <button class="btn primary" data-action="save-retention">Save</button>
        ${s.updated_at?`<span class="muted small">last changed ${esc(when(s.updated_at))}</span>`:''}
      </div>
      <div id="retentionError" class="field-error" hidden></div>
    </div></div>`;
}
function renderConfigTimeoutsCard(s){
  const timeouts=s.test_type_timeout_seconds||{};
  const types=Object.keys(timeouts).sort();
  const typeRows=types.map(t=>{
    const secs=Number(timeouts[t])||30;
    const label=t.replace(/[-_]/g,' ').replace(/^./,c=>c.toUpperCase());
    return `<tr><td><input type="checkbox" class="timeoutPick" data-type="${esc(t)}" aria-label="Select ${esc(label)} for bulk edit"></td><td>${esc(label)} <span class="muted small">${esc(t)}</span></td><td><input type="number" class="timeoutSecs" data-type="${esc(t)}" min="5" max="604800" step="5" value="${esc(secs)}" style="width:90px"> seconds</td></tr>`;
  }).join('');
  const bulkBar=`<div class="toolbar" style="border:none;padding:4px 0 10px;gap:10px;align-items:center;flex-wrap:wrap">
    <label class="muted small"><input type="checkbox" id="timeoutPickAll" aria-label="Select all"> Select all</label>
    <span class="spacer" style="flex:1"></span>
    <label class="muted small">Set selected to <input type="number" id="bulkSetSecs" min="5" max="604800" step="5" value="30" style="width:84px"> seconds <button class="btn" data-action="timeouts-bulk-set">Apply</button></label>
    <label class="muted small">Change selected by <input type="number" id="bulkDeltaSecs" min="-604800" max="604800" step="5" value="10" style="width:84px"> seconds <button class="btn" data-action="timeouts-bulk-delta">Apply</button></label>
    <button class="btn" data-action="timeouts-reset-defaults" title="Reset selected rows to 30 seconds">Reset to 30 s</button>
  </div>`;
  return `<div class="card"><div class="card-head"><h2>Test case run timeout</h2></div>
      <div class="hp-body">
        <p class="muted small">A running test case is killed and recorded as "Timed out" once it runs longer than its test type's limit below. Every type defaults to 30 seconds. Select rows and apply a bulk change, or edit each row directly.</p>
        ${bulkBar}
        <div class="table-wrap"><table><thead><tr><th style="width:28px"></th><th>Test type</th><th>Timeout</th></tr></thead><tbody>${typeRows}</tbody></table>
        <div style="margin-top:10px"><button class="btn primary" data-action="save-timeouts">Save timeouts</button><div id="timeoutsError" class="field-error" hidden></div></div>
      </div></div>`;
}
function renderConfigCircuitBreakerCard(s){
  return `<div class="card"><div class="card-head"><h2>Failure circuit breaker</h2></div>
      <div class="hp-body">
        <p class="muted small">If this many test cases in a row fail — at the start of a run or partway through it — the rest of that run is stopped instead of continuing to burn through a broken build.</p>
        <div class="toolbar" style="border:none;padding:0">
          <input type="number" id="failureLimit" min="1" max="1000" value="${esc(s.consecutive_failure_limit)}" style="width:90px"> consecutive failures
        </div>
        <div style="margin-top:10px"><button class="btn primary" data-action="save-circuit-breaker">Save</button><div id="circuitBreakerError" class="field-error" hidden></div></div>
      </div></div>`;
}
function renderConfigAutoFixCard(s){
  return `<div class="card"><div class="card-head"><h2>Auto-fix &amp; fixer agent</h2></div>
      <div class="hp-body">
        <p class="muted small">The auto-fix loop reruns failing cases (transient failures) and asks the fixer agent to patch the test case source for real defects. Production (Sand Bench) is the baseline: when the agent decides a failure is a prod defect, it files a defect and parks the loop — never patches the app.</p>
        <div class="toolbar" style="border:none;padding:0;gap:14px;flex-wrap:wrap">
          <label class="muted small">Default max attempts <input type="number" id="setAutoFixMax" min="1" max="20" step="1" value="${esc(s.auto_fix_default_max_attempts??1)}" style="width:72px"></label>
          <label class="muted small">Fixer mode
            <select id="setFixerMode" style="margin-left:4px">
              <option value="off"${s.fixer_agent_mode==='off'?' selected':''}>off — never open a proposal</option>
              <option value="propose"${s.fixer_agent_mode==='propose'?' selected':''}>propose — open a proposal, wait for operator Apply</option>
              <option value="auto"${(!s.fixer_agent_mode||s.fixer_agent_mode==='auto')?' selected':''}>auto — apply + reseed + rerun with no human step</option>
            </select>
          </label>
          <label class="muted small">Max diff size <input type="number" id="setFixerDiffCap" min="10" max="100000" step="10" value="${esc(s.fixer_agent_diff_cap_lines??400)}" style="width:88px"> lines</label>
        </div>
        <div style="margin-top:10px"><button class="btn primary" data-action="save-fixer">Save</button><div id="fixerError" class="field-error" hidden></div></div>
        <p class="muted small" style="margin-top:10px">The host-side fixer agent (<code>scripts/start-fixer-agent.ps1</code>) polls for proposals and calls the local <code>claude</code> CLI. Without a running agent, proposals stay in <em>pending</em> on the Fix log.</p>
      </div></div>`;
}
function renderConfigInsightsCard(_s){
  // Local-only settings (persist to the browser's localStorage). The server
  // doesn't carry these — they are per-operator preferences on this browser
  // so the auto-refresh cadence and the Anthropic API key apply here only.
  let hours=6;let hasKey=false;
  try{hours=Number(localStorage.getItem('te.insightsRefreshHours'))||6;}catch{}
  try{hasKey=!!localStorage.getItem('te.anthropicKey');}catch{}
  return `<div class="card"><div class="card-head"><h2>Quality insights</h2></div>
    <div class="hp-body">
      <p class="muted small">The holistic insights summary on the Quality insights page refreshes on this cadence. The Anthropic API key below is used by the AI analyst if you have one — otherwise the engine falls back to rules-based recommendations (which do not need a key).</p>
      <div class="toolbar" style="border:none;padding:0;gap:14px;flex-wrap:wrap;align-items:flex-start">
        <label class="muted small">Auto-refresh every <input type="number" id="setInsightsRefresh" min="1" max="72" step="1" value="${esc(hours)}" style="width:76px"> hours</label>
      </div>
      <div class="toolbar" style="border:none;padding:0;gap:14px;flex-wrap:wrap;margin-top:10px">
        <label class="muted small" style="flex:1 1 320px;max-width:600px">Anthropic API key <input type="password" id="setAnthropicKey" placeholder="${hasKey?'•••••• (stored locally)':'sk-ant-…'}" style="width:100%;max-width:420px" autocomplete="off"></label>
        <button class="btn" data-action="clear-anthropic-key" title="Remove the stored key from this browser">Clear key</button>
      </div>
      <div style="margin-top:10px"><button class="btn primary" data-action="save-insights-settings">Save</button><div id="insightsSettingsError" class="field-error" hidden></div></div>
      <p class="muted small" style="margin-top:10px">The key is stored only in this browser's localStorage (<code>te.anthropicKey</code>). The engine never sees it unless you pass it through an outbound request.</p>
    </div></div>`;
}
function renderConfigView(){
  const titles={
    'config-retention':'Settings · Run retention',
    'config-timeouts':'Settings · Test case run timeout',
    'config-per-type-retention':'Settings · Past runs retained per test type',
    'config-circuit-breaker':'Settings · Failure circuit breaker',
    'config-auto-fix':'Settings · Auto-fix & fixer agent',
    'config-remote-triggers':'Settings · Remote execution triggers',
    'config-insights':'Settings · Quality insights',
  };
  el('viewTitle').textContent=titles[state.view]||'Settings';
  // Remote triggers is file-backed (no settings row needed); the others all
  // need /api/v1/settings loaded first.
  if(state.view==='config-remote-triggers'){el('content').innerHTML=renderRemoteTriggers();return;}
  const s=state.settings;
  if(!s){el('content').innerHTML=skeletonHtml();return;}
  if(s.error){el('content').innerHTML=`<div class="card empty">Could not load settings: ${esc(s.error)}</div>`;return;}
  if(state.view==='config-retention')el('content').innerHTML=renderConfigRetentionCard(s);
  else if(state.view==='config-timeouts')el('content').innerHTML=renderConfigTimeoutsCard(s);
  else if(state.view==='config-per-type-retention')el('content').innerHTML=renderPerTypeRetention(s);
  else if(state.view==='config-circuit-breaker')el('content').innerHTML=renderConfigCircuitBreakerCard(s);
  else if(state.view==='config-auto-fix')el('content').innerHTML=renderConfigAutoFixCard(s);
  else if(state.view==='config-insights')el('content').innerHTML=renderConfigInsightsCard(s);
  else el('content').innerHTML=renderConfigRetentionCard(s);
}

/**
 * Read-only panel listing the entries in config/remote-triggers.json. The file
 * is the source of truth — this view is informational so an operator can see
 * which repos are wired up, where to POST, and whether the shared secret env
 * is set on the engine.
 */
function renderRemoteTriggers(){
  const rt=state.remoteTriggers;
  if(!rt)return `<div class="card" style="margin-top:12px"><div class="card-head"><h2>Remote execution triggers</h2></div><div class="hp-body"><p class="muted small">Loading…</p></div></div>`;
  if(rt.error)return `<div class="card" style="margin-top:12px"><div class="card-head"><h2>Remote execution triggers</h2></div><div class="hp-body"><p class="muted small">Could not load: ${esc(rt.error)}</p></div></div>`;
  const file=rt.file||'config/remote-triggers.json';
  const header=`<p class="muted small">Source of truth is the file <code>${esc(file)}</code>. Edit it on disk — no restart needed; the engine reads it fresh on every webhook call. Secrets are referenced by env-var name and are never stored in the file.</p>`;
  const list=Array.isArray(rt.triggers)?rt.triggers:[];
  if(!list.length)return `<div class="card" style="margin-top:12px"><div class="card-head"><h2>Remote execution triggers</h2></div><div class="hp-body">${header}<p class="muted small">No entries configured.</p></div></div>`;
  const rows=list.map(t=>{
    const enabled=t.enabled!==false;
    const secret=t.secret_configured?'<span class="pill ok">set</span>':'<span class="pill bad">unset</span>';
    const scope=t.scope&&Object.keys(t.scope).length?`<div class="muted small">Scope: ${esc(JSON.stringify(t.scope))}</div>`:'<div class="muted small">Scope: all cases</div>';
    return `<tr>
      <td><strong>${esc(t.project_key)}</strong>${enabled?'':' <span class="pill bad">disabled</span>'}</td>
      <td>${esc(t.application)} → ${esc(t.environment)}</td>
      <td>${esc(t.remote_name||'origin')}/${esc(t.branch)}<div class="muted small">${esc(t.repo_url||t.local_mirror)}</div></td>
      <td>${esc(t.secret_env||'—')} ${secret}</td>
      <td><code style="word-break:break-all">${esc(t.webhook_url)}</code>${scope}</td>
    </tr>`;
  }).join('');
  return `<div class="card" style="margin-top:12px"><div class="card-head"><h2>Remote execution triggers</h2><span class="muted small">${plural(list.length,'project')}</span></div>
    <div class="hp-body">${header}
      <div class="table-wrap"><table><thead><tr><th>Project</th><th>App → Env</th><th>Branch</th><th>Secret env</th><th>Webhook URL</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted small" style="margin-top:8px">On a commit, the engine queues a deploy → run-all → teardown cycle on the mapped environment. The host-side deploy script fetches origin, resolves the commit, and builds. GitHub signs with <code>X-Hub-Signature-256</code>; a plain curl can send the secret in <code>X-Webhook-Secret</code>.</p>
    </div></div>`;
}
// ---------------------------------------------------------------------------
// Configuration · Applications and Environments maintenance pages
// ---------------------------------------------------------------------------
function appFormHtml(){
  const f=state.appForm;
  return `<div class="card" data-form="app" style="margin-bottom:12px"><div class="card-head"><h2>New application</h2></div>
    <div class="form-row"><span class="form-label">Key</span><input type="text" id="appKey" value="${esc(f.key)}" placeholder="sand-bench"></div>
    <div class="form-row"><span class="form-label">Name</span><input type="text" id="appName" value="${esc(f.name)}" placeholder="Sand Bench"></div>
    <div class="form-row"><span class="form-label">Description</span><input type="text" id="appDescription" value="${esc(f.description)}" style="width:min(520px,100%)"></div>
    <div class="form-row"><span class="form-label">Status</span><select id="appStatus"><option value="active"${f.status==='active'?' selected':''}>Active</option><option value="inactive"${f.status==='inactive'?' selected':''}>Inactive</option></select></div>
    <div class="form-row"><span></span><div><button class="btn primary" data-action="app-save">Save</button> <button class="btn" data-action="app-new">Cancel</button><div id="appError" class="field-error" hidden></div></div></div>
  </div>`;
}
function renderConfigAppsView(){
  el('viewTitle').textContent='Configuration · Applications';
  const list=state.applications||[];
  let h=`<div class="group-head first"><h2>Applications</h2><div class="hp-actions"><button class="btn primary" data-action="app-new">${state.appFormOpen?'Cancel':'+ New application'}</button></div></div>`;
  if(state.appFormOpen)h+=appFormHtml();
  const rows=list.map(a=>`<tr><td>${esc(a.key)}</td><td>${esc(a.name)}</td><td>${esc(a.status||'active')}</td><td class="muted small">${esc(a.description||'—')}</td></tr>`).join('');
  h+=`<div class="card"><div class="card-head"><h2>Registered applications</h2><span class="muted small">${plural(list.length,'application')}</span></div><div class="table-wrap"><table><thead><tr><th>Key</th><th>Name</th><th>Status</th><th>Description</th></tr></thead><tbody>${rows||'<tr><td colspan="4" class="empty">No applications yet.</td></tr>'}</tbody></table></div></div>`;
  el('content').innerHTML=h;
}
async function saveApplication(btn){
  formError('appError','');
  const key=el('appKey').value.trim(),name=el('appName').value.trim();
  if(!key||!name)return formError('appError','Key and name are required.');
  const description=el('appDescription').value.trim(),status=el('appStatus').value;
  btn.disabled=true;
  try{
    await postJson('/api/v1/applications',{key,name,description:description||null,status});
    toast('Application "'+name+'" added');
    state.appFormOpen=false;
    await loadApplications();
    renderSideNav();renderCurrentView();
  }catch(e){formError('appError','Save failed: '+e.message);btn.disabled=false;}
}
function envFormHtml(){
  const f=state.envForm,inf=f.infra||EMPTY_INFRA_FORM;
  const safetyRow=c=>`<label class="type-check" style="flex-direction:column;align-items:flex-start;gap:2px"><span class="muted small">${esc(c.replace(/_/g,' '))}</span><select id="envSafety_${c}" style="width:160px"><option value="allowed"${f.safety[c]==='allowed'?' selected':''}>Allowed</option><option value="approval_required"${f.safety[c]==='approval_required'?' selected':''}>Approval required</option><option value="prohibited"${f.safety[c]==='prohibited'?' selected':''}>Prohibited</option></select></label>`;
  return `<div class="card" data-form="env" style="margin-bottom:12px"><div class="card-head"><h2>${f.id?'Edit environment · '+esc(f.key):'New environment'}</h2></div>
    <div class="form-row"><span class="form-label">Key</span><input type="text" id="envKey" value="${esc(f.key)}" placeholder="render-cloud"${f.id?' disabled':''}></div>
    <div class="form-row"><span class="form-label">Name</span><input type="text" id="envName" value="${esc(f.name)}" placeholder="Render Cloud"></div>
    <div class="form-row"><span class="form-label">Type</span><select id="envType">${ENV_TYPES.map(t=>`<option value="${esc(t)}"${f.env_type===t?' selected':''}>${esc(t)}</option>`).join('')}</select></div>
    <div class="form-row"><span class="form-label">Web URL</span><input type="text" id="envBaseUrl" value="${esc(f.base_url)}" placeholder="https://app.example.com/" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">API URL</span><input type="text" id="envApi" value="${esc(f.api)}" placeholder="blank if the API is served from the same host as Web" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">Database (viewer) URL</span><input type="text" id="envDbviewer" value="${esc(f.dbviewer)}" placeholder="e.g. https://dbviewer.example.com" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">Testhub URL</span><input type="text" id="envTesthub" value="${esc(f.testhub)}" placeholder="optional — only needed for eventing/MQ cases" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">Applications</span><input type="text" id="envApps" value="${esc(f.applications)}" placeholder="sand-bench (comma-separated — blank offers it to every application)" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">Sign-in tenant</span><input type="text" id="envTenant" value="${esc(f.tenant)}" placeholder="acme-demo"></div>
    <div class="form-row"><span class="form-label">Sign-in username</span><input type="text" id="envUsername" value="${esc(f.username)}" placeholder="operator.acme"></div>
    <div class="form-row"><span class="form-label">Password env var</span><div><input type="text" id="envPasswordEnv" value="${esc(f.password_env)}" placeholder="e.g. SB_RENDER_PASSWORD" style="width:260px"><div class="muted small">Name of an environment variable set on the engine host that holds the real password — the password itself is never stored here. Leave blank if sign-in needs none.</div></div></div>
    <div class="form-row"><span class="form-label">Safety policy</span><div style="display:flex;flex-wrap:wrap;gap:12px">${SAFETY_CATEGORIES.map(safetyRow).join('')}</div></div>
    <div class="form-row"><span class="form-label">Lifecycle</span><div><select id="envInfraDriver"><option value=""${inf.driver?'':' selected'}>Always on — never deployed or torn down from here</option><option value="compose"${inf.driver==='compose'?' selected':''}>Local Docker stack — deployed and torn down by the infra agent</option></select><div class="muted small">A managed stack runs only while it is being tested: deployed on request or when a run needs it, torn down after the run, when idle, or when up too long (Configuration › Infrastructure).</div></div></div>
    <div class="form-row"><span class="form-label">Deploy script</span><input type="text" id="envInfraScript" value="${esc(inf.script)}" placeholder="deploy/staging/deploy.mjs" style="width:min(420px,100%)"></div>
    <div class="form-row"><span class="form-label">Compose project</span><input type="text" id="envInfraProject" value="${esc(inf.compose_project)}" placeholder="sand-bench-staging"></div>
    <div class="form-row"><span class="form-label">Default ref</span><input type="text" id="envInfraRef" value="${esc(inf.default_ref)}" placeholder="main"></div>
    <div class="form-row"><span class="form-label">Teardown hours</span><div><input type="number" id="envInfraIdle" value="${esc(inf.idle_teardown_hours)}" placeholder="policy" min="0" style="width:90px"> idle · <input type="number" id="envInfraMax" value="${esc(inf.max_uptime_hours)}" placeholder="policy" min="0" style="width:90px"> up <span class="muted small">(blank = the lifecycle policy's values)</span></div></div>
    <div class="form-row"><span></span><div><button class="btn primary" data-action="env-save">Save</button> <button class="btn" data-action="env-new">Cancel</button><div id="envError" class="field-error" hidden></div></div></div>
  </div>`;
}
const EMPTY_INFRA_FORM={driver:'',script:'',compose_project:'',default_ref:'',idle_teardown_hours:'',max_uptime_hours:''};
function openEnvForm(env){
  state.envFormOpen=true;
  if(!env){
    state.envForm={id:null,key:'',name:'',env_type:'remote',base_url:'',applications:'',api:'',dbviewer:'',testhub:'',tenant:'',username:'',password_env:'',safety:{...SAFETY_DEFAULT},infra:{...EMPTY_INFRA_FORM}};
  }else{
    const v=(env.config&&env.config.vars)||{};
    const se=(env.config&&env.config.secret_env)||{};
    const apps=(env.config&&env.config.applications)||[];
    const sp=env.safety_policy||{};
    const inf=env.infra||(env.config&&env.config.infra)||{};
    state.envForm={
      id:env.id,key:env.key,name:env.name,env_type:env.env_type||'remote',base_url:env.base_url||'',
      applications:apps.join(', '),
      api:v.api||'',dbviewer:v.dbviewer||'',testhub:v.testhub||'',tenant:v.tenant||'',username:v.username||'',
      password_env:se.password||'',
      safety:Object.fromEntries(SAFETY_CATEGORIES.map(c=>[c,sp[c]||SAFETY_DEFAULT[c]])),
      infra:{driver:inf.driver==='compose'?'compose':'',script:inf.script||'',compose_project:inf.compose_project||'',default_ref:inf.default_ref||'',idle_teardown_hours:inf.idle_teardown_hours??'',max_uptime_hours:inf.max_uptime_hours??''},
    };
  }
  renderCurrentView();
}
function statusChip(label,p){
  if(p===undefined)return'';
  if(p===null)return `<span class="chip">${esc(label)} n/a</span>`;
  return `<span class="chip chip-${p.ok?'pass':'fail'}" title="${esc(p.error||('HTTP '+p.status))}">${esc(label)} ${p.ok?'up':'down'}</span>`;
}
function envStatusHtml(id){
  const st=state.envStatus.get(id);
  const btn=`<button class="btn small-btn" style="margin-top:0" data-action="env-check" data-id="${esc(id)}">${st?'Recheck':'Check status'}</button>`;
  if(!st)return btn;
  if(st.loading)return '<span class="pulse"></span> checking…';
  if(st.error)return `<span class="chip chip-fail">check failed</span> ${btn}`;
  return `${statusChip('Web',st.web)} ${statusChip('API',st.api)} ${statusChip('DB',st.db)} ${btn}`;
}
async function checkEnvStatus(btn){
  const id=btn.dataset.id;
  state.envStatus.set(id,{loading:true});
  renderCurrentView();
  try{
    const res=await api('/api/v1/environments/'+encodeURIComponent(id)+'/status');
    state.envStatus.set(id,res.data);
  }catch(e){
    state.envStatus.set(id,{error:e.message});
  }
  renderCurrentView();
}
function renderConfigEnvsView(){
  el('viewTitle').textContent='Configuration · Environments';
  const list=state.environments||[];
  let h=`<div class="group-head first"><h2>Environments</h2><div class="hp-actions"><button class="btn primary" data-action="env-new">${state.envFormOpen?'Cancel':'+ New environment'}</button></div></div>`;
  if(state.envFormOpen)h+=envFormHtml();
  const rows=list.map(e=>`<tr><td>${esc(e.key)}</td><td>${esc(e.name)}</td><td class="muted small">${esc(e.env_type||'—')}</td><td>${e.base_url?`<a href="${esc(e.base_url)}" target="_blank" rel="noopener">${esc(e.base_url)}</a>`:'—'}</td><td class="muted small">${esc(e.status||'active')}</td><td class="nowrap">${e.infra?stackChipHtml(e,'Managed Docker stack — see Configuration › Infrastructure'):'<span class="muted small">always on</span>'}</td><td class="nowrap">${envStatusHtml(e.id)}</td><td class="nowrap"><button class="btn small-btn" style="margin-top:0" data-action="env-edit" data-id="${esc(e.id)}">Edit</button></td></tr>`).join('');
  h+=`<div class="card"><div class="card-head"><h2>Registered environments</h2><span class="muted small">${plural(list.length,'environment')}</span></div><div class="table-wrap"><table><thead><tr><th>Key</th><th>Name</th><th>Type</th><th>Web URL</th><th>Status</th><th>Stack</th><th>Live check</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="8" class="empty">No environments yet.</td></tr>'}</tbody></table></div></div>`;
  el('content').innerHTML=h;
}
async function saveEnvironment(btn){
  formError('envError','');
  const f=state.envForm;
  const key=f.id?f.key:el('envKey').value.trim();
  const name=el('envName').value.trim();
  if(!key||!name)return formError('envError','Key and name are required.');
  const env_type=el('envType').value,base_url=el('envBaseUrl').value.trim();
  const apiUrl=el('envApi').value.trim(),dbviewer=el('envDbviewer').value.trim(),testhub=el('envTesthub').value.trim();
  const tenant=el('envTenant').value.trim(),username=el('envUsername').value.trim(),passwordEnv=el('envPasswordEnv').value.trim();
  const appsRaw=el('envApps').value.trim();

  const vars={};
  if(base_url)vars.web=base_url;
  if(apiUrl)vars.api=apiUrl;
  if(dbviewer)vars.dbviewer=dbviewer;
  if(testhub)vars.testhub=testhub;
  if(tenant)vars.tenant=tenant;
  if(username)vars.username=username;
  if(passwordEnv)vars.password='';
  const config={};
  if(appsRaw)config.applications=appsRaw.split(',').map(s=>s.trim()).filter(Boolean);
  if(Object.keys(vars).length)config.vars=vars;
  if(passwordEnv)config.secret_env={password:passwordEnv};
  const driver=el('envInfraDriver')?el('envInfraDriver').value:'';
  if(driver==='compose'){
    const script=el('envInfraScript').value.trim();
    if(!/^deploy\/[\w.-]+\/deploy\.mjs$/.test(script))return formError('envError','Deploy script must look like deploy/<name>/deploy.mjs (a script in this repository).');
    const hours=id=>{const v=el(id).value.trim();return v===''?null:Number(v);};
    config.infra={driver:'compose',script,compose_project:el('envInfraProject').value.trim()||null,default_ref:el('envInfraRef').value.trim()||null,idle_teardown_hours:hours('envInfraIdle'),max_uptime_hours:hours('envInfraMax')};
  }else if(f.id&&f.infra&&f.infra.driver){
    config.infra=null; // was managed, no longer: the stack is left as it is and never touched again
  }
  const safety_policy={};
  for(const c of SAFETY_CATEGORIES){const sel=el('envSafety_'+c);if(sel)safety_policy[c]=sel.value;}

  btn.disabled=true;
  try{
    if(f.id){
      await api('/api/v1/environments/'+encodeURIComponent(f.id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({name,env_type,base_url:base_url||null,config,safety_policy})});
      toast('Environment "'+name+'" updated');
    }else{
      await postJson('/api/v1/environments',{key,name,env_type,base_url:base_url||null,config,safety_policy});
      toast('Environment "'+name+'" added');
    }
    state.envFormOpen=false;
    state.envStatus=new Map();
    await loadSummary();
    renderSideNav();renderCurrentView();
  }catch(e){formError('envError','Save failed: '+e.message);btn.disabled=false;}
}
// ---------------------------------------------------------------------------
// Scope picker — "which test cases" — shared by Schedule runs and Reports.
// A scope is a saved selection, not a suite: nothing is created or left behind.
// ---------------------------------------------------------------------------
// Scope-picker case lookup: looks against whatever has been hydrated into the
// sparse cache (any case the user has pulled by browsing). If the text matches
// nothing in cache, we trigger a server lookup and the picker re-renders when
// it lands. Returns null until the lookup resolves.
function findCaseByText(t){
  const v=String(t||'').trim().toLowerCase();if(!v)return null;
  const hit=state.cases.find(c=>String(c.key).toLowerCase()===v)||state.cases.find(c=>String(c.name).toLowerCase()===v);
  if(hit)return hit;
  // Not in cache — fire a tiny lookup (debounced) and let the next render pick it up.
  scopeCaseLookup(v);
  return null;
}
const scopeCaseLookup=debounce(async(text)=>{
  const key='search:'+text;
  if(state.viewCases.has(key))return;
  await loadViewCases(key,'&q='+encodeURIComponent(text)+'&limit=20');
},200);
function scopeCases(f){
  if(f.kind==='types')return [...new Map(f.types.flatMap(t=>casesForType(t)).map(c=>[c.id,c])).values()];
  if(f.kind==='suite')return casesInSuite(f.suiteId);
  if(f.kind==='case'){const c=findCaseByText(f.caseText);return c?[c]:[];}
  if(f.kind==='selected'){const keys=new Set(f.caseKeys);return state.cases.filter(c=>keys.has(c.key));}
  return state.cases;
}
/**
 * How many cases a scope resolves to, using the fast counts endpoint when it
 * has it — not the sparse state.cases cache. scopeCases above only returns
 * cases that have been pulled into state.idx by navigating to a type/suite
 * page; on Create run we never pull them, so scopeCases returned [] while
 * the user could clearly see "(42)" next to the type they ticked. This
 * helper fixes the "Nothing to run" false alarm by asking the counts
 * endpoint directly.
 */
function scopeCount(f){
  if(!f)return 0;
  if(f.kind==='types')return (f.types||[]).reduce((n,t)=>n+countForType(t),0);
  if(f.kind==='suite')return f.suiteId?countForSuite(f.suiteId):0;
  if(f.kind==='case')return findCaseByText(f.caseText||'')?1:0;
  if(f.kind==='selected')return (f.caseKeys||[]).length;
  return totalCases();
}
/**
 * Build the scope payload /api/v1/runs expects. The server already knows how
 * to resolve test_types / suites / case_keys into executions, so we don't
 * need the client to hold the full case list in memory.
 */
function buildRunScope(f){
  const base=buildRunScopeKind(f);
  // "Only the cases whose last result was …" narrows any choice above; the server reads each case's latest
  // result on the chosen environment, so the run is built from what happened last, not from a stale list.
  if(f.lastResult&&base!==null)return { ...base, last_result:[f.lastResult] };
  if(f.lastResult&&f.kind==='all')return { last_result:[f.lastResult] };
  return base;
}
function buildRunScopeKind(f){
  if(f.kind==='types')return { test_types: (f.types||[]).slice() };
  if(f.kind==='suite'){
    const s=state.idx&&state.idx.suiteById.get(f.suiteId);
    return s?{ suites: [s.key] }:null;
  }
  if(f.kind==='case'){
    const c=findCaseByText(f.caseText||'');
    return c?{ case_keys: [c.key] }:null;
  }
  if(f.kind==='selected')return { case_keys: (f.caseKeys||[]).slice() };
  return null; // "all" → no scope, server runs everything for app+env
}
const LAST_RESULT_CHOICES=[['','Any result'],['passed','Passed last time'],['failed','Failed last time'],['never_run','Never run'],['skipped','Skipped last time']];
function lastResultLabel(v){const c=LAST_RESULT_CHOICES.find(x=>x[0]===v);return c?c[1].toLowerCase():'';}
function scopeLabel(f){
  const l=scopeLabelKind(f);
  return f.lastResult?l+' · only cases that '+(f.lastResult==='never_run'?'have never run':f.lastResult==='skipped'?'were skipped last time':f.lastResult==='passed'?'passed last time':'failed last time'):l;
}
function scopeLabelKind(f){
  if(f.kind==='types')return 'Test types: '+(f.types.map(typeTitle).join(', ')||'none');
  if(f.kind==='suite'){const s=state.idx&&state.idx.suiteById.get(f.suiteId);return 'Suite: '+(s?(s.name||s.key):'—');}
  if(f.kind==='case'){const c=findCaseByText(f.caseText);return 'Test case: '+(c?c.name:'—');}
  if(f.kind==='selected')return plural(f.caseKeys.length,'selected test case');
  return 'Everything';
}
function scopePickerHtml(prefix,f){
  const kinds=[['all','Everything'],['types','Test types'],['suite','A test suite'],['case','One test case']];
  if(f.caseKeys&&f.caseKeys.length)kinds.push(['selected',plural(f.caseKeys.length,'selected case')]);
  const radios=kinds.map(([k,l])=>`<label class="type-check"><input type="radio" name="${prefix}Kind" value="${k}"${f.kind===k?' checked':''}> ${esc(l)}</label>`).join('');
  let detail='';
  if(f.kind==='types')detail=`<div class="type-check-grid">${typeList().map(t=>{const n=countForType(t.id);return `<label class="type-check"><input type="checkbox" data-scopetype="${prefix}" value="${esc(t.id)}"${f.types.includes(t.id)?' checked':''}${n?'':' disabled'}> ${esc(t.title)} <span class="muted small">(${n})</span></label>`;}).join('')}</div>`;
  else if(f.kind==='suite')detail=state.suites.length?`<select id="${prefix}Suite">${state.suites.map(s=>`<option value="${esc(s.id)}"${f.suiteId===s.id?' selected':''}>${esc(s.name||s.key)} (${countForSuite(s.id)})</option>`).join('')}</select>`:'<span class="muted small">No suites yet — select cases in any list and use “Save selected as suite”.</span>';
  else if(f.kind==='case'){
    // Lazy typeahead: datalist is populated from a server search response (up
    // to 20 suggestions) that fires as the user types. The scope-cases cache
    // keyed by the current text persists across re-renders so a repeat edit of
    // the same name doesn't re-hit the server.
    const text=String(f.caseText||'');
    const sKey='search:'+text.trim().toLowerCase();
    const entry=text?state.viewCases.get(sKey):null;
    const suggestions=entry&&entry.rows?entry.rows:[];
    const err=text&&entry&&entry.loaded&&!entry.loading&&!findCaseByText(text)?'<div class="field-error">No test case with that name or key.</div>':'';
    detail=`<input type="search" id="${prefix}CaseSearch" list="${prefix}CaseList" placeholder="Type a test case name or key…" value="${esc(text)}" style="width:min(520px,100%)" autocomplete="off"><datalist id="${prefix}CaseList">${suggestions.map(c=>`<option value="${esc(c.key)}">${esc(c.name)}</option>`).join('')}</datalist>${err}`;
  }
  const main=`<div class="form-row"><span class="form-label">Test cases</span><div><div class="radio-row">${radios}</div>${detail?`<div style="margin-top:8px">${detail}</div>`:''}</div></div>`;
  if(prefix!=='sched')return main;  // reports have their own scope; this filter is for runs and schedules
  const last=LAST_RESULT_CHOICES.map(([v,l])=>`<label class="type-check"><input type="radio" name="${prefix}Last" value="${v}"${(f.lastResult||'')===v?' checked':''}> ${esc(l)}</label>`).join('');
  return main+`<div class="form-row"><span class="form-label">Narrow by last result</span><div><div class="radio-row">${last}</div><div class="muted" style="margin-top:4px">Run only the cases that passed, failed, never ran or were skipped the last time on this environment. Choose "Failed last time" to rerun the failures.</div></div></div>`;
}
function readScopeForm(prefix,f){
  const lr=document.querySelector(`input[name="${prefix}Last"]:checked`);if(lr)f.lastResult=lr.value;
  const k=document.querySelector(`input[name="${prefix}Kind"]:checked`);
  const prev=f.kind;if(k)f.kind=k.value;
  if(prev!==f.kind){if(f.kind==='suite'&&!f.suiteId&&state.suites[0])f.suiteId=state.suites[0].id;return;}  // detail inputs on screen belong to the previous kind
  const types=[...document.querySelectorAll(`[data-scopetype="${prefix}"]`)];if(types.length)f.types=types.filter(x=>x.checked).map(x=>x.value);
  const s=el(prefix+'Suite');if(s)f.suiteId=s.value;
  const c=el(prefix+'CaseSearch');if(c)f.caseText=c.value;
}
function formError(id,msg){const x=el(id);if(x){x.hidden=!msg;x.textContent=msg||'';}return false;}

// ---------------------------------------------------------------------------
// Schedule runs
// ---------------------------------------------------------------------------
async function loadSchedules(){
  try{state.schedules=(await api('/api/v1/schedules')).data||[];}catch(e){state.schedules={error:e.message};}
  renderSideNav();
  if(state.view==='schedules')renderCurrentView();
}
function scheduleWhat(s){
  const sc=s.scope||{};
  if(sc.label)return sc.label;
  if(sc.suites&&sc.suites.length)return 'Suite: '+sc.suites.join(', ');
  if(sc.case_keys&&sc.case_keys.length)return plural(sc.case_keys.length,'test case');
  if(sc.test_types&&sc.test_types.length)return 'Types: '+sc.test_types.join(', ');
  if(sc.tags&&sc.tags.length)return 'Tags: '+sc.tags.join(', ');
  if(s.application_id)return 'Everything';
  if(s.test_case_ids&&s.test_case_ids.length)return plural(s.test_case_ids.length,'test case');
  return s.test_suite_id?'A test suite':'—';
}
const DAY_NAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function prettyCron(e,tz){
  const parts=String(e||'').trim().split(/\s+/);if(parts.length!==5)return e+' ('+tz+')';
  const [m,h,dom,mon,dow]=parts;const pad=n=>String(n).padStart(2,'0');
  const hmm=/^\d+$/.test(m)&&/^\d+$/.test(h)?pad(h)+':'+pad(m):'';
  if(mon==='*'&&dom==='*'&&dow==='*'&&hmm)return 'daily at '+hmm+' '+tz;
  if(mon==='*'&&dom==='*'&&hmm&&/^[0-6](,[0-6])*$/.test(dow))return dow.split(',').map(d=>DAY_NAMES[Number(d)]).join('/')+' at '+hmm+' '+tz;
  if(mon==='*'&&dow==='*'&&hmm&&/^\d+$/.test(dom))return 'day '+dom+' at '+hmm+' '+tz;
  if(/^\*\/\d+$/.test(h)&&m==='0'&&mon==='*'&&dom==='*'&&dow==='*')return 'every '+h.slice(2)+' h';
  return e+' ('+tz+')';
}
function scheduleWhen(s){
  const e=String(s.cron_expression||'');
  const sc=s.scope||{};
  const af=sc.auto_fix&&sc.auto_fix.enabled?' · auto-fix x'+(sc.auto_fix.max_attempts||2):'';
  if(/^at:/i.test(e))return 'Once · '+new Date(e.slice(3)).toLocaleString()+af;
  if(/^every:/i.test(e)){const n=Number(e.slice(6));const base=n&&n%60===0?'Every '+(n/60)+' h':'Every '+e.slice(6)+' min';return base+af;}
  if(e){const cap=sc.max_fires?' · stops after '+sc.max_fires:'';return 'Repeats · '+prettyCron(e,s.time_zone||'UTC')+cap+af;}
  return s.event_trigger?'On event · '+s.event_trigger+af:'—';
}
function openScheduleForm(preset){
  state.schedForm={
    name:'',nameTouched:false,
    kind:'all',types:[],suiteId:'',caseText:'',caseKeys:[],
    envId:state.envId||'',
    // "Create run" default: fire right away. Users who want a schedule flip to Once / Repeat.
    when:'now',at:'',
    repeatMode:'everyMin',
    everyMin:30,everyHour:1,
    dailyTime:'02:00',
    weeklyDays:[1,2,3,4,5],weeklyTime:'09:00',
    monthlyDay:1,monthlyTime:'02:00',
    cron:'0 2 * * *',
    maxFires:'',
    runType:'run_only',
    workers:1, workersTouched:false,
    runMode:'normal', modeWorkers:'', windowMinutes:60, stopAfterFailures:50, pauseSeconds:0, maxPasses:'',
    autoFix:false,autoFixMax:1,
    applicationVersion:(state.appVersion||'main'),
    ...(preset||{})
  };
  state.schedFormOpen=true;
  // Create run is the merged entry point for both run-now and scheduling.
  if(state.view==='create-run'||state.view==='schedules')renderCurrentView();else location.hash='#/create-run';
}
function readSchedForm(){
  const f=state.schedForm;if(!el('schedName'))return;
  const typed=el('schedName').value;
  if(!typed.length)f.nameTouched=false;
  else if(typed!==f.name)f.nameTouched=true;
  f.name=typed;
  f.envId=el('schedEnv').value;
  // Two-level When: top radio picks Run now vs Schedule; the nested radio
  // (schedScheduleType, only rendered when Schedule is selected) picks Once
  // vs Repeating. The final f.when is one of 'now' | 'once' | 'repeat' so the
  // rest of the form logic and the save path keep working unchanged.
  const top=document.querySelector('input[name="schedWhen"]:checked');
  if(top){
    if(top.value==='now')f.when='now';
    else if(top.value==='schedule'){
      const sub=document.querySelector('input[name="schedScheduleType"]:checked');
      f.when=sub?sub.value:(f.when==='repeat'?'repeat':'once');
    }else{
      // Legacy value from a cached render: 'once' / 'repeat' land directly.
      f.when=top.value;
    }
  }
  if(el('schedAt'))f.at=el('schedAt').value;
  if(el('schedRepeatMode'))f.repeatMode=el('schedRepeatMode').value;
  if(el('schedEveryMin'))f.everyMin=Number(el('schedEveryMin').value)||f.everyMin;
  if(el('schedEveryHour'))f.everyHour=Number(el('schedEveryHour').value)||f.everyHour;
  if(el('schedDailyTime'))f.dailyTime=el('schedDailyTime').value||f.dailyTime;
  if(el('schedWeeklyTime'))f.weeklyTime=el('schedWeeklyTime').value||f.weeklyTime;
  const days=[...document.querySelectorAll('[data-schedday]')];
  if(days.length)f.weeklyDays=days.filter(d=>d.checked).map(d=>Number(d.dataset.schedday));
  if(el('schedMonthlyDay'))f.monthlyDay=Math.max(1,Math.min(28,Number(el('schedMonthlyDay').value)||f.monthlyDay));
  if(el('schedMonthlyTime'))f.monthlyTime=el('schedMonthlyTime').value||f.monthlyTime;
  if(el('schedCron'))f.cron=el('schedCron').value;
  if(el('schedMaxFires')){const n=el('schedMaxFires').value.trim();f.maxFires=n?Math.max(1,Math.min(100000,Number(n)||0))||'':'';}
  if(el('schedRunType'))f.runType=el('schedRunType').value;
  if(el('schedWorkers')){const n=Math.floor(Number(el('schedWorkers').value));if(Number.isFinite(n)&&n>=1&&n<=60)f.workers=n;}
  if(el('schedRunMode'))f.runMode=el('schedRunMode').value;
  if(el('schedModeWorkers'))f.modeWorkers=el('schedModeWorkers').value.trim();
  if(el('schedWindowMinutes')){const n=Number(el('schedWindowMinutes').value);if(Number.isFinite(n)&&n>0)f.windowMinutes=n;}
  if(el('schedStopAfter')){const n=Math.floor(Number(el('schedStopAfter').value));if(Number.isFinite(n)&&n>=1)f.stopAfterFailures=n;}
  if(el('schedPause')){const n=Math.floor(Number(el('schedPause').value));if(Number.isFinite(n)&&n>=0)f.pauseSeconds=n;}
  if(el('schedMaxPasses'))f.maxPasses=el('schedMaxPasses').value.trim();
  if(el('schedAutoFix'))f.autoFix=!!el('schedAutoFix').checked;
  if(el('schedAutoFixMax')){const n=Number(el('schedAutoFixMax').value);if(Number.isFinite(n)&&n>=1&&n<=20)f.autoFixMax=Math.round(n);}
  if(el('schedVersion'))f.applicationVersion=el('schedVersion').value.trim()||'main';
  readScopeForm('sched',f);
}
function buildCron(f){
  const hhmm=s=>{const [h,m]=String(s||'').split(':').map(n=>parseInt(n,10));return [Number.isFinite(m)?m:0,Number.isFinite(h)?h:0];};
  if(f.repeatMode==='everyMin'){const n=Math.max(1,Math.min(1440,Number(f.everyMin)||30));return 'every:'+n;}
  if(f.repeatMode==='everyHour'){const n=Math.max(1,Math.min(23,Number(f.everyHour)||1));return n===1?'0 * * * *':'0 */'+n+' * * *';}
  if(f.repeatMode==='daily'){const [m,h]=hhmm(f.dailyTime);return m+' '+h+' * * *';}
  if(f.repeatMode==='weekly'){const [m,h]=hhmm(f.weeklyTime);const days=(f.weeklyDays&&f.weeklyDays.length?[...f.weeklyDays]:[1]).map(Number).sort((a,b)=>a-b).join(',');return m+' '+h+' * * '+days;}
  if(f.repeatMode==='monthly'){const [m,h]=hhmm(f.monthlyTime);const d=Math.max(1,Math.min(28,Number(f.monthlyDay)||1));return m+' '+h+' '+d+' * *';}
  return String(f.cron||'0 2 * * *').trim();
}
function summariseRepeat(f){
  if(f.when==='once'){if(f.at){try{return 'at '+new Date(f.at).toLocaleString();}catch{}}return 'once';}
  if(f.repeatMode==='everyMin')return 'every '+(f.everyMin||30)+' min';
  if(f.repeatMode==='everyHour'){const n=Number(f.everyHour)||1;return n===1?'hourly':'every '+n+' h';}
  if(f.repeatMode==='daily')return 'daily '+(f.dailyTime||'02:00');
  if(f.repeatMode==='weekly'){const days=(f.weeklyDays||[]).slice().sort((a,b)=>a-b).map(d=>DAY_NAMES[d]).join('/');return (days||'wk')+' '+(f.weeklyTime||'09:00');}
  if(f.repeatMode==='monthly')return 'monthly d'+(f.monthlyDay||1)+' '+(f.monthlyTime||'02:00');
  return 'cron';
}
function autoScheduleName(f){
  // Tune: build a readable, sentence-cased name of the form
  //   "<Scope> on <env> <when> [<run-type>] [<version>] [× <max>]"
  // Dropped the raw app key from "All …" because the current application is
  // shown next to the Create run heading already, and dropped bare "types" /
  // "Suite —" fallbacks that landed when the picker was blank.
  const parts=[];
  const appName=((state.applications||[]).find(a=>a.key===state.appKey)||{}).name||state.appKey||'application';
  if(f.kind==='all')parts.push('All '+appName+' cases');
  else if(f.kind==='types'){
    if(f.types&&f.types.length){
      const n=scopeCount(f);
      parts.push((f.types.map(typeTitle).join(' + '))+' ('+plural(n,'case')+')');
    }
  }
  else if(f.kind==='suite'&&f.suiteId){
    const s=state.idx&&state.idx.suiteById.get(f.suiteId);
    if(s){const n=countForSuite(f.suiteId);parts.push('Suite: '+(s.name||s.key)+(n?' ('+plural(n,'case')+')':''));}
  }
  else if(f.kind==='case'){const c=findCaseByText(f.caseText);if(c)parts.push('Case: '+(c.name||c.key));}
  else if(f.kind==='selected'&&(f.caseKeys||[]).length)parts.push(plural(f.caseKeys.length,'selected case'));
  const env=(state.environments||[]).find(e=>e.id===f.envId);
  if(env)parts.push('on '+(env.name||env.key));
  const whenPart=summariseRepeat(f);
  if(whenPart&&whenPart!=='once')parts.push(whenPart);
  const rt={run_only:'',deploy_run_teardown:'deploy + teardown',deploy_and_run:'deploy + keep',deploy_only:'deploy only',deploy_run_teardown_loop:'loop',clean_cycle:'clean cycle'}[f.runType||'run_only'];
  if(rt)parts.push(rt);
  if(f.applicationVersion&&f.applicationVersion!=='main')parts.push('@ '+f.applicationVersion);
  if(f.when==='repeat'&&f.maxFires)parts.push('× '+f.maxFires);
  let name=parts.filter(Boolean).join(' · ');
  if(!name)name='Untitled run';
  if(Array.isArray(state.schedules)){
    const used=new Set(state.schedules.map(s=>s.name));
    if(used.has(name)){let i=2;while(used.has(name+' #'+i))i++;name=name+' #'+i;}
  }
  return name;
}
function repeatModeInputs(f,tz){
  if(f.repeatMode==='everyMin')return `<input type="number" id="schedEveryMin" min="1" max="1440" step="1" value="${esc(f.everyMin||30)}" style="width:100px"> <span class="muted small">minutes</span>`;
  if(f.repeatMode==='everyHour')return `<input type="number" id="schedEveryHour" min="1" max="23" step="1" value="${esc(f.everyHour||1)}" style="width:100px"> <span class="muted small">hours</span>`;
  if(f.repeatMode==='daily')return `<span class="muted small">at</span> <input type="time" id="schedDailyTime" value="${esc(f.dailyTime||'02:00')}"> <span class="muted small">${esc(tz)}</span>`;
  if(f.repeatMode==='weekly'){
    const picked=new Set((f.weeklyDays||[]).map(Number));
    const checks=DAY_NAMES.map((lbl,idx)=>`<label class="type-check" style="margin-right:8px"><input type="checkbox" data-schedday="${idx}"${picked.has(idx)?' checked':''}> ${lbl}</label>`).join('');
    return `<div>${checks}</div><div style="margin-top:6px"><span class="muted small">at</span> <input type="time" id="schedWeeklyTime" value="${esc(f.weeklyTime||'09:00')}"> <span class="muted small">${esc(tz)}</span></div>`;
  }
  if(f.repeatMode==='monthly')return `<span class="muted small">on day</span> <input type="number" id="schedMonthlyDay" min="1" max="28" step="1" value="${esc(f.monthlyDay||1)}" style="width:80px"> <span class="muted small">at</span> <input type="time" id="schedMonthlyTime" value="${esc(f.monthlyTime||'02:00')}"> <span class="muted small">${esc(tz)}</span>`;
  return `<input type="text" id="schedCron" value="${esc(f.cron||'0 2 * * *')}" style="width:220px"><div class="muted small" style="margin-top:6px">Five cron fields (minute hour day month weekday) in ${esc(tz)}, or every:N for every N minutes.</div>`;
}
// Run types shared with the Overview deploy bar — plus "run_only" which just
// queues the run without touching the stack.
const SCHED_RUN_TYPES=[
  ['run_only','Just run (do not touch the stack)'],
  ['deploy_run_teardown','Deploy, run, then tear down'],
  ['deploy_run_teardown_loop','Loop: deploy, run, tear down × N'],
  ['clean_cycle','Clean cycle: tear down + prune, then deploy–run–teardown × N'],
  ['deploy_and_run','Deploy and run (stack stays up afterwards)'],
  ['deploy_only','Deploy only (no run)'],
];
// Only a managed Docker stack (env.infra) can be torn down; a remote deploy API can only deploy. Every other
// environment is "always on", and asking the engine to deploy it is refused by the server.
function runTypeAllowed(env,type){
  if(type==='run_only')return true;
  if(env&&env.infra)return true;
  return !!(env&&env.has_deploy_api)&&(type==='deploy_and_run'||type==='deploy_only');
}
// Run mode: Normal, the same case(s) on every worker, or an endurance window. The two new modes repeat cases you
// pick, so they need an explicit selection; they use one sign-in identity per worker (at most 15 of an environment's 20).
function explicitCaseCount(f){const s=buildRunScope(f);return s&&Array.isArray(s.case_keys)?s.case_keys.length:0;}
function runModeBody(f){
  if(f.runMode==='fan_out')return {kind:'fan_out',...(f.modeWorkers?{workers:Number(f.modeWorkers)}:{})};
  if(f.runMode==='endurance')return {kind:'endurance',duration_seconds:Math.round(Number(f.windowMinutes||60)*60),stop_after_failures:Number(f.stopAfterFailures)||50,pause_seconds:Number(f.pauseSeconds)||0,...(f.modeWorkers?{workers:Number(f.modeWorkers)}:{}),...(f.maxPasses?{max_passes:Number(f.maxPasses)}:{})};
  return null;
}
function runModeRowHtml(f){
  const ok=explicitCaseCount(f)>0;
  if(!ok&&f.runMode!=='normal')f.runMode='normal';
  const opt=(v,l)=>`<option value="${v}"${f.runMode===v?' selected':''}${v!=='normal'&&!ok?' disabled':''}>${esc(l)}</option>`;
  const more=f.runMode==='normal'?'':`<div style="margin-top:8px"><label class="muted small">Workers <input type="number" id="schedModeWorkers" min="1" max="60" value="${esc(f.modeWorkers)}" placeholder="all allowed" style="width:100px"></label>${f.runMode==='endurance'?` <label class="muted small">Window (minutes) <input type="number" id="schedWindowMinutes" min="1" max="10080" value="${esc(f.windowMinutes)}" style="width:100px"></label> <label class="muted small">Stop after <input type="number" id="schedStopAfter" min="1" value="${esc(f.stopAfterFailures)}" style="width:80px"> failures</label> <label class="muted small">Pause between passes (s) <input type="number" id="schedPause" min="0" value="${esc(f.pauseSeconds)}" style="width:80px"></label> <label class="muted small">Max passes <input type="number" id="schedMaxPasses" min="1" value="${esc(f.maxPasses)}" placeholder="none" style="width:90px"></label>`:''}</div><div class="muted small" style="margin-top:6px">Each worker uses one sign-in identity, so at most 15 of the environment's 20 can be used. <b>Estimated finish:</b> <span id="modeEstimate">…</span></div>`;
  return `<div class="form-row"><span class="form-label">Run mode</span><div><select id="schedRunMode">${opt('normal','Normal')}${opt('fan_out','Same case(s) on all workers')}${opt('endurance','Endurance window (repeat for a time)')}</select>${ok?'':'<span class="muted small"> Choose one or more cases above to use the other modes.</span>'}${more}</div></div>`;
}
function scheduleFormHtml(){
  const f=state.schedForm;
  const env=state.environments.find(e=>e.id===f.envId);
  if(!runTypeAllowed(env,f.runType))f.runType='run_only';
  const runTypeNote=env&&env.infra?''
    :env&&env.has_deploy_api?'This environment can be deployed through its deploy API, but the engine cannot tear it down, so the teardown, loop and clean-cycle run types are not available.'
    :'This environment is always on: the engine never deploys or tears it down, so only "Just run" is available. The other run types need a managed Docker stack (Settings › Environments › Lifecycle).';
  if(!f.nameTouched)f.name=autoScheduleName(f);
  const n=scopeCases(f).length;
  const tz=(Array.isArray(state.schedules)&&state.schedules[0]&&state.schedules[0].time_zone)||'UTC';
  const facetVersions=(state.runsList&&state.runsList.facets&&state.runsList.facets.versions)||[];
  const versions=['main',...facetVersions].filter((v,i,a)=>v&&a.indexOf(v)===i);
  const versionDataList=versions.map(v=>`<option value="${esc(v)}">`).join('');
  const repeatPreview=f.when==='repeat'?`<div class="muted small" style="margin-top:6px">Saves as <code>${esc(buildCron(f))}</code>${f.maxFires?' · stops after '+esc(f.maxFires)+' runs':''}</div>`:'';
  const whenDetail=f.when==='once'
    ?`<input type="datetime-local" id="schedAt" value="${esc(f.at)}"> <span class="muted small">your local time — runs once, then the schedule is done</span>`
    :`<div class="form-row" style="margin:0"><span class="form-label">Repeat</span><div>
        <select id="schedRepeatMode">
          <option value="everyMin"${f.repeatMode==='everyMin'?' selected':''}>Every N minutes</option>
          <option value="everyHour"${f.repeatMode==='everyHour'?' selected':''}>Every N hours</option>
          <option value="daily"${f.repeatMode==='daily'?' selected':''}>Every day at a time</option>
          <option value="weekly"${f.repeatMode==='weekly'?' selected':''}>Specific days of the week</option>
          <option value="monthly"${f.repeatMode==='monthly'?' selected':''}>Monthly on a day</option>
          <option value="advanced"${f.repeatMode==='advanced'?' selected':''}>Advanced (cron)</option>
        </select>
        <div style="margin-top:8px">${repeatModeInputs(f,tz)}</div>
        ${repeatPreview}
        <div class="form-row" style="margin-top:10px"><span class="form-label">Stop after</span><div><input type="number" min="1" step="1" id="schedMaxFires" value="${esc(f.maxFires||'')}" placeholder="unlimited" style="width:120px"> <span class="muted small">runs (leave empty for no limit)</span></div></div>
      </div></div>`;
  const nameHint=f.nameTouched?'You named this run — clear the box to let it auto-name from your choices again.':'Auto-named from the options below. Type here to override.';
  // The merged form: when === 'now' queues the run / deploy / cycle right away;
  // when === 'once' or 'repeat' saves a schedule. The runner-side payload picks
  // the right endpoint in saveCreateRun / saveSchedule.
  const isNow=f.when==='now';
  const isSchedule=f.when==='once'||f.when==='repeat';
  const submitLabel=isNow?'▶ Create run':'🗓 Save schedule';
  const headTitle=state.view==='create-run'?'Create a run':'Schedule a run';
  const headSub=isNow?' · fires immediately':' · fires on the schedule';
  // Two-level When: top radios pick Run now vs Schedule. When Schedule is
  // selected a nested radio picks Once vs Repeating; the detail pane follows
  // that nested choice. Having Schedule as a single top choice keeps the form
  // compact and matches the operator's mental model: "now or later".
  const topRadios=`<div class="radio-row">
    <label class="type-check"><input type="radio" name="schedWhen" value="now"${isNow?' checked':''}> Run now</label>
    <label class="type-check"><input type="radio" name="schedWhen" value="schedule"${isSchedule?' checked':''}> Schedule</label>
  </div>`;
  const nestedRadios=isSchedule?`<div class="radio-row" style="margin-top:10px;padding-left:18px;border-left:2px solid var(--line)">
    <label class="type-check"><input type="radio" name="schedScheduleType" value="once"${f.when==='once'?' checked':''}> Once, at a date and time</label>
    <label class="type-check"><input type="radio" name="schedScheduleType" value="repeat"${f.when==='repeat'?' checked':''}> Repeating</label>
  </div>`:'';
  const schedulePane=isSchedule?`<div style="margin-top:8px;padding-left:18px;border-left:2px solid var(--line)">${whenDetail}</div>`:'';
  const whenPane=isNow
    ?'<div class="muted small" style="margin-top:8px">The run is queued the moment you press <b>Create run</b>. A link to the run appears here and in the toast.</div>'
    :`${nestedRadios}${schedulePane}`;
  const whenRadios=topRadios;
  const resultCard=state.createRunResult?createRunResultHtml(state.createRunResult):'';
  return `<div class="card" data-form="sched"><div class="card-head"><h2>${esc(headTitle)}</h2><span class="muted small">${esc(state.appKey||'')} · ${plural(n,'test case')} in this selection${esc(headSub)}</span></div>
    <div class="form-row"><span class="form-label">Name</span><div><input type="text" id="schedName" value="${esc(f.name)}" placeholder="auto-named from your choices" style="width:min(520px,100%)"><div class="muted small" style="margin-top:4px">${esc(nameHint)}</div></div></div>
    ${scopePickerHtml('sched',f)}
    <div class="form-row"><span class="form-label">Environment</span><div><select id="schedEnv">${state.environments.map(e=>`<option value="${esc(e.id)}"${e.id===f.envId?' selected':''}>${esc(e.name||e.key)}</option>`).join('')||'<option value="">No environment available</option>'}</select></div></div>
    <div class="form-row"><span class="form-label">Branch / version</span><div><input type="text" id="schedVersion" list="schedVersionList" value="${esc(f.applicationVersion||'main')}" placeholder="main" style="width:220px" autocomplete="off"><datalist id="schedVersionList">${versionDataList}</datalist><div class="muted small" style="margin-top:4px">Which branch, tag, or version of the app to run against. Stamped on every run queued from this form.</div></div></div>
    <div class="form-row"><span class="form-label">Run type</span><div><select id="schedRunType">${SCHED_RUN_TYPES.map(([v,l])=>`<option value="${esc(v)}"${f.runType===v?' selected':''}${runTypeAllowed(env,v)?'':' disabled'}>${esc(l)}</option>`).join('')}</select><div class="muted small" style="margin-top:4px">"Just run" queues an execution; the others shape the deploy around it. On <b>Run now</b> the loop and clean-cycle options drive the full cycle run API; otherwise the schedule stamps the choice for the scheduler to apply.</div>${runTypeNote?`<div class="muted small" style="margin-top:4px">${esc(runTypeNote)}</div>`:''}</div></div>
    ${isNow&&f.runType==='run_only'?`<div class="form-row"><span class="form-label">Workers</span><div><input type="number" id="schedWorkers" min="1" max="60" step="1" value="${esc(f.workers||1)}" style="width:90px"> <span class="muted small" id="schedWorkersHint">Checking recommended capacity…</span><div class="muted small" style="margin-top:4px">A worker is a runner process. Each worker can take several executions at once; those executions contain the test cases.</div></div></div>`:''}
    ${isNow&&f.runType==='run_only'?runModeRowHtml(f):''}
    <div class="form-row"><span class="form-label">On failure</span><div><label class="type-check"><input type="checkbox" id="schedAutoFix"${f.autoFix?' checked':''}> Auto-fix loop</label> <span class="muted small">retry up to</span> <input type="number" id="schedAutoFixMax" min="1" max="20" step="1" value="${esc(f.autoFixMax||1)}" style="width:72px"${f.autoFix?'':' disabled'}> <span class="muted small">attempts</span><div class="muted small" style="margin-top:4px">Transient failures retry without redeploying. Real failures redeploy the app (production is the baseline) and rerun the failing cases only. Hitting the cap files a defect and parks the loop.</div></div></div>
    <div class="form-row"><span class="form-label">When</span><div>${whenRadios}${whenPane}</div></div>
    <div class="form-row"><span></span><div><button class="btn primary" data-action="create-run-save">${esc(submitLabel)}</button> <a class="btn" href="#/overview">Cancel</a><div id="schedError" class="field-error" hidden></div></div></div>
  </div>${resultCard}`;
}
// Inline result card shown after a successful run / deploy / cycle / schedule
// creation so the operator can jump straight to the thing they just made.
function createRunResultHtml(r){
  if(!r)return '';
  const name=esc(r.name||r.key||'Run');
  if(r.kind==='schedule'){
    return `<div class="card" style="margin-top:12px;border-left:3px solid var(--green)"><div class="card-head"><h2>Scheduled: ${name}</h2><a class="btn" href="#/schedules">View schedules →</a></div><div class="hp-body"><div class="muted small">${esc(r.summary||'')}</div></div></div>`;
  }
  if(r.kind==='cycle'){
    return `<div class="card" style="margin-top:12px;border-left:3px solid var(--green)"><div class="card-head"><h2>Cycle started: ${name}</h2><a class="btn" href="#/overview">View progress →</a></div><div class="hp-body"><div class="muted small">${esc(r.summary||'')}</div></div></div>`;
  }
  if(r.kind==='deploy'){
    return `<div class="card" style="margin-top:12px;border-left:3px solid var(--green)"><div class="card-head"><h2>Deploy queued: ${name}</h2><a class="btn" href="#/overview">View progress →</a></div><div class="hp-body"><div class="muted small">${esc(r.summary||'')}</div></div></div>`;
  }
  const href=r.runId?`#/run/${esc(r.runId)}`:'#/overview';
  return `<div class="card" style="margin-top:12px;border-left:3px solid var(--green)"><div class="card-head"><h2>Run created: ${name}</h2><a class="btn" href="${href}">View run →</a></div><div class="hp-body"><div class="muted small">${esc(r.summary||'')}</div></div></div>`;
}
async function saveSchedule(btn,opts){
  readSchedForm();
  const f=state.schedForm,err=m=>formError('schedError',m);
  err('');
  if(!f.name.trim())return err('Give the schedule a name.');
  if(!f.envId)return err('Choose an environment.');
  const cases=scopeCases(f);
  if(!cases.length)return err('Nothing to run — this selection has no test cases.');
  let cron;
  if(f.when==='once'){
    if(!f.at)return err('Choose the date and time to run.');
    const d=new Date(f.at);
    if(Number.isNaN(d.getTime()))return err('That date and time is not valid.');
    if(d.getTime()<=Date.now())return err('Choose a time in the future.');
    cron='at:'+d.toISOString();
  }else{
    if(f.repeatMode==='weekly'&&(!f.weeklyDays||!f.weeklyDays.length))return err('Pick at least one day of the week.');
    cron=buildCron(f);
    if(!cron)return err('Pick a repeat pattern.');
  }
  let scope={};
  if(f.kind==='suite'){const s=state.idx.suiteById.get(f.suiteId);scope={suites:[s.key],label:scopeLabel(f)};}
  else if(f.kind!=='all')scope={case_keys:cases.map(c=>c.key),label:scopeLabel(f)+(f.kind==='types'?' ('+plural(cases.length,'case')+')':'')};
  else if(f.lastResult)scope={label:scopeLabel(f)};
  if(f.lastResult)scope.last_result=[f.lastResult];  // evaluated each time the schedule fires
  if(f.runType)scope.run_type=f.runType;
  if(f.applicationVersion&&f.applicationVersion.trim())scope.application_version=f.applicationVersion.trim();
  if(f.when==='repeat'&&f.maxFires)scope.max_fires=Number(f.maxFires);
  if(f.autoFix)scope.auto_fix={enabled:true,max_attempts:Math.max(1,Math.min(20,Number(f.autoFixMax)||1))};
  btn.disabled=true;
  try{
    await postJson('/api/v1/schedules',{name:f.name.trim(),application:state.appKey,environment:f.envId,scope,cron_expression:cron});
    if(!(opts&&opts.silent))toast('Scheduled "'+f.name.trim()+'"');
    state.schedFormOpen=false;
    await loadSchedules();
    return {ok:true};
  }catch(e){err('Could not save: '+e.message);btn.disabled=false;return {ok:false};}
}
async function scheduleAction(kind,node){
  const id=node.dataset.id;
  try{
    if(kind==='toggle')await api('/api/v1/schedules/'+encodeURIComponent(id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:node.dataset.enabled!=='true'})});
    else if(kind==='delete'){if(!confirm('Delete the schedule “'+node.dataset.name+'”?'))return;await api('/api/v1/schedules/'+encodeURIComponent(id),{method:'DELETE'});toast('Schedule deleted');}
    else if(kind==='run'){const res=await postJson('/api/v1/schedules/'+encodeURIComponent(id)+'/run',{});toast(res.message||'Run queued','#/history');pollLive();}
  }catch(e){toast('Failed: '+e.message);}
  await loadSchedules();
}
function renderCreateRunView(){
  el('viewTitle').textContent='Create a run';
  if(!state.loaded){el('content').innerHTML=skeletonHtml();return;}
  // The Create run page is always the form itself — not a list — because its job
  // is to kick a new run off (or schedule one). Past schedules live under their
  // own "Schedule runs" entry; the inline "View schedules →" link in the
  // result card jumps there once a schedule is saved.
  if(!state.schedFormOpen)openScheduleForm({when:'now'});
  const head=`<div class="group-head first"><h2>Create a run <span class="muted small">for ${esc(state.appKey||'')}</span></h2><div class="hp-actions"><a class="btn" href="#/schedules">View schedules</a> <a class="btn" href="#/overview">Back to overview</a></div></div>`;
  el('content').innerHTML=head+scheduleFormHtml();
  recommendRunWorkers();
}
let workerRecommendationSeq=0;
async function recommendRunWorkers(){
  const f=state.schedForm;if(!f||f.when!=='now'||f.runType!=='run_only')return;
  const input=el('schedWorkers'),hint=el('schedWorkersHint');if(!input||!hint)return;
  const seq=++workerRecommendationSeq;
  const scope=buildRunScope(f),body={application:state.appKey,environment:f.envId,trigger_source:'manual',dry_run:true};
  if(scope)body.scope=scope;
  const modeBody=runModeBody(f);if(modeBody)body.mode=modeBody;
  try{
    const res=await postJson('/api/v1/runs',body);if(seq!==workerRecommendationSeq||!el('schedWorkers'))return;
    const est=res.data?.estimate;const estEl=el('modeEstimate');
    if(estEl&&est)estEl.textContent=new Date(est.finish_at).toLocaleString()+' — '+est.basis+(est.long_cases&&est.long_cases.length?' · long case: '+est.long_cases.map(c=>c.key).join(', '):'');
    const plan=res.data?.sla_plan;if(!plan)return;
    const recommended=Math.max(1,Math.min(60,Number(plan.target_workers)||1));
    if(!f.workersTouched){f.workers=recommended;el('schedWorkers').value=String(recommended);}
    hint.dataset.capacity=`${recommended} recommended · ${Number(res.data.workers_online)||0} online`;
    hint.textContent=el('schedWorkers').value+' requested · '+hint.dataset.capacity;
  }catch(e){const estEl=el('modeEstimate');if(estEl)estEl.textContent=e.message;hint.textContent='Recommendation unavailable; choose a worker count.';}
}
async function saveCreateRun(btn){
  readSchedForm();
  const f=state.schedForm;const err=m=>formError('schedError',m);
  err('');
  if(!f.envId)return err('Choose an environment.');
  // Scope validation now goes through scopeCount (counts endpoint — accurate
  // even when the full case list is not in memory). The old scopeCases-only
  // check saw [] for kind=types/suite on a fresh Create run page because the
  // sparse state.idx cache had not been hydrated, and surfaced "Nothing to
  // run" even when the type genuinely held cases.
  const nCases=scopeCount(f);
  if(f.kind==='types'&&(!f.types||!f.types.length))return err('Pick at least one test type.');
  if(f.kind==='suite'&&!f.suiteId)return err('Pick a test suite.');
  if(f.kind==='case'&&!findCaseByText(f.caseText||''))return err('Type a known test case name or key.');
  if(f.kind==='selected'&&(!f.caseKeys||!f.caseKeys.length))return err('No cases selected.');
  if(f.kind!=='all'&&nCases<=0)return err(`The ${f.kind==='types'?'selected types have':f.kind==='suite'?'selected suite has':'selection has'} no runnable cases on this application.`);
  // Schedule path reuses the saveSchedule handler verbatim.
  if(f.when==='once'||f.when==='repeat'){
    const okName=f.name&&f.name.trim();
    if(!okName)f.name=autoScheduleName(f);
    const sched=await saveSchedule(btn,{silent:true});
    if(sched&&sched.ok){
      state.createRunResult={kind:'schedule',name:f.name,summary:summariseRepeat(f)+' · '+(nCases?plural(nCases,'case'):'all cases')};
      renderCurrentView();
    }
    return;
  }
  // Run-now path. Route to the right endpoint based on the deploy mode.
  const nameOverride=f.name&&f.name.trim()?f.name.trim():null;
  const version=f.applicationVersion&&f.applicationVersion.trim()?f.applicationVersion.trim():null;
  const af=f.autoFix?{enabled:true,max_attempts:Math.max(1,Math.min(20,Number(f.autoFixMax)||1))}:null;
  const envId=f.envId;
  btn.disabled=true;
  try{
    if(f.runType==='deploy_run_teardown_loop'||f.runType==='clean_cycle'){
      // Cycle run
      const iters=Math.max(1,Math.min(100,state.cycleIterations||1));
      const res=await postJson('/api/v1/cycle-runs',{application:state.appKey,environment:envId,iterations:iters,clean_start:f.runType==='clean_cycle'});
      state.cycleRun=res.data;
      state.createRunResult={kind:'cycle',name:res.data.key,summary:'Cycle · '+iters+' iteration'+(iters===1?'':'s')+' · '+(f.runType==='clean_cycle'?'clean start':'standard loop')};
      toast(res.message||'Cycle started','#/overview');
      renderCurrentView();
      return;
    }
    if(f.runType==='deploy_only'||f.runType==='deploy_and_run'||f.runType==='deploy_run_teardown'){
      // Deploy
      const body={environment_id:envId,application:state.appKey,mode:f.runType==='deploy_only'?'deploy_only':'deploy_and_run',teardown_after_run:f.runType==='deploy_run_teardown'};
      if(version)body.ref=version;
      // Clear any stale banners so progress is unambiguous.
      state.deployStage=null;state.deployRun=null;state.deployLoop=null;
      if(state.cycleRun&&state.cycleRun.status!=='running')state.cycleRun=null;
      const res=await postJson('/api/v1/deployments',body);
      state.deploy=res.data;
      state.createRunResult={kind:'deploy',name:nameOverride||(res.data.ref?'Deploy '+res.data.ref:'Deploy'),summary:f.runType+' · '+envName()};
      toast('Deploy queued','#/overview');
      pollDeployment();
      renderCurrentView();
      return;
    }
    // run_only: route EVERY scope through POST /api/v1/runs. The server
    // resolves test_types / suites / case_keys into the matching executions
    // (see routes/trigger.ts), so we don't need the full case list in memory.
    // This is what fixes the kind=types + kind=suite "Nothing to run" bug.
    const scope=buildRunScope(f);
    const body={ application:state.appKey, environment:envId, trigger_source:'manual' };
    body.requested_workers=Math.max(1,Math.min(60,Number(f.workers)||1));
    if(scope)body.scope=scope;
    const modeBody=runModeBody(f);if(modeBody)body.mode=modeBody;
    if(nameOverride)body.name=nameOverride;
    const meta={...(version?{application_version:version}:{}),...(af?{auto_fix:af}:{}),...(nameOverride?{name:nameOverride}:{})};
    if(Object.keys(meta).length)body.metadata=meta;
    if(version)body.application_version=version;
    const res=await postJson('/api/v1/runs',body);
    const runId=res.data?.run_id||res.data?.id;
    const execs=Array.isArray(res.data?.executions)?res.data.executions.length:0;
    const totalCasesN=res.data?.total_cases||nCases||0;
    state.createRunResult={kind:'run',name:nameOverride||(runId?'Run '+String(runId).slice(0,8):'Run'),runId,summary:(totalCasesN?plural(totalCasesN,'case'):plural(execs,'execution'))+' · '+envName()};
    toast('Run queued — '+(res.data?.message||plural(totalCasesN||execs,'execution')),runId?'#/run/'+runId:'#/overview');
    pollLive();
    renderCurrentView();
  }catch(e){err('Could not create run: '+e.message);}
  finally{btn.disabled=false;}
}
function renderSchedulesView(){
  el('viewTitle').textContent='Schedule runs';
  const all=state.schedules;
  if(!state.loaded||all===null){el('content').innerHTML=skeletonHtml();return;}
  // Schedule runs is a read-only list of existing schedules. The create / edit
  // form that used to live here has moved under Create run → Schedule (so
  // scheduling and run-now sit on the same page and there is no duplicated
  // form). The header carries a muted hint pointing operators to that page.
  let h=`<div class="group-head first"><h2>Scheduled runs <span class="muted small">for ${esc(state.appKey||'')}</span></h2><div class="hp-actions"><a class="btn" href="#/create-run">+ New schedule</a></div></div>`;
  h+=`<div class="muted small" style="margin:-6px 0 10px">Create a new schedule from <a href="#/create-run">Create run</a> and pick <b>Schedule</b> under <i>When</i>.</div>`;
  if(all.error){el('content').innerHTML=h+`<div class="card empty">Could not load schedules: ${esc(all.error)}</div>`;return;}
  const list=all.filter(s=>!s.application_key||s.application_key===state.appKey);
  const envById=new Map(state.environments.map(e=>[e.id,e]));
  const rows=list.map(s=>{
    const once=/^at:/i.test(String(s.cron_expression||''));
    const done=once&&s.last_run_at;
    const st=done?'<span class="badge passed">done</span>':s.enabled?'<span class="badge running">active</span>':'<span class="badge never">paused</span>';
    const env=envById.get(s.environment_id);
    return `<tr><td>${esc(s.name)}</td><td>${esc(scheduleWhat(s))}</td><td class="muted small">${esc(env?(env.name||env.key):(s.environment_key||'—'))}</td><td class="small">${esc(scheduleWhen(s))}</td><td class="muted small">${s.next_run_at?esc(new Date(s.next_run_at).toLocaleString()):'—'}</td><td class="muted small">${s.last_run_at?esc(new Date(s.last_run_at).toLocaleString()):'Never'}</td><td>${st}</td><td class="nowrap">${done?'':`<button class="btn small-btn" style="margin-top:0" data-action="sched-toggle" data-id="${esc(s.id)}" data-enabled="${s.enabled?'true':'false'}">${s.enabled?'Pause':'Resume'}</button> `}<button class="btn small-btn" style="margin-top:0" data-action="sched-run" data-id="${esc(s.id)}">Run now</button> <button class="btn small-btn" style="margin-top:0" data-action="sched-delete" data-id="${esc(s.id)}" data-name="${esc(s.name)}">Delete</button></td></tr>`;
  }).join('');
  h+=`<div class="card"><div class="card-head"><h2>Schedules</h2><span class="muted small">${plural(list.length,'schedule')} · ${list.filter(s=>s.enabled&&!(/^at:/i.test(String(s.cron_expression||''))&&s.last_run_at)).length} active</span></div><div class="table-wrap"><table><thead><tr><th>Name</th><th>What runs</th><th>Environment</th><th>When</th><th>Next run</th><th>Last run</th><th>State</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="8" class="empty">Nothing is scheduled. Use “Schedule a run”, or the Schedule button next to any Run button.</td></tr>'}</tbody></table></div></div>`;
  el('content').innerHTML=h;
}

// ---------------------------------------------------------------------------
// Fix log — audit of what the AI fixer agent proposed and whether each landed.
// Backed by GET /api/v1/fix-proposals (see apps/api/src/routes/fix-proposals.ts).
// ---------------------------------------------------------------------------
async function loadFixProposals(){
  try{state.fixProposals=(await api('/api/v1/fix-proposals?limit=200')).data||[];}catch(e){state.fixProposals={error:e.message};}
  renderSideNav();
  if(state.view==='fixes')renderCurrentView();
}
async function fixAction(kind,node){
  const id=node.dataset.id;
  try{
    if(kind==='reject'){const reason=prompt('Why reject this proposal?','');if(reason===null)return;await postJson('/api/v1/fix-proposals/'+encodeURIComponent(id)+'/reject',{reason});toast('Proposal rejected');}
    else if(kind==='apply'){if(!confirm('Approve and apply this test-case source change?'))return;await postJson('/api/v1/fix-proposals/'+encodeURIComponent(id)+'/apply',{});toast('Proposal approved and applied');}
  }catch(e){toast('Failed: '+e.message);}
  await loadFixProposals();
}
function fixStatusBadge(s){
  const map={pending:'never',claimed:'running',applied:'passed',no_change:'never',rejected:'failed',failed:'failed',regressed:'failed'};
  return `<span class="badge ${map[s]||'never'}">${esc(s)}</span>`;
}
function renderFixesView(){
  el('viewTitle').textContent='Fix log';
  const all=state.fixProposals;
  if(!state.loaded||all===null||all===undefined){el('content').innerHTML=skeletonHtml();return;}
  let h=`<div class="group-head first"><h2>Test-case improvement proposals</h2><div class="hp-actions"><button class="btn" data-action="fixes-reload">Refresh</button></div></div><p class="muted small">The background reviewer checks cases in batches. Every proposed source change waits here for your approval; no periodic review is applied automatically. Failure-triggered fixes still follow the Auto-fix mode.</p>`;
  if(all&&all.error){el('content').innerHTML=h+`<div class="card empty">Could not load fix proposals: ${esc(all.error)}</div>`;return;}
  const list=Array.isArray(all)?all:[];
  if(!list.length){el('content').innerHTML=h+`<div class="card empty">No proposals yet. The periodic reviewer will add suggestions as it works through the catalogue.</div>`;return;}
  const rows=list.map(p=>{
    const diff=p.diff?`<details><summary class="muted small">diff (${esc(String(p.diff).split('\\n').length)} lines)</summary><pre class="small" style="white-space:pre-wrap;max-height:260px;overflow:auto">${esc(p.diff)}</pre></details>`:'<span class="muted small">—</span>';
    const rationale=p.rationale?`<details><summary class="muted small">rationale</summary><div class="small" style="white-space:pre-wrap;max-height:200px;overflow:auto">${esc(p.rationale)}</div></details>`:'';
    const canReject=p.status==='pending'||p.status==='claimed'||p.status==='applied';
    const actions=`${p.status==='pending'&&p.after_source?`<button class="btn primary small-btn" style="margin-top:0" data-action="fix-apply" data-id="${esc(p.id)}">Approve &amp; apply</button> `:''}${canReject?`<button class="btn small-btn" style="margin-top:0" data-action="fix-reject" data-id="${esc(p.id)}">Reject</button>`:''}`;
    const source=p.rationale_inputs?.source==='periodic_review'?'Periodic case review':esc(p.run_id||'—');
    return `<tr><td>${source}</td><td><a href="#/case/${esc(p.case_key)}">${esc(p.case_key)}</a></td><td class="small">${esc(p.source_file||'')}</td><td>${fixStatusBadge(p.status)}</td><td class="muted small">${esc(p.classification||'—')}</td><td>${rationale}</td><td>${diff}</td><td class="muted small">${esc(new Date(p.created_at).toLocaleString())}</td><td class="nowrap">${actions}</td></tr>`;
  }).join('');
  h+=`<div class="card"><div class="card-head"><h2>Proposals</h2><span class="muted small">${plural(list.length,'proposal')} · ${list.filter(p=>p.status==='applied').length} applied · ${list.filter(p=>p.status==='rejected'||p.status==='failed'||p.status==='regressed').length} rejected</span></div><div class="table-wrap"><table><thead><tr><th>Run</th><th>Case</th><th>Source file</th><th>Status</th><th>Classification</th><th>Rationale</th><th>Diff</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  el('content').innerHTML=h;
}

// ---------------------------------------------------------------------------
// Quality Insights summary — a holistic snapshot of test quality for the
// current application, loaded on demand and refreshed on the configured
// cadence (default every 6 hours, settable in Configuration · Insights).
// Backed by GET /api/v1/ui/insights-summary (apps/api/src/routes/ui.ts).
// ---------------------------------------------------------------------------
let insightsAutoRefreshTimer=null;
async function loadInsightsSummary(){
  state.insightsSummary={loading:true,data:state.insightsSummary?.data||null};
  if(state.view==='insights')renderCurrentView();
  try{
    const res=await api('/api/v1/ui/insights-summary?application_key='+encodeURIComponent(state.appKey||''));
    state.insightsSummary={loading:false,data:res.data||null,loadedAt:new Date().toISOString()};
  }catch(e){state.insightsSummary={loading:false,error:e.message};}
  if(state.view==='insights')renderCurrentView();
}
// Apply a holistic-insights recommendation. The server stamps each
// recommendation with a structured apply payload — one of
//   {kind:'run-cases',case_ids,label,auto_fix?}
//   {kind:'open-case',case_id}
//   {kind:'open-fix-log'}
//   {kind:'enable-auto-fix'}
//   {kind:'show-instructions',title,text}
// We confirm with the operator (except for pure navigation) and then route
// to the right action — queueing a run, flipping a server setting, or opening
// an instructions panel the operator reads and dismisses.
async function applyRecommendation(node){
  let apply;
  try{apply=JSON.parse(atob(node.dataset.apply||''));}catch{toast('Could not read the recommendation payload');return;}
  const recId=node.dataset.recId||'rec';
  if(!apply||!apply.kind)return;
  if(apply.kind==='open-case'){
    if(!apply.case_id){toast('No case linked to this recommendation');return;}
    location.hash='#/case/'+encodeURIComponent(apply.case_id);
    return;
  }
  if(apply.kind==='open-fix-log'){location.hash='#/fixes';return;}
  if(apply.kind==='show-instructions'){
    const existing=el('recInstructionsModal');if(existing)existing.remove();
    const wrap=document.createElement('div');wrap.id='recInstructionsModal';
    wrap.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:100';
    const card=document.createElement('div');card.className='card';card.style.cssText='max-width:min(640px,calc(100vw - 48px));width:100%;background:var(--panel);padding:0';
    card.innerHTML=`<div class="card-head"><h2>${esc(apply.title||'How to apply this')}</h2><button class="btn" data-action="dismiss-instructions">Close</button></div><div class="hp-body"><pre class="small" style="white-space:pre-wrap;max-height:50vh;overflow:auto;background:var(--panel2);padding:10px;border-radius:6px">${esc(apply.text||'')}</pre></div>`;
    wrap.appendChild(card);
    wrap.addEventListener('click',e=>{if(e.target===wrap){wrap.remove();}});
    document.body.appendChild(wrap);
    return;
  }
  if(apply.kind==='enable-auto-fix'){
    const current=Number((state.settings||{}).auto_fix_default_max_attempts)||1;
    const target=Math.max(2,current);
    if(!confirm(`Enable the auto-fix loop with ${target} attempts? Failing cases will retry automatically.`))return;
    node.disabled=true;
    try{
      state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({auto_fix_default_max_attempts:target,fixer_agent_mode:'auto'})})).data;
      toast(`Auto-fix enabled (${target} attempts)`);
      loadInsightsSummary();
    }catch(e){toast('Could not enable auto-fix: '+e.message);}
    finally{node.disabled=false;}
    return;
  }
  if(apply.kind==='run-cases'){
    const ids=Array.isArray(apply.case_ids)?apply.case_ids.filter(Boolean):[];
    if(!ids.length){toast('No cases to run — the recommendation may be stale.');return;}
    if(!state.envId){toast('No environment selected.');return;}
    const label=apply.label||plural(ids.length,'case');
    if(!confirm(`Queue a run of ${label} on ${envName()}?`))return;
    node.disabled=true;
    try{
      const body={test_case_ids:ids,environment_id:state.envId,trigger_source:'manual',requested_by:'insights-apply-'+recId};
      const meta={};
      if(apply.auto_fix)meta.auto_fix=apply.auto_fix;
      meta.recommendation=recId;
      body.metadata=meta;
      const res=await postJson('/api/v1/executions',body);
      toast('Queued '+label+' — '+(res.data.name||res.data.key),'#/run/'+res.data.id);
      pollLive();
      loadInsightsSummary();
    }catch(e){toast('Could not apply: '+e.message);}
    finally{node.disabled=false;}
    return;
  }
  toast('Unknown recommendation kind: '+apply.kind);
}
function scheduleInsightsAutoRefresh(){
  if(insightsAutoRefreshTimer)clearInterval(insightsAutoRefreshTimer);
  let hours=6;try{hours=Number(localStorage.getItem('te.insightsRefreshHours'))||6;}catch{}
  const ms=Math.max(1,Math.min(72,hours))*3600000;
  insightsAutoRefreshTimer=setInterval(()=>{if(state.view==='insights')loadInsightsSummary();},ms);
}
function insightsSummaryHtml(){
  const s=state.insightsSummary;
  if(!s){loadInsightsSummary();return `<div class="card"><div class="hp-body"><div class="skel" style="height:160px"></div></div></div>`;}
  if(s.loading&&!s.data)return `<div class="card"><div class="hp-body"><div class="skel" style="height:160px"></div></div></div>`;
  if(s.error)return `<div class="card empty">Could not load insights summary: ${esc(s.error)}</div>`;
  const d=s.data||{};
  const t=d.totals||{};
  let refreshHours=6;try{refreshHours=Number(localStorage.getItem('te.insightsRefreshHours'))||6;}catch{}
  const kpis=`<div class="kpi-grid">${kpi('Cases',t.cases||0,'in catalogue')}${kpi('Never run',t.never_run||0,'no result in the last '+(d.window_days||30)+' days',t.never_run?'amber':'')}${kpi('Flaky',t.flaky||0,'pass sometimes, fail sometimes',t.flaky?'amber':'')}${kpi('Always-failing',t.always_fail||0,'always fail in the window',t.always_fail?'red':'')}${kpi('Avg fail rate',((t.avg_fail_rate||0)*100).toFixed(1)+'%','failures ÷ attempts',t.avg_fail_rate>0.1?'red':'')}${kpi('Avg case duration',(((t.avg_duration_ms||0)/1000).toFixed(1))+'s','per case',t.avg_duration_ms>60000?'amber':'')}${kpi('Runs',t.runs||0,'in the window')}${kpi('Max workers used',t.max_workers||0,'distinct worker ids on this app')}</div>`;
  const recs=(d.recommendations||[]).map(r=>{
    const chip=`<span class="chip chip-${r.severity==='high'?'fail':r.severity==='medium'?'warn':r.severity==='low'?'':'muted'}">${esc(r.severity||'info')}</span>`;
    // Each recommendation that carries an `apply` payload gets an Apply button
    // that the operator confirms. We stash the payload on the DOM node (base64)
    // so the handler can read it back without a round-trip. applyRec() reads it.
    const applyBtn=r.apply?`<button class="btn primary small-btn" style="margin-top:0" data-action="apply-rec" data-rec-id="${esc(r.id)}" data-apply="${esc(btoa(JSON.stringify(r.apply)))}">Apply →</button>`:'';
    return `<li class="qi-finding"><div class="qi-finding-head">${chip}<b>${esc(r.title)}</b><span style="flex:1"></span>${applyBtn}</div>${r.detail?`<p>${esc(r.detail)}</p>`:''}${r.action?`<div class="muted small"><b>Action:</b> ${esc(r.action)}</div>`:''}</li>`;
  }).join('');
  const flakiest=(d.flakiest||[]).map(c=>`<tr><td><a href="#/case/${esc(c.id)}">${esc(c.name||c.key)}</a><div class="key small">${esc(c.key)}</div></td><td class="num">${c.runs}</td><td class="num">${c.passed}</td><td class="num">${c.failed}</td><td class="num">${(((c.avg_duration_ms||0))/1000).toFixed(1)}s</td></tr>`).join('');
  const longest=(d.longest||[]).map(c=>`<tr><td><a href="#/case/${esc(c.id)}">${esc(c.name||c.key)}</a><div class="key small">${esc(c.key)}</div></td><td class="num">${(((c.avg_duration_ms||0))/1000).toFixed(1)}s</td><td class="num">${c.runs}</td></tr>`).join('');
  const runSizes=Object.entries(d.run_size_buckets||{}).map(([b,n])=>`<li>${esc(b)} case${b==='1'?'':'s'} per run · <b>${esc(n)}</b> runs</li>`).join('');
  return `<div class="group-head"><h2>Holistic summary <span class="muted small">last ${d.window_days||30} days${s.loadedAt?' · refreshed '+ago(s.loadedAt):''}</span></h2><div class="hp-actions"><a class="btn" href="#/config-insights">Settings</a> <button class="btn" data-action="insights-summary-reload">Refresh now</button> <span class="muted small">Auto-refresh every ${refreshHours} h</span></div></div>${kpis}
    <div class="card"><div class="card-head"><h2>Recommendations</h2><span class="muted small">${plural((d.recommendations||[]).length,'recommendation')} · rules-based</span></div><div class="hp-body"><ul class="qi-findings" style="list-style:none;padding:0;margin:0">${recs}</ul></div></div>
    <div class="hp-charts qi-even" style="margin-top:16px">
      <div class="card"><div class="card-head"><h2>Flakiest cases</h2></div><div class="table-wrap"><table><thead><tr><th>Case</th><th class="num">Runs</th><th class="num">Pass</th><th class="num">Fail</th><th class="num">Avg dur</th></tr></thead><tbody>${flakiest||'<tr><td colspan="5" class="empty">No flaky cases 🎉</td></tr>'}</tbody></table></div></div>
      <div class="card"><div class="card-head"><h2>Longest-running cases</h2></div><div class="table-wrap"><table><thead><tr><th>Case</th><th class="num">Avg dur</th><th class="num">Runs</th></tr></thead><tbody>${longest||'<tr><td colspan="3" class="empty">No case has recent timing.</td></tr>'}</tbody></table></div></div>
    </div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Run size distribution</h2><span class="muted small">how many cases a run bundles</span></div><div class="hp-body"><ul>${runSizes||'<li class="empty">No runs in the window.</li>'}</ul></div></div>`;
}

// ---------------------------------------------------------------------------
// Defect log + Defect dashboard — SPA views over /api/v1/defect-log and
// /api/v1/defect-log/dashboard. They replace the external /defect-log HTML
// page in the sidebar so operators drilling through defects stay inside the
// console shell.
// ---------------------------------------------------------------------------
async function setDefectResolution(node){
  const id=node.dataset.id,resolution=node.dataset.resolution;
  if(!id||!resolution)return;
  node.disabled=true;
  try{
    await api('/api/v1/defect-log/'+encodeURIComponent(id),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({resolution})});
    toast('Resolution set to '+resolution.replace(/_/g,' '));
    // Patch the in-memory row so the chip updates without a full reload.
    if(state.defectLog&&Array.isArray(state.defectLog.rows)){
      const row=state.defectLog.rows.find(r=>r.id===id);
      if(row){row.resolution=resolution;row.resolution_reviewer='reviewer-local';row.resolution_at=new Date().toISOString();}
    }
    renderCurrentView();
  }catch(e){toast('Could not set resolution: '+e.message);}
  finally{node.disabled=false;}
}
async function bulkDefectResolution(resolution){
  const sel=state.defectLogSelected||new Set();
  if(!sel.size){toast('Nothing selected');return;}
  const ids=[...sel];
  if(!confirm(`Apply reviewer decision "${resolution.replace(/_/g,' ')}" to ${plural(ids.length,'defect')}?`))return;
  try{
    const res=await postJson('/api/v1/defect-log/bulk',{action:'set_resolution',ids,resolution});
    toast(`Decision applied to ${res.data.done} defect${res.data.done===1?'':'s'}${res.data.failed.length?` (${res.data.failed.length} failed)`:''}`);
    state.defectLogSelected=new Set();
    loadDefectLog();
  }catch(e){toast('Bulk apply failed: '+e.message);}
}
async function loadDefectLog(){
  state.defectLog={loading:true,rows:state.defectLog?.rows||[]};
  if(state.view==='defect-log')renderCurrentView();
  try{
    const res=await api('/api/v1/defect-log?application='+encodeURIComponent(state.appKey||''));
    state.defectLog={loading:false,rows:res.data||[]};
  }catch(e){state.defectLog={loading:false,error:e.message,rows:[]};}
  if(state.view==='defect-log')renderCurrentView();
  renderSideNav();
}
async function loadDefectDashboard(){
  state.defectDashboard={loading:true,data:state.defectDashboard?.data||null};
  if(state.view==='defect-dashboard')renderCurrentView();
  try{
    const res=await api('/api/v1/defect-log/dashboard?application='+encodeURIComponent(state.appKey||''));
    state.defectDashboard={loading:false,data:res.data||null};
  }catch(e){state.defectDashboard={loading:false,error:e.message};}
  if(state.view==='defect-dashboard')renderCurrentView();
}
function defectStatusBadge(s){
  const map={open:'failed',investigating:'running',resolved:'passed',closed:'passed',deferred:'never'};
  return `<span class="badge ${map[s]||'never'}">${esc(s||'—')}</span>`;
}
// Reviewer baseline-decision chip for a defect-log row. The three canonical
// values are: fix_test_case (app is baseline), fix_application (test is
// baseline), other. Null = not reviewed yet.
function resolutionChip(r){
  if(!r)return `<span class="chip chip-muted" title="No reviewer decision yet">unreviewed</span>`;
  if(r==='fix_test_case')return `<span class="chip chip-warn" title="Application is the baseline — the test case should be rewritten">Fix test case</span>`;
  if(r==='fix_application')return `<span class="chip chip-fail" title="Test case is the baseline — the application has the defect">Fix application</span>`;
  return `<span class="chip" title="Other resolution (flake, duplicate, environment, …)">Other</span>`;
}
function renderDefectLogView(){
  el('viewTitle').textContent='Defect log';
  const d=state.defectLog;
  if(!d){loadDefectLog();el('content').innerHTML=skeletonHtml();return;}
  if(d.loading&&!d.rows.length){el('content').innerHTML=skeletonHtml();return;}
  const selected=state.defectLogSelected||new Set();
  const head=`<div class="group-head first"><h2>Defect log <span class="muted small">for ${esc(state.appKey||'')}</span></h2><div class="hp-actions"><a class="btn" href="#/defect-dashboard">Open dashboard</a> <button class="btn" data-action="defect-log-reload">Refresh</button></div></div>`;
  if(d.error){el('content').innerHTML=head+`<div class="card empty">Could not load defects: ${esc(d.error)}</div>`;return;}
  if(!d.rows.length){el('content').innerHTML=head+`<div class="card empty">No defects filed yet. A failing deploy loop or a failed run with the fixer agent opens one here.</div>`;return;}
  // Bulk toolbar: tick rows, pick a resolution, apply to every ticked row in
  // one shot. Mirrors the per-row three-way buttons so the reviewer can act
  // on either scale without jumping around.
  const bulkBar=`<div class="toolbar" style="border:none;padding:4px 0 10px;gap:10px;align-items:center;flex-wrap:wrap">
    <label class="muted small"><input type="checkbox" id="defectPickAll"${selected.size===d.rows.length?' checked':''}> Select all (${selected.size}/${d.rows.length})</label>
    <span class="spacer" style="flex:1"></span>
    <span class="muted small">Bulk reviewer decision →</span>
    <button class="btn" data-action="defect-bulk-fix-test"${selected.size?'':' disabled'}>Fix test case (app is baseline)</button>
    <button class="btn" data-action="defect-bulk-fix-app"${selected.size?'':' disabled'}>Fix application (test is baseline)</button>
    <button class="btn" data-action="defect-bulk-other"${selected.size?'':' disabled'}>Other</button>
  </div>`;
  const rows=d.rows.map(x=>{
    const key=esc(x.key||x.id);
    const sev=x.severity?`<span class="chip chip-${x.severity==='critical'||x.severity==='high'?'fail':x.severity==='medium'?'warn':''}">${esc(x.severity)}</span>`:'';
    const createdAt=x.created_at?esc(when(x.created_at)):'—';
    const chk=selected.has(x.id)?' checked':'';
    const resChip=resolutionChip(x.resolution);
    const resSub=x.resolution_reviewer?`<div class="muted small">${esc(x.resolution_reviewer)}${x.resolution_at?' · '+esc(when(x.resolution_at)):''}</div>`:'';
    // Per-row three-way decision buttons. Each sets the resolution to one
    // of fix_test_case / fix_application / other on this single defect.
    const btns=`<div class="hp-actions" style="gap:4px"><button class="btn small-btn" style="margin:0" data-action="defect-set-resolution" data-id="${esc(x.id)}" data-resolution="fix_test_case" title="Mark the application as the baseline — the test case should be rewritten">test</button><button class="btn small-btn" style="margin:0" data-action="defect-set-resolution" data-id="${esc(x.id)}" data-resolution="fix_application" title="Mark the test case as the baseline — the application has the defect">app</button><button class="btn small-btn" style="margin:0" data-action="defect-set-resolution" data-id="${esc(x.id)}" data-resolution="other" title="Flake / duplicate / environment">other</button></div>`;
    return `<tr><td><input type="checkbox" data-defect-pick="${esc(x.id)}"${chk}></td><td>${key}</td><td>${esc(x.title||'—')}</td><td>${defectStatusBadge(x.status)}</td><td>${sev}</td><td>${resChip}${resSub}</td><td>${btns}</td><td class="muted small">${esc(x.environment_key||x.environment||'—')}</td><td class="muted small">${createdAt}</td></tr>`;
  }).join('');
  el('content').innerHTML=head+`<div class="card"><div class="card-head"><h2>${plural(d.rows.length,'defect')}</h2></div><div class="hp-body">${bulkBar}<div class="table-wrap"><table><thead><tr><th style="width:28px"></th><th>Key</th><th>Title</th><th>Status</th><th>Severity</th><th>Reviewer decision</th><th>Set to</th><th>Env</th><th>Opened</th></tr></thead><tbody>${rows}</tbody></table></div></div></div>`;
}
function renderDefectDashboardView(){
  el('viewTitle').textContent='Defect dashboard';
  const d=state.defectDashboard;
  if(!d){loadDefectDashboard();el('content').innerHTML=skeletonHtml();return;}
  if(d.loading&&!d.data){el('content').innerHTML=skeletonHtml();return;}
  const head=`<div class="group-head first"><h2>Defect dashboard <span class="muted small">cross-app rollup</span></h2><div class="hp-actions"><a class="btn" href="#/defect-log">Open the log</a> <button class="btn" data-action="defect-dashboard-reload">Refresh</button></div></div>`;
  if(d.error){el('content').innerHTML=head+`<div class="card empty">Could not load dashboard: ${esc(d.error)}</div>`;return;}
  const data=d.data||{};
  const counts=data.counts_by_status||{};
  const kpis=`<div class="kpi-grid">${kpi('Open',counts.open||0,'defects currently open',counts.open?'red':'')}${kpi('Investigating',counts.investigating||0,'under investigation',counts.investigating?'amber':'')}${kpi('Resolved',counts.resolved||0,'closed with a fix',counts.resolved?'green':'')}${kpi('Deferred',counts.deferred||0,'parked for later')}</div>`;
  const perApp=(data.per_application||[]).map(a=>`<tr><td>${esc(a.application_key||a.application||'—')}</td><td class="num">${esc(a.open||0)}</td><td class="num">${esc(a.resolved||0)}</td><td class="num">${esc(a.total||0)}</td></tr>`).join('');
  const perAppCard=perApp?`<div class="card" style="margin-top:16px"><div class="card-head"><h2>By application</h2></div><div class="table-wrap"><table><thead><tr><th>Application</th><th class="num">Open</th><th class="num">Resolved</th><th class="num">Total</th></tr></thead><tbody>${perApp}</tbody></table></div></div>`:'';
  el('content').innerHTML=head+kpis+perAppCard;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function readReportForm(){
  const f=state.reportForm;if(!el('repTitle'))return;
  f.title=el('repTitle').value;f.status=el('repStatus').value;
  if(el('repApp'))f.appScope=el('repApp').value;
  if(el('repEnv'))f.envId=el('repEnv').value;
  const rs=document.querySelector('input[name="repRunSel"]:checked');if(rs)f.runSel=rs.value;
  if(el('repFrom'))f.from=el('repFrom').value;
  if(el('repTo'))f.to=el('repTo').value;
  f.details=el('repDetails').checked;f.evidence=el('repEvidence').checked;
  readScopeForm('rep',f);
}
function reportBody(format){
  const f=state.reportForm;
  let scope={kind:'all'};
  if(f.kind==='suite')scope={kind:'suite',suite_id:f.suiteId};
  else if(f.kind!=='all'){
    const cs=scopeCases(f);
    const label=f.kind==='case'?'test case “'+(cs[0]?cs[0].name:'')+'”':f.kind==='types'?'test types '+f.types.map(typeTitle).join(', ')+' ('+plural(cs.length,'case')+')':plural(cs.length,'selected test case');
    scope={kind:'cases',case_ids:cs.map(c=>c.id),label};
  }
  // Across every application the case lists of this one do not apply: the report covers everything.
  const allApps=f.appScope==='all';
  if(allApps)scope={kind:'all'};
  return {application_id:allApps?'all':state.application.id,environment_id:allApps?null:(f.envId||null),scope,run_selection:f.runSel,
    from:f.runSel==='date_range'&&f.from?new Date(f.from+'T00:00:00').toISOString():null,
    to:f.runSel==='date_range'&&f.to?new Date(f.to+'T23:59:59').toISOString():null,
    status:f.status,include_case_details:f.details,include_evidence:f.evidence,title:f.title.trim(),format};
}
function reportReady(){
  readReportForm();
  formError('repError','');
  if(!state.application)return formError('repError','No application loaded.');
  if(state.reportForm.appScope!=='all'&&!scopeCases(state.reportForm).length)return formError('repError','This selection has no test cases — choose something to report on.');
  return true;
}
async function previewReport(){
  if(!reportReady())return;
  state.report={data:null,loading:true,error:null,busy:''};renderCurrentView();
  try{state.report={data:(await postJson('/api/v1/reports',reportBody('json'))).data,loading:false,error:null,busy:''};}
  catch(e){state.report={data:null,loading:false,error:e.message,busy:''};}
  if(state.view==='reports')renderCurrentView();
}
async function downloadReport(format){
  if(!reportReady())return;
  state.report.busy=format;renderCurrentView();
  try{
    const res=await fetch('/api/v1/reports',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(reportBody(format))});
    if(!res.ok){const b=await res.json().catch(()=>({}));throw new Error(b.error||('HTTP '+res.status));}
    const blob=await res.blob();
    const m=/filename="([^"]+)"/.exec(res.headers.get('content-disposition')||'');
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=m?m[1]:'report.'+format;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
    toast('Report downloaded: '+a.download);
  }catch(e){toast('Report failed: '+e.message);}
  state.report.busy='';
  if(state.view==='reports')renderCurrentView();
}
function reportPreviewHtml(){
  const r=state.report;
  if(r.loading)return '<div class="kpi-grid">'+'<div class="skel" style="height:84px"></div>'.repeat(5)+'</div><div class="skel" style="height:220px"></div>';
  if(r.error)return `<div class="card empty">Could not build the report: ${esc(r.error)}</div>`;
  if(!r.data)return '<div class="card empty">Choose what the report should cover, then Preview — or download it straight away as PDF or CSV.</div>';
  const m=r.data.meta,d=r.data.dashboard,cases=r.data.cases,multi=!!m.all_applications;
  const shown=cases.slice(0,200);
  // A case of another application cannot be opened from here (the console is showing one application at a time).
  const nameCell=c=>multi&&c.application_key!==state.appKey?esc(c.name):`<button class="case-name" data-case="${esc(c.id)}">${esc(c.name)}</button>`;
  const rows=shown.map((c,i)=>{const last=c.runs[0];return `<tr><td class="num">${i+1}</td>${multi?`<td class="muted small">${esc(c.application_name)}</td>`:''}<td>${nameCell(c)}<div class="key small">${esc(c.key)}</div></td><td>${esc(c.test_type)}</td><td>${esc(c.execution_method||'—')}</td><td class="num">${c.runs.length}</td><td>${last?`<a href="#/run/${esc(last.execution_id)}" title="Open this run: steps, actual results and evidence">${badge(last.status)}</a>`:badge(null)}</td><td class="muted small">${last?esc(last.environment_name||'—'):'—'}</td><td class="muted small">${last?esc(when(last.finished_at)):'—'}</td></tr>`;}).join('');
  const seg=(v,c)=>v?`<span class="seg ${c}" style="flex-grow:${v}"></span>`:'';
  const bd=(title,list)=>`<div class="card"><div class="card-head"><h2>${esc(title)}</h2><span class="muted small">${plural(list.length,'group')}</span></div><div class="table-wrap"><table><thead><tr><th>${esc(title.replace(/^By /,'').replace(/^./,x=>x.toUpperCase()))}</th><th class="num">Runs</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Pass rate</th><th style="width:30%">Result mix</th></tr></thead><tbody>${list.slice(0,15).map(g=>`<tr><td>${esc(g.name)}</td><td class="num">${g.runs}</td><td class="num">${g.passed}</td><td class="num">${g.failed}</td><td class="num">${g.pass_rate==null?'—':g.pass_rate+'%'}</td><td><span class="meter" style="margin-top:6px">${seg(g.passed,'pass')}${seg(g.failed,'fail')}${seg(g.other,'other')}</span></td></tr>`).join('')}${list.length>15?`<tr><td colspan="6" class="muted small">…and ${list.length-15} more in the download</td></tr>`:''}</tbody></table></div></div>`;
  const breakdowns=d.runs?((multi||(d.by_application||[]).length>1?bd('By application',d.by_application):'')+bd('By environment',d.by_environment||[])+((d.by_type||[]).length>1?bd('By test type',d.by_type):'')):'';
  // Every run the report draws on, each opening the run view (steps, actual results, evidence).
  const runMap=new Map();
  for(const c of cases)for(const x of (c.runs||[])){
    if(!x.execution_id)continue;
    const g=runMap.get(x.execution_id)||{id:x.execution_id,name:x.execution_name,key:x.execution_key,env:x.environment_name,passed:0,failed:0,other:0,evidence:0,finished:0};
    if(x.status==='passed')g.passed++;else if(FAILED.has(String(x.status)))g.failed++;else g.other++;
    g.evidence+=Array.isArray(x.evidence)?x.evidence.length:0;g.finished=Math.max(g.finished,ms(x.finished_at));
    runMap.set(x.execution_id,g);
  }
  const runList=[...runMap.values()].sort((a,b)=>b.finished-a.finished);
  const runsCard=runList.length?`<div class="card"><div class="card-head"><h2>Runs in this report</h2><span class="muted small">${plural(runList.length,'run')} · open one for its steps, expected and actual results, and evidence</span></div><div class="table-wrap"><table><thead><tr><th>Run</th><th>Environment</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Other</th>${m.filters.include_evidence?'<th class="num">Evidence</th>':''}<th>Finished</th></tr></thead><tbody>${runList.slice(0,100).map(g=>`<tr><td><a href="#/run/${esc(g.id)}">${esc(g.name||g.key)}</a><div class="key small">${esc(g.key||'')}</div></td><td class="muted small">${esc(g.env||'—')}</td><td class="num">${g.passed}</td><td class="num">${g.failed}</td><td class="num">${g.other}</td>${m.filters.include_evidence?`<td class="num">${g.evidence}</td>`:''}<td class="muted small">${g.finished?esc(when(g.finished)):'—'}</td></tr>`).join('')}${runList.length>100?`<tr><td colspan="7" class="muted small">…and ${runList.length-100} more in the download</td></tr>`:''}</tbody></table></div></div>`:'';
  return `<div class="group-head"><h2>${esc(m.title)}</h2><span class="muted small">${esc(m.ref)} · generated ${esc(when(m.generated_at))}</span></div>
    <div class="kpi-grid">${kpi('Test cases',d.cases,`${d.cases_with_runs} with runs · ${d.cases_never_run} never run`)}${kpi('Runs',d.runs,m.filters.run_selection==='last_run'?'latest per case':'in range')}${kpi('Passed',d.passed,'',d.passed?'green':'')}${kpi('Failed',d.failed,d.other?d.other+' other':'',d.failed?'red':'')}${kpi('Pass rate',d.pass_rate==null?'—':d.pass_rate+'%','of passed + failed')}${kpi('Evidence',d.evidence_items,m.filters.include_evidence?'items in report':'not included')}</div>
    <div class="card report-scope"><div class="hp-body"><b>This report covers</b><ul>${m.filters_lines.map(l=>`<li>${esc(l)}</li>`).join('')}</ul></div></div>
    ${runsCard}
    ${breakdowns}
    <div class="card"><div class="card-head"><h2>Test cases in this report</h2><span class="muted small">${shown.length<cases.length?`first ${shown.length} of ${cases.length} shown — the download has all of them`:plural(cases.length,'case')}</span></div><div class="table-wrap"><table><thead><tr><th>#</th>${multi?'<th>Application</th>':''}<th>Test case</th><th>Type</th><th>Method</th><th class="num">Runs</th><th>Latest result</th><th>Environment</th><th>Finished</th></tr></thead><tbody>${rows||`<tr><td colspan="${multi?9:8}" class="empty">Nothing matches these filters.</td></tr>`}</tbody></table></div></div>`;
}
function renderReportsView(){
  el('viewTitle').textContent='Reports';
  if(!state.loaded){el('content').innerHTML=skeletonHtml();return;}
  const f=state.reportForm,busy=state.report.busy;
  const appName=(state.application&&state.application.name)||state.appKey||'';
  const range=f.runSel==='date_range'?`<div style="margin-top:8px"><input type="date" id="repFrom" value="${esc(f.from)}" aria-label="From date"> <span class="muted small">to</span> <input type="date" id="repTo" value="${esc(f.to)}" aria-label="To date"> <span class="muted small">leave empty for no limit</span></div>`:'';
  const allApps=f.appScope==='all';
  const envRow=allApps
    ?'<div class="form-row"><span class="form-label">Environment</span><div class="muted" style="padding-top:6px">All environments of every application</div></div>'
    :`<div class="form-row"><span class="form-label">Environment</span><div><select id="repEnv"><option value="">All environments</option>${state.environments.map(e=>`<option value="${esc(e.id)}"${e.id===f.envId?' selected':''}>${esc(e.name||e.key)}</option>`).join('')}</select></div></div>`;
  const scopeRow=allApps
    ?'<div class="form-row"><span class="form-label">Test cases</span><div class="muted" style="padding-top:6px">Every test case of every application. To pick types, a suite or one case, choose a single application.</div></div>'
    :scopePickerHtml('rep',f);
  el('content').innerHTML=`<div class="card" data-form="rep"><div class="card-head"><h2>Build a report</h2><span class="muted small">${allApps?plural(state.applications.length,'application'):plural(scopeCases(f).length,'test case')+' in this selection'}</span></div>
    <div class="form-row"><span class="form-label">Title</span><input type="text" id="repTitle" value="${esc(f.title)}" placeholder="${esc(allApps?'All applications':appName)} — Test Report" style="width:min(520px,100%)"></div>
    <div class="form-row"><span class="form-label">Application</span><div><select id="repApp"><option value="current"${allApps?'':' selected'}>${esc(appName)}</option><option value="all"${allApps?' selected':''}>All applications</option></select> <span class="muted small">— for a different single application, switch the App selector at the top</span></div></div>
    ${envRow}
    ${scopeRow}
    <div class="form-row"><span class="form-label">Runs</span><div><div class="radio-row"><label class="type-check"><input type="radio" name="repRunSel" value="last_run"${f.runSel==='last_run'?' checked':''}> Latest run of each test case</label><label class="type-check"><input type="radio" name="repRunSel" value="date_range"${f.runSel==='date_range'?' checked':''}> All runs, optionally between dates</label></div>${range}</div></div>
    <div class="form-row"><span class="form-label">Result</span><div><select id="repStatus"><option value="all"${f.status==='all'?' selected':''}>Passed and failed</option><option value="passed"${f.status==='passed'?' selected':''}>Passed only</option><option value="failed"${f.status==='failed'?' selected':''}>Failed only</option></select></div></div>
    <div class="form-row"><span class="form-label">Include</span><div class="radio-row"><label class="type-check"><input type="checkbox" id="repDetails"${f.details?' checked':''}> Test case details (description, steps, expected results)</label><label class="type-check"><input type="checkbox" id="repEvidence"${f.evidence?' checked':''}> Evidence (screenshots are embedded in the PDF only)</label></div></div>
    <div class="form-row"><span></span><div><button class="btn primary" data-action="report-preview"${busy?' disabled':''}>Preview</button> <button class="btn" data-action="report-download" data-format="pdf"${busy?' disabled':''}>${busy==='pdf'?'Preparing PDF…':'Download PDF'}</button> <button class="btn" data-action="report-download" data-format="csv"${busy?' disabled':''}>${busy==='csv'?'Preparing CSV…':'Download CSV'}</button><div id="repError" class="field-error" hidden></div></div></div>
  </div>${reportPreviewHtml()}`;
}
function renderCurrentView(){
  state.tiles=new Map();state.charts=new Map();state.panels=new Set();state.section=null;
  state.live=liveCaseState();
  syncEnvAndVersionChips();
  const v=state.view;
  if(v==='home')renderHomeView();
  else if(v==='workers')renderWorkersView();
  else if(v==='history'||v==='runs-running'||v==='runs-all')renderHistory();
  else if(v==='run')renderRun();
  else if(v==='builds')renderBuilds();
  else if(v==='case')renderCaseView();
  else if(v==='method')renderMethodView(state.methodName);
  else if(v==='tag')renderTagView(state.tagName);
  else if(v==='config-retention'||v==='config-timeouts'||v==='config-per-type-retention'||v==='config-circuit-breaker'||v==='config-auto-fix'||v==='config-insights'||v==='config-remote-triggers')renderConfigView();
  else if(v==='config-apps')renderConfigAppsView();
  else if(v==='config-envs')renderConfigEnvsView();
  else if(v==='config-infra')renderInfraView();
  else if(v==='catalog-coverage')renderCoverageView();
  else if(v==='test-cases'||v==='test-case-form'||v==='test-suites'||v==='test-suite-form')TB.render(v);   // testbench.js
  else if(v==='schedules')renderSchedulesView();
  else if(v==='create-run')renderCreateRunView();
  else if(v==='fixes')renderFixesView();
  else if(v==='defect-log')renderDefectLogView();
  else if(v==='defect-dashboard')renderDefectDashboardView();
  else if(v==='reports')renderReportsView();
  else if(v==='insights'){if(typeof renderInsightsView==='function')renderInsightsView();else{el('content').innerHTML=skeletonHtml();loadInsightsBundle();}}
  else if(v==='dashboard'){if(typeof renderDashboardView==='function')renderDashboardView();else{el('content').innerHTML=skeletonHtml();loadDashboardBundle();}}

  else if(v==='type')renderTypeView(state.typeId);
  else if(v==='baseline')renderTypeView('selenium-baseline');
  else if(v==='record-new')renderRecordNewView();
  else if(v==='sit'||v==='sit-all')renderSitView(state.sitGroupId);
  else renderOverview();
  drawCharts();
  for(const key of state.panels){const h=state.history.get(key);if(!h||(h.stale&&!h.loading))loadHistory(state.tiles.get(key));}
}
function renderWorkerPill(){const live=state.workers.filter(workerFresh).length;el('workerPill').textContent='workers '+live+' live / '+state.workers.length;el('workerPill').title='Heartbeat within the last '+(WORKER_FRESH_MS/1000)+'s / registered';el('workerPill').className=live?'pill ok':'pill';el('livePill').innerHTML=`<span class="pulse${activeRuns().some(e=>!isStalled(e))?'':' idle'}"></span>updated <span data-ago="${esc(state.lastPoll)}">${ago(state.lastPoll)}</span>`;}
function renderBanner(){
  if(state.loaded&&totalCases()===0)return banner('No test cases in DB. Enable AUTO_SEED / IMPORT_SIT and redeploy.');
  if(state.liveLoaded&&!state.workers.some(workerFresh))return banner('No live worker (no heartbeat in the last 90s) — queued runs will wait until one connects.');
  const dl=state.deployLoop;
  // Hide the stale deploy-loop banner once something new is in flight: a fresh
  // deploy or run has taken over the screen's attention, and leaving the old
  // retry/parked notice on top only confuses the operator about what state the
  // environment is in right now. The server keeps the loop record; we just
  // stop surfacing it until it is relevant again.
  const hasActive=state.deploy&&(state.deploy.status==='queued'||state.deploy.status==='deploying')
    || (state.cycleRun&&state.cycleRun.status==='running')
    || activeRuns().length>0;
  // The parked state is also dismissible: the operator reads the message once
  // and silences it on this browser. A new deploy or a fresh retry reopens
  // the banner (new loop id / report key).
  const dismissKey=dl&&(dl.report_key||dl.id||dl.environment_key);
  if(dl&&!hasActive&&!isLoopDismissed(dismissKey)){
    const envName=dl.environment_name||dl.environment_key;
    if(dl.parked){
      const err=dl.last_error?' Last error: '+String(dl.last_error).slice(0,180):'';
      return banner('Deploy to '+envName+' failed '+dl.retry_count+' times (cap '+dl.retry_cap+'). The loop is paused for offline investigation. Open '+dl.report_key+' for the full timeline.'+err,{dismissKey});
    }
    const left=dl.attempts_remaining;const n=dl.retry_count;
    return banner('Deploy to '+envName+' is failing: '+n+' failed attempt'+(n===1?'':'s')+' handed to the implementation manager (report '+dl.report_key+'). '+left+' retry'+(left===1?'':'ies')+' left before the loop is parked.',{dismissKey});
  }
  banner(null);
}
const DISMISSED_LOOP_KEY='te.loopDismissed';
function isLoopDismissed(id){
  if(!id)return false;
  try{const raw=localStorage.getItem(DISMISSED_LOOP_KEY);const set=new Set(raw?JSON.parse(raw):[]);return set.has(id);}catch{return false;}
}
function dismissLoop(id){
  if(!id)return;
  try{const raw=localStorage.getItem(DISMISSED_LOOP_KEY);const set=new Set(raw?JSON.parse(raw):[]);set.add(id);const arr=[...set].slice(-50);localStorage.setItem(DISMISSED_LOOP_KEY,JSON.stringify(arr));}catch{}
}
// Terminal cycle banners (completed / failed / cancelled) stick around on the
// server as the "last cycle" for a long time. Dismissed ones live in
// localStorage so a reload keeps them hidden; a new cycle re-opens the lane
// (different id) and the banner comes back for it.
const DISMISSED_CYCLE_KEY='te.cycleDismissed';
function isCycleDismissed(id){
  if(!id)return false;
  try{const raw=localStorage.getItem(DISMISSED_CYCLE_KEY);const set=new Set(raw?JSON.parse(raw):[]);return set.has(id);}catch{return false;}
}
function dismissCycle(id){
  if(!id)return;
  try{const raw=localStorage.getItem(DISMISSED_CYCLE_KEY);const set=new Set(raw?JSON.parse(raw):[]);set.add(id);const arr=[...set].slice(-50);localStorage.setItem(DISMISSED_CYCLE_KEY,JSON.stringify(arr));}catch{}
}
// Cycle run status: a big progress tile while something is in flight (so the
// operator sees the preparation / iteration phase, elapsed time, and a progress
// bar at a glance), and a compact strip once it has reached a terminal state.
function cycleRunHtml(){
  const c=state.cycleRun;if(!c)return'';
  // Terminal + dismissed → render nothing. The dismiss is per-cycle-id so a
  // new cycle starts a fresh banner even if the previous one was dismissed.
  if(c.status!=='running'&&isCycleDismissed(c.id))return'';
  const total=c.iterations_total,done=c.iterations_done;
  const envLabel=c.environment_name||c.environment_key||envName();
  const elapsed=c.started_at?dur(serverNow()-ms(c.started_at)):'';
  if(c.status==='running'){
    const i=Math.min(total,done+1);
    const prep=c.preparation_phase;
    const phaseLabel=prep==='tearing_down'?'Preparation 1/2 · tearing the stack down'
      :prep==='pruning'?'Preparation 2/2 · pruning Docker (stopped containers, dangling images, build cache)'
      :prep==='ready'?'Preparation complete — queuing iteration 1'
      :`Iteration ${i} of ${total} in flight · ${done} completed`;
    // Rough progress model: preparation is the first ~20% of iteration 0, the
    // rest is distributed evenly across iterations. Enough to tell at a glance
    // whether the cycle is just starting or near the end.
    const perIter=100/Math.max(1,total);
    const prepPct=prep==='tearing_down'?6:prep==='pruning'?14:prep==='ready'?18:0;
    const basePct=prep?prepPct:Math.round(done*perIter);
    const pct=Math.max(1,Math.min(99,basePct));
    const cleanTag=c.clean_start?' <span class="chip">Clean cycle</span>':'';
    const facts=`<div class="pbar-facts">
      <span><span class="muted small">Phase</span><b>${esc(phaseLabel)}</b></span>
      <span><span class="muted small">Iteration</span><b>${done} of ${total} done</b></span>
      ${elapsed?`<span><span class="muted small">Elapsed</span><b data-elapsed="${esc(c.started_at)}">${esc(elapsed)}</b></span>`:''}
    </div>`;
    const bar=`<div class="progress-seg big"><span class="pass" style="flex-grow:${pct}"></span><span class="rest running" style="flex-grow:${100-pct}"></span></div>`;
    return `<div class="pbar-wrap"><div class="pbar-detail pbar-detail-big pbar-detail-warn">
      <div class="pbar-detail-head"><b>Cycle ${esc(c.key)}</b> on ${esc(envLabel)}${cleanTag}</div>
      ${facts}${bar}
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-action="cancel-cycle" data-id="${esc(c.id)}">⏹ Cancel cycle</button></div>
    </div></div>`;
  }
  const dismiss=`<button class="btn" data-action="dismiss-cycle" data-id="${esc(c.id)}" title="Hide this message. A new cycle brings its own banner." style="margin-left:10px;padding:2px 10px;font-size:12px;line-height:1.2">×</button>`;
  if(c.status==='completed')return `<div class="banner" style="margin:0 0 12px;background:var(--green-soft);border-color:var(--green);color:var(--green);display:flex;align-items:center;justify-content:space-between;gap:10px"><span>Cycle ${esc(c.key)} completed: ${total} iteration${total===1?'':'s'} finished on ${esc(envLabel)}${elapsed?` in ${esc(elapsed)}`:''}.</span>${dismiss}</div>`;
  if(c.status==='failed'){const err=c.last_error?' — '+esc(String(c.last_error).slice(0,180)):'';
    return `<div class="banner" style="margin:0 0 12px;background:var(--red-soft);border-color:var(--red);color:var(--red);display:flex;align-items:center;justify-content:space-between;gap:10px"><span>Cycle ${esc(c.key)} failed at iteration ${done+1} of ${total}${err}</span>${dismiss}</div>`;}
  if(c.status==='cancelled')return `<div class="banner" style="margin:0 0 12px;background:var(--panel,#1b1e24);border-color:var(--border,#30363d);color:var(--muted,#9aa0a6);display:flex;align-items:center;justify-content:space-between;gap:10px"><span>Cycle ${esc(c.key)} cancelled after ${done} of ${total} iterations.</span>${dismiss}</div>`;
  return '';
}
function renderEnvSelect(){
  if(!state.envId||!state.environments.some(e=>e.id===state.envId)){
    // The list is already scoped to the application. Default to the most
    // stable target it has: staging is a pinned build, the local stacks are
    // rebuilt from a working tree.
    const prefer=['staging','pre_prod','uat','sit','qa','docker','localhost'];
    const hit=prefer.map(t=>state.environments.find(e=>e.env_type===t)).find(Boolean);
    state.envId=(hit&&hit.id)||(state.environments[0]&&state.environments[0].id)||null;
  }
  el('envSelect').innerHTML=state.environments.map(e=>'<option value="'+esc(e.id)+'"'+(e.id===state.envId?' selected':'')+'>'+esc(e.name||e.key)+'</option>').join('')||'<option value="">None</option>';
  const env=currentEnv(),dep=env&&env.deployment;
  el('envSelect').title=env?[env.base_url,dep&&dep.commit?'deployed '+String(dep.commit).slice(0,12)+(dep.ref?' ('+dep.ref+')':''):''].filter(Boolean).join(' · '):'';
}
async function switchEnvironment(id){
  if(id===state.envId)return;
  state.envId=id||null;
  try{localStorage.setItem(envStoreKey(),state.envId||'');}catch{}
  // Every status on screen belongs to the previous environment — including the
  // Test Runs page's own filter, which otherwise silently keeps showing the old
  // environment (or "all") while every other view has already moved on.
  Object.assign(state,{since:null,selected:new Set(),runsFilter:{environment_id:state.envId||'',status:'',trigger_source:'',application_version:'',from:'',to:''},runsList:{rows:[],total:0,offset:0,loading:false,loaded:false},runsSel:new Set()});
  state.history.clear();
  state.deploy=null;state.deployStage=null;state.deployRun=null;state.deployLoop=null;state.cycleRun=null;
  await refreshAll();
  loadActiveDeployment();
}
function renderAppSelect(){
  // The <select> is kept hidden for existing scripts that read its value, but
  // the user-facing control is a static label plus a "↻ Home" link. The only
  // way to change application is to go back to Home.
  const sel=el('appSelect');if(sel)sel.innerHTML=state.applications.map(a=>'<option value="'+esc(a.key)+'"'+(a.key===state.appKey?' selected':'')+'>'+esc(a.name||a.key)+'</option>').join('')||'<option value="sand-bench">Sand Bench</option>';
  const lab=el('appLabel');if(lab){
    const app=state.applications.find(a=>a.key===state.appKey);
    lab.textContent=app?(app.name||app.key):(state.appKey||'—');
  }
}
// Views whose data only makes sense against a chosen environment. Everything
// else (test cases, suites, config, reports, insights, catalog coverage) is
// environment-free. The env + version pickers now live inside the Overview
// actions bar, so there is nothing to toggle in the top chrome any more —
// this hook stays for the hidden fallbacks the function used to drive.
const ENV_SCOPED_VIEWS=new Set(['home','overview','history','run','schedules','builds','config-infra']);
function syncEnvAndVersionChips(){
  // The hidden <select id="envSelect"> and <input id="appVersionInput"> stay
  // hidden; they only exist as state carriers for legacy readers.
}
async function switchApplication(key){
  if(!key||key===state.appKey)return;
  state.appKey=key;
  try{localStorage.setItem('te.app',key);}catch{}
  // Full reset of app-scoped view state, including the environment: each application has its own targets.
  Object.assign(state,{loaded:false,cases:[],suites:[],environments:[],envId:null,build:null,stats:{},idx:null,catalogCounts:null,tile:null,suiteId:null,selected:new Set(),selectedTypes:new Set(),rowLimit:ROWS,buildRows:null,since:null,catalogSig:null,runsFilter:{environment_id:'',status:'',trigger_source:'',application_version:'',from:'',to:''},runsList:{rows:[],total:0,offset:0,loading:false,loaded:false},runsSel:new Set(),
    schedFormOpen:false,report:{data:null,loading:false,error:null,busy:''},
    reportForm:{title:'',appScope:'current',envId:'',kind:'all',types:[],suiteId:'',caseText:'',caseKeys:[],runSel:'last_run',from:'',to:'',status:'all',details:true,evidence:false},
    cycleRun:null,deployLoop:null});
  state.history.clear();
  location.hash='#/overview';
  renderAppSelect();renderSideNav();renderCurrentView();
  try{await loadCatalogCounts();renderSideNav();renderCurrentView();await loadSummary();}catch(e){banner('Failed to load '+key+': '+e.message);}
  renderAppSelect();renderSideNav();renderCurrentView();pollLive();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
async function queueExecution(body,label){
  const environmentId=body.environment_id||state.envId;
  if(!environmentId){toast('No environment available.');return;}
  // A new run supersedes the previous error state. Clear the retry/parked
  // banner and any terminal cycle banner so the operator doesn't see stale
  // red/amber chrome on top of a run they just started. The live poll will
  // restore anything that is still live server-side.
  let changed=false;
  if(state.deployLoop){state.deployLoop=null;changed=true;}
  if(state.cycleRun&&state.cycleRun.status!=='running'){state.cycleRun=null;changed=true;}
  if(changed){renderBanner();renderCurrentView();}
  // Stamp the version/branch picked in the top bar into the run's metadata.
  // The App-version column on Test runs reads this; the facets dropdown
  // auto-fills with any value that has been used before.
  const version=currentAppVersion();
  const af=autoFixPayload();
  const meta={...(state.headed?{headless:false}:{}),...(version?{application_version:version}:{}),...(af?{auto_fix:af}:{})};
  const payload={...body,environment_id:environmentId,trigger_source:'manual'};
  if(Object.keys(meta).length)payload.metadata=meta;
  if(version)payload.application_version=version;
  try{
    const res=await postJson('/api/v1/executions',payload);
    toast('Queued '+label+' — '+(res.data.name||res.data.key),'#/run/'+res.data.id);
    pollLive();
  }catch(e){toast('Run failed: '+e.message);}
}
function currentAppVersion(){
  const el=document.getElementById('appVersionInput');
  const v=(el?el.value:state.appVersion||'').trim();
  return v||null;
}
function runCases(ids,label,environmentId){if(ids.length&&!stackDownGuard(environmentId))queueExecution({test_case_ids:ids,...(environmentId?{environment_id:environmentId}:{})},label);}
function runSuite(suiteId,ids,label){if(!stackDownGuard())queueExecution({test_suite_id:suiteId,test_case_ids:ids},label||'suite');}
async function cancelRun(id){
  try{await api('/api/v1/executions/'+encodeURIComponent(id)+'/cancel',{method:'POST'});toast('Cancelled run');}
  catch(e){toast('Cancel failed: '+e.message);}
  if(state.view==='run')await loadRun(state.runId);
  pollLive();
}
async function cancelAllRuns(btn){
  const n=activeRuns().length;
  if(!n)return;
  if(!confirm('Cancel all '+plural(n,'run')+' in progress for '+(state.appKey||'this application')+' on '+envName()+'?'))return;
  if(btn)btn.disabled=true;
  try{
    const res=await postJson('/api/v1/executions/cancel-all',{application_key:state.appKey,environment_id:state.envId});
    toast('Cancelled '+plural(res.data.cancelled,'run'));
    pollLive();
  }catch(e){toast('Cancel all failed: '+e.message);}
  finally{if(btn)btn.disabled=false;}
}
async function copyText(text){
  try{await navigator.clipboard.writeText(text);return true;}
  catch{
    try{
      const ta=document.createElement('textarea');
      ta.value=text;ta.style.position='fixed';ta.style.opacity='0';
      document.body.appendChild(ta);ta.select();
      document.execCommand('copy');ta.remove();
      return true;
    }catch{return false;}
  }
}
async function copyEvidence(url,btn){
  if(!url)return;
  const ok=await copyText(url);
  toast(ok?'Evidence link copied':'Copy failed — select and copy manually');
  if(ok&&btn){const prev=btn.textContent;btn.textContent='Copied';btn.disabled=true;setTimeout(()=>{btn.textContent=prev;btn.disabled=false;},1500);}
}
function toggleTile(key){
  const tile=state.tiles.get(key);
  const opening=state.tile!==key;
  state.tile=opening?key:null;
  if(tile&&tile.suiteId){state.suiteId=opening?tile.suiteId:null;state.selected=new Set();state.rowLimit=ROWS;}
  renderCurrentView();
  if(opening){const p=el('hp');if(p)p.scrollIntoView({behavior:'smooth',block:'nearest'});}
}
function handleAction(action,node){
  const key=node.dataset.key;
  if(action==='overview-refresh'){loadOverviewStats(true);}
  else if(['gpw-review','gpw-propose','gpw-publish','gpw-diagnose'].includes(action))requestGpw(node,action.slice(4));
  else if(action==='workers-view-mode'){state.workersViewMode=node.dataset.mode==='cards'?'cards':'list';renderCurrentView();}
  else if(action==='overview-running-mode'){state.overviewRunningMode=node.dataset.mode==='cards'?'cards':'list';renderCurrentView();}
  else if(action==='switch-env'){if(node.dataset.env)switchEnvironment(node.dataset.env);}
  else if(action==='close-tile'){const t=state.tiles.get(state.tile);if(t&&t.suiteId)state.suiteId=null;state.tile=null;renderCurrentView();}
  else if(action==='scroll-details'){const d=el('details');if(d)d.scrollIntoView({behavior:'smooth',block:'start'});}
  else if(action==='run-last'){runByLastResult(node.dataset.last,node);}
  else if(action==='run-tile'){const t=state.tiles.get(key);if(!t)return;const ids=(t.cases||[]).map(c=>c.id);if(t.suiteId)runSuite(t.suiteId,ids,t.title);else runCases(ids,t.title);}
  else if(action==='retry-history'){state.history.delete(key);renderCurrentView();}
  else if(action==='retry-insights'){_bundles.delete('/catalog/insights.js');el('content').innerHTML=skeletonHtml();loadInsightsBundle();}
  else if(action==='more'){state.rowLimit+=ROWS;renderCurrentView();}
  else if(action==='clear-suite'){state.suiteId=null;state.tile=null;renderCurrentView();}
  else if(action==='run-selected')runCases([...state.selected],plural(state.selected.size,'case'));
  else if(action==='run-section'&&state.section){const s=state.section;if(s.suiteId)runSuite(s.suiteId,s.ids,s.label);else runCases(s.ids,s.label);}
  else if(action==='cancel-run')cancelRun(node.dataset.id);
  else if(action==='rerun'&&state.run)runCases(state.run.test_case_ids||[],state.run.key);
  else if(action==='copy-evidence')copyEvidence(node.dataset.url,node);
  else if(action==='run-all')runEverything(node);
  else if(action==='nav-back')history.back();
  else if(action==='run-case'){const envSel=el('runCaseEnv');runCases([node.dataset.id],node.dataset.label,envSel&&envSel.value||null);}
  else if(action==='save-retention')saveRetention(node);
  else if(action==='save-timeouts')saveTimeouts(node);
  else if(action==='save-fixer')saveFixerSettings(node);
  else if(action==='save-circuit-breaker')saveCircuitBreaker(node);
  else if(action==='timeouts-bulk-set')timeoutsBulkSet();
  else if(action==='timeouts-bulk-delta')timeoutsBulkDelta();
  else if(action==='timeouts-reset-defaults')timeoutsResetDefaults();
  else if(action==='retention-bulk-set')retentionBulkSet();
  else if(action==='retention-bulk-delta')retentionBulkDelta();
  else if(action==='retention-reset-defaults')retentionResetDefaults();
  else if(action==='save-retention-per-type')savePerTypeRetention(node);
  else if(action==='save-suite')saveAsSuite();
  else if(action==='apply-run-filters')applyRunFilters();
  else if(action==='clear-run-filters'){state.runsFilter={environment_id:'',status:'',trigger_source:'',application_version:'',from:'',to:''};loadRunsList(true);}
  else if(action==='runs-more')loadRunsList(false);
  else if(action==='runs-clear-sel'){state.runsSel=new Set();renderCurrentView();}
  else if(action==='runs-delete-selected')deleteSelectedRuns();
  else if(action==='runs-cancel-selected')cancelSelectedRuns();
  else if(action==='runs-tab'){state.runsTab=node.dataset.tab;renderCurrentView();}
  else if(action==='home-refresh'){state.appBoard=null;loadApplicationBoard();renderCurrentView();}
  else if(action==='home-pick'){const key=node.dataset.app;if(key)switchApplication(key);location.hash='#/overview';}
  else if(action==='run-types')runSelectedTypes();
  else if(action==='overview-tab'){state.overviewTab=node.dataset.tab;renderCurrentView();}
  else if(action==='summary-sub'){state.summarySub=node.dataset.sub;renderCurrentView();}
  else if(action==='type-more')loadTypeCasesPage(false);
  else if(action==='sched-new'){if(state.schedFormOpen){state.schedFormOpen=false;renderCurrentView();}else openScheduleForm();}
  else if(action==='sched-save')saveSchedule(node);
  else if(action==='create-run-save'){state.createRunResult=null;saveCreateRun(node);}
  else if(action==='fixes-reload')loadFixProposals();
  else if(action==='defect-log-reload')loadDefectLog();
  else if(action==='defect-dashboard-reload')loadDefectDashboard();
  else if(action==='defect-set-resolution')setDefectResolution(node);
  else if(action==='defect-bulk-fix-test')bulkDefectResolution('fix_test_case');
  else if(action==='defect-bulk-fix-app')bulkDefectResolution('fix_application');
  else if(action==='defect-bulk-other')bulkDefectResolution('other');
  else if(action==='insights-summary-reload')loadInsightsSummary();
  else if(action==='save-insights-settings')saveInsightsSettings(node);
  else if(action==='clear-anthropic-key'){try{localStorage.removeItem('te.anthropicKey');}catch{}toast('Anthropic key cleared from this browser');renderCurrentView();}
  else if(action==='apply-rec')applyRecommendation(node);
  else if(action==='dismiss-instructions'){const m=el('recInstructionsModal');if(m)m.remove();}
  else if(action==='fix-apply')fixAction('apply',node);
  else if(action==='fix-reject')fixAction('reject',node);
  else if(action==='sched-toggle')scheduleAction('toggle',node);
  else if(action==='sched-run')scheduleAction('run',node);
  else if(action==='sched-delete')scheduleAction('delete',node);
  else if(action==='schedule')scheduleFrom(node);
  else if(action==='report-preview')previewReport();
  else if(action==='report-download')downloadReport(node.dataset.format);
  else if(action==='report-case'){state.reportForm={...state.reportForm,title:'',appScope:'current',kind:'case',caseText:node.dataset.key,caseKeys:[],runSel:'date_range',from:'',to:'',status:'all',details:true,evidence:true};state.report={data:null,loading:false,error:null,busy:''};location.hash='#/reports';}
  else if(action==='cancel-all-runs')cancelAllRuns(node);
  else if(action==='cancel-cycle')cancelCycleRun(node.dataset.id,node);
  else if(action==='dismiss-cycle'){dismissCycle(node.dataset.id);state.cycleRun=null;renderCurrentView();}
  else if(action==='coverage-refresh'){state.coverage=null;loadCoverage();renderCurrentView();}
  else if(action==='deploy-main')deployMain(node);
  else if(action==='deploy-stage'){state.deployStage=state.deployStage===node.dataset.stage?null:node.dataset.stage;renderCurrentView();}
  else if(action==='app-new'){state.appFormOpen=!state.appFormOpen;if(state.appFormOpen)state.appForm={key:'',name:'',description:'',status:'active'};renderCurrentView();}
  else if(action==='app-save')saveApplication(node);
  else if(action==='env-new'){if(state.envFormOpen){state.envFormOpen=false;renderCurrentView();}else openEnvForm(null);}
  else if(action==='env-edit'){const e=state.environments.find(x=>x.id===node.dataset.id);if(e)openEnvForm(e);}
  else if(action==='env-save')saveEnvironment(node);
  else if(action==='env-check')checkEnvStatus(node);
  else if(action==='infra-refresh')loadInfra();
  else if(action==='infra-deploy')infraDeploy(node);
  else if(action==='infra-teardown')infraTeardown(node);
  else if(action==='infra-prune')infraPrune(false);
  else if(action==='infra-prune-preview')infraPrune(true);
  else if(action==='infra-cancel-job')infraCancelJob(node.dataset.id);
  else if(action==='infra-save-policy')saveInfraPolicy(node);
  else if(action==='infra-job-log'){state.infraOpenJob=state.infraOpenJob===node.dataset.id?null:node.dataset.id;renderCurrentView();}
  else if(action==='record-mode'){recordStateFromForm();state.record.mode=node.dataset.mode;state.record.error='';renderCurrentView();}
  else if(action==='record-pick-browser'){state.record.browser=node.value;renderCurrentView();}
  else if(action==='record-agent-start')recordAgentStart();
  else if(action==='record-start')recordStart();
  else if(action==='record-stop')recordStop();
  else if(action==='record-cancel')recordCancel();
  else if(action==='record-commit')recordCommit();
  else if(action==='record-delete-step'){recordStateFromForm();recordDeleteStep(Number(node.dataset.i));}
  else if(action==='record-undelete-step'){recordStateFromForm();recordUndeleteStep(Number(node.dataset.i));}
  else if(action==='record-import')recordImport();
  else if(action==='record-reset')recordReset();
}
// "Schedule" next to a Run button: same selection, run later instead of now.
function scheduleFrom(node){
  const what=node.dataset.what;
  if(what==='types')return openScheduleForm({kind:'types',types:[...state.selectedTypes]});
  if(what==='case')return openScheduleForm({kind:'case',caseText:node.dataset.key,envId:(el('runCaseEnv')&&el('runCaseEnv').value)||state.envId||''});
  if(what==='section'){
    const byId=state.idx.caseById,keysOf=ids=>ids.map(id=>byId.get(id)).filter(Boolean).map(c=>c.key);
    if(state.selected.size)return openScheduleForm({kind:'selected',caseKeys:keysOf([...state.selected])});
    const s=state.section;
    if(s&&s.suiteId)return openScheduleForm({kind:'suite',suiteId:s.suiteId});
    if(s)return openScheduleForm({kind:'selected',caseKeys:keysOf(s.ids)});
  }
  openScheduleForm();
}
function applyRunFilters(){
  state.runsFilter={
    environment_id:el('runsEnvFilter').value,
    status:el('runsStatusFilter').value,
    trigger_source:el('runsTriggerFilter')?el('runsTriggerFilter').value:'',
    application_version:el('runsVersionFilter')?el('runsVersionFilter').value:'',
    from:el('runsFromFilter').value,
    to:el('runsToFilter').value,
  };
  loadRunsList(true);
}
async function deleteSelectedRuns(){
  const ids=[...(state.runsSel||[])];
  if(!ids.length)return;
  const label=plural(ids.length,'run');
  if(!confirm(`Delete ${label}? This also deletes their per-case results and remarks. This cannot be undone.`))return;
  try{
    const res=await postJson('/api/v1/executions/delete-batch',{ids});
    const n=res&&res.data&&res.data.deleted!=null?res.data.deleted:ids.length;
    toast(`Deleted ${plural(n,'run')}`);
    state.runsSel=new Set();
    await loadRunsList(true);
  }catch(e){
    toast('Delete failed: '+e.message);
  }
}
async function cancelSelectedRuns(){
  const CANCELLABLE=new Set(['queued','preparing','running','claiming']);
  const sel=state.runsSel||new Set();
  const ids=(state.runsList.rows||[]).filter(r=>sel.has(r.id)&&CANCELLABLE.has(String(r.status||'').toLowerCase())).map(r=>r.id);
  if(!ids.length){toast('None of the selected runs are cancellable.');return;}
  if(!confirm(`Cancel ${plural(ids.length,'run')}? Each worker learns of the cancellation on its next heartbeat.`))return;
  try{
    const res=await postJson('/api/v1/executions/cancel-batch',{ids});
    const n=res&&res.data&&res.data.cancelled!=null?res.data.cancelled:ids.length;
    toast(`Cancelled ${plural(n,'run')}`);
    await loadRunsList(true);
    pollLive();
  }catch(e){
    toast('Cancel failed: '+e.message);
  }
}
async function runSelectedTypes(){
  const ids=[...new Set([...state.selectedTypes].flatMap(id=>casesForType(id).map(c=>c.id)))];
  if(!ids.length)return;
  const label=state.selectedTypes.size===1?typeTitle([...state.selectedTypes][0]):plural(state.selectedTypes.size,'test type');
  await queueExecution({test_case_ids:ids},label);
  state.selectedTypes=new Set();
  renderCurrentView();
}
async function saveAsSuite(){
  const ids=[...state.selected];
  if(!ids.length)return;
  const name=(prompt('Name for the new suite:')||'').trim();
  if(!name)return;
  const appId=state.application&&state.application.id;
  if(!appId){toast('No application loaded.');return;}
  const slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'suite';
  const key='sb-custom-'+slug+'-'+Date.now().toString(36);
  try{
    const suite=await postJson('/api/v1/suites',{key,name,application_id:appId});
    await postJson('/api/v1/suites/'+encodeURIComponent(suite.data.id)+'/cases',{test_case_ids:ids});
    toast('Saved suite “'+name+'” with '+plural(ids.length,'case'));
    state.selected=new Set();
    await loadSummary();
    renderSideNav();renderCurrentView();
  }catch(e){toast('Save suite failed: '+e.message);}
}
function showRetentionError(msg){
  const err=el('retentionError');
  if(!err)return;
  if(!msg){err.hidden=true;err.textContent='';return;}
  err.hidden=false;err.textContent=msg;
}
async function saveInsightsSettings(btn){
  const err=m=>formError('insightsSettingsError',m);err('');
  const hours=Number(el('setInsightsRefresh').value);
  if(!Number.isInteger(hours)||hours<1||hours>72)return err('Auto-refresh must be between 1 and 72 hours.');
  const key=el('setAnthropicKey').value.trim();
  btn.disabled=true;
  try{
    try{localStorage.setItem('te.insightsRefreshHours',String(hours));}catch{}
    if(key){try{localStorage.setItem('te.anthropicKey',key);}catch{}}
    toast('Insights settings saved'+(key?' · API key stored locally':''));
    scheduleInsightsAutoRefresh();
    renderCurrentView();
  }catch(e){err('Save failed: '+e.message);}
  finally{btn.disabled=false;}
}
async function saveFixerSettings(btn){
  const err=m=>formError('fixerError',m);err('');
  const max=Number(el('setAutoFixMax').value);
  const mode=el('setFixerMode').value;
  const cap=Number(el('setFixerDiffCap').value);
  if(!Number.isInteger(max)||max<1||max>20)return err('Max attempts must be a whole number between 1 and 20.');
  if(!['off','propose','auto'].includes(mode))return err('Pick a fixer mode.');
  if(!Number.isInteger(cap)||cap<10||cap>100000)return err('Diff cap must be a whole number between 10 and 100000 lines.');
  btn.disabled=true;
  try{
    state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({auto_fix_default_max_attempts:max,fixer_agent_mode:mode,fixer_agent_diff_cap_lines:cap})})).data;
    toast('Auto-fix settings saved');
    renderCurrentView();
  }catch(e){err('Save failed: '+e.message);btn.disabled=false;}
}
async function saveRetention(btn){
  showRetentionError(null);
  const raw=el('retentionDays').value;
  const days=Number(raw);
  if(raw===''||!Number.isInteger(days)||days<5||days>365){
    showRetentionError('Enter a whole number of days, minimum 5 (maximum 365).');
    return;
  }
  btn.disabled=true;
  try{
    state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({run_retention_days:days})})).data;
    toast('Retention updated to '+days+' days');
    renderCurrentView();
  }catch(e){showRetentionError('Save failed: '+e.message);btn.disabled=false;}
}
function showTimeoutsError(msg){
  const err=el('timeoutsError');
  if(!err)return;
  if(!msg){err.hidden=true;err.textContent='';return;}
  err.hidden=false;err.textContent=msg;
}
function renderPerTypeRetention(s){
  const map=s.test_type_retention||{};
  const types=Object.keys(map).sort();
  if(!types.length)return '';
  const rows=types.map(t=>{
    const n=Number(map[t])||2;
    const label=t.replace(/[-_]/g,' ').replace(/^./,c=>c.toUpperCase());
    return `<tr><td><input type="checkbox" class="retentionPick" data-type="${esc(t)}" aria-label="Select ${esc(label)} for bulk edit"></td><td>${esc(label)} <span class="muted small">${esc(t)}</span></td><td><input type="number" class="retentionCount" data-type="${esc(t)}" min="1" max="1000" value="${esc(n)}" style="width:80px"> runs</td></tr>`;
  }).join('');
  const bulk=`<div class="toolbar" style="border:none;padding:4px 0 10px;gap:10px;align-items:center;flex-wrap:wrap">
    <label class="muted small"><input type="checkbox" id="retentionPickAll" aria-label="Select all"> Select all</label>
    <span class="spacer" style="flex:1"></span>
    <label class="muted small">Keep <input type="number" id="bulkSetRetention" min="1" max="1000" value="2" style="width:72px"> per type <button class="btn" data-action="retention-bulk-set">Apply</button></label>
    <label class="muted small">Change by <input type="number" id="bulkDeltaRetention" min="-999" max="999" value="1" style="width:72px"> <button class="btn" data-action="retention-bulk-delta">Apply</button></label>
    <button class="btn" data-action="retention-reset-defaults" title="Reset selected rows to 2">Reset to 2</button>
    <button class="btn primary" data-action="save-retention-per-type">Save per-type retention</button>
    <div id="retentionPerTypeError" class="field-error" hidden></div>
  </div>`;
  return `<div class="card" style="margin-top:12px"><div class="card-head"><h2>Past runs retained per test type</h2></div>
    <div class="hp-body">
      <p class="muted small">The retention sweep keeps only this many most-recent runs of each test type; older runs are deleted along with their evidence. Default 2. Runs with no evidence are deleted regardless.</p>
      ${bulk}
      <div class="table-wrap"><table><thead><tr><th style="width:28px"></th><th>Test type</th><th>Keep</th></tr></thead><tbody>${rows}</tbody></table></div>
    </div></div>`;
}
function pickedRetentionInputs(){
  const picks=[...document.querySelectorAll('.retentionPick')];
  const sel=picks.filter(p=>p.checked);
  const target=sel.length?sel:picks;
  return target.map(p=>document.querySelector(`.retentionCount[data-type="${CSS.escape(p.dataset.type)}"]`)).filter(Boolean);
}
function clampRetention(n){return Math.max(1,Math.min(1000,Math.round(n)));}
function retentionBulkSet(){
  const v=Number(el('bulkSetRetention').value);
  if(!Number.isInteger(v)||v<1||v>1000)return;
  for(const inp of pickedRetentionInputs())inp.value=String(clampRetention(v));
}
function retentionBulkDelta(){
  const d=Number(el('bulkDeltaRetention').value);
  if(!Number.isFinite(d)||!Number.isInteger(d))return;
  for(const inp of pickedRetentionInputs()){const cur=Number(inp.value)||2;inp.value=String(clampRetention(cur+d));}
}
function retentionResetDefaults(){for(const inp of pickedRetentionInputs())inp.value='2';}
async function savePerTypeRetention(btn){
  const err=el('retentionPerTypeError');if(err){err.hidden=true;err.textContent='';}
  const test_type_retention={};
  for(const inp of document.querySelectorAll('.retentionCount')){
    const n=Number(inp.value);
    if(!Number.isInteger(n)||n<1||n>1000){if(err){err.hidden=false;err.textContent='Each row must be a whole integer 1-1000.';}return;}
    test_type_retention[inp.dataset.type]=n;
  }
  if(btn)btn.disabled=true;
  try{
    state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({test_type_retention})})).data;
    toast('Per-type retention saved');
    renderCurrentView();
  }catch(e){if(err){err.hidden=false;err.textContent='Save failed: '+e.message;} if(btn)btn.disabled=false;}
}
async function saveTimeouts(btn){
  showTimeoutsError(null);
  const test_type_timeout_seconds={};
  for(const inp of document.querySelectorAll('.timeoutSecs')){
    const secs=Number(inp.value);
    if(!Number.isInteger(secs)||secs<5||secs>604800){showTimeoutsError('Enter whole seconds between 5 and 604800 for every test type.');return;}
    test_type_timeout_seconds[inp.dataset.type]=secs;
  }
  btn.disabled=true;
  try{
    state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({test_type_timeout_seconds})})).data;
    toast('Timeout settings saved');
    renderCurrentView();
  }catch(e){showTimeoutsError('Save failed: '+e.message);btn.disabled=false;}
}
async function saveCircuitBreaker(btn){
  const err=m=>formError('circuitBreakerError',m);err('');
  const limit=Number(el('failureLimit').value);
  if(!Number.isInteger(limit)||limit<1||limit>1000)return err('Enter a whole number of consecutive failures, 1-1000.');
  btn.disabled=true;
  try{
    state.settings=(await api('/api/v1/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({consecutive_failure_limit:limit})})).data;
    toast('Circuit breaker saved');
    renderCurrentView();
  }catch(e){err('Save failed: '+e.message);btn.disabled=false;}
}
function pickedTimeoutInputs(){
  const picks=[...document.querySelectorAll('.timeoutPick')];
  const selected=picks.filter(p=>p.checked);
  const target=selected.length?selected:picks;
  return target.map(p=>document.querySelector(`.timeoutSecs[data-type="${CSS.escape(p.dataset.type)}"]`)).filter(Boolean);
}
function clampTimeoutSecs(n){return Math.max(5,Math.min(604800,Math.round(n)));}
function timeoutsBulkSet(){
  const v=Number(el('bulkSetSecs').value);
  if(!Number.isInteger(v)||v<5||v>604800){showTimeoutsError('Set-to needs whole seconds between 5 and 604800.');return;}
  for(const inp of pickedTimeoutInputs())inp.value=String(clampTimeoutSecs(v));
  showTimeoutsError(null);
}
function timeoutsBulkDelta(){
  const d=Number(el('bulkDeltaSecs').value);
  if(!Number.isFinite(d)||!Number.isInteger(d)){showTimeoutsError('Delta needs a whole-number of seconds (positive or negative).');return;}
  for(const inp of pickedTimeoutInputs()){
    const cur=Number(inp.value)||0;
    inp.value=String(clampTimeoutSecs(cur+d));
  }
  showTimeoutsError(null);
}
function timeoutsResetDefaults(){
  for(const inp of pickedTimeoutInputs())inp.value='30';
  showTimeoutsError(null);
}
async function runEverything(btn){
  if(!state.envId){toast('No environment available.');return;}
  if(btn)btn.disabled=true;
  try{
    const v=currentAppVersion();
    const af=autoFixPayload();
    const res=await postJson('/api/v1/runs',{application:state.appKey,environment:state.envId,trigger_source:'manual',...(v?{application_version:v}:{}),...(af?{metadata:{auto_fix:af}}:{})});
    const d=res.data||{};
    if(d.deployment){
      // The stack was down: the engine deploys it first, the run follows, and it comes down again afterwards.
      state.deploy=d.deployment;
      toast(res.message||(envName()+' was down — deploying first; the run starts when the deploy succeeds'),'#/config-infra');
      if(res.warning)toast(res.warning,'#/config-infra');
      loadSummary().then(renderCurrentView);
      pollDeployment();
      return;
    }
    toast(res.message||('Queued '+(d.executions||[]).length+' worker executions ('+(d.total_cases||0)+' cases)'),d.run_id?'#/run/'+encodeURIComponent(d.run_id):'#/history');
    pollLive();
  }catch(e){toast('Run everything failed: '+e.message);}
  finally{if(btn)btn.disabled=false;}
}

// Deploy to the selected environment, then optionally run once it succeeds and tear the stack down after that run.
let deployPollTimer=null;
// The staged progress of a deploy→run→teardown request, shown on the overview. Each stage is a
// colour-coded segment; clicking one opens its live log (deploy/teardown) or per-case run progress.
// What the engine's cancel rules currently say about this run_group: a short
// chip row the user can glance at to know whether the rolling fail-rate guard
// is quiet, close to tripping, or has fired. Driven by state.settings and the
// run_group's live totals in state.deployRun.
function rollingFailRuleHtml(sum){
  const s=state.settings||{};
  const enabled=s.rolling_fail_cancel_enabled!==false;
  const window=Number(s.rolling_fail_cancel_window)||20;
  const threshold=Number(s.rolling_fail_cancel_threshold_pct)||50;
  const consec=Number(s.consecutive_failure_limit)||20;
  const t=(sum&&sum.totals)||{};
  const reported=Number(t.reported)||0;
  const failed=Number(t.failed)||0;
  const inconc=Number(t.inconclusive)||0;
  const failRate=reported?Math.round(((failed+inconc)/reported)*100):0;
  const belowWindow=reported<window;
  const tripped=enabled&&!belowWindow&&failRate>threshold;
  // Chip tones follow the standard pass/warn/fail palette.
  const rollingTone=!enabled?'muted':tripped?'fail':failRate>=Math.max(10,threshold-10)?'warn':'pass';
  const rollingLabel=!enabled?'disabled':tripped?`tripped — ${failed+inconc}/${reported} failing (${failRate}% > ${threshold}%)`
    :belowWindow?`armed · ${reported}/${window} reported so far (${failRate}% failing)`
    :`still good · ${failRate}% failing of last ${reported} (threshold ${threshold}%)`;
  return `<div class="pbar-rules" title="Rules that cancel the run before every suite has finished">
    <div class="rule-title">Cancel rules</div>
    <div class="rule-chips">
      <span class="rule-chip rule-${rollingTone}"><b>Rolling fail rate</b><span>${esc(rollingLabel)}</span></span>
      <span class="rule-chip rule-muted"><b>Consecutive failures</b><span>cancel at ${consec} in a row</span></span>
    </div>
  </div>`;
}
function deployStages(d){
  const stages=[];
  const dep = d.status==='failed' ? {tone:'fail',state:'failed',label:'Deploy failed'}
    : d.status==='succeeded' ? {tone:'pass',state:'done',label:'Deployed'+(d.commit?' '+String(d.commit).slice(0,8):'')}
    : d.status==='deploying' ? {tone:'warn',state:'active',label:'Deploying '+(d.ref||'main')+'…'}
    : {tone:'',state:'pending',label:d.agent_online===false?'Waiting for an infra agent':'Queued for the infra agent…'};
  stages.push({key:'deploy',name:'Deploy',...dep});

  if(d.mode==='deploy_and_run'){
    const live=activeRuns().find(e=>e.id===d.run_id);
    const sum=state.deployRun&&state.deployRun.run_id===d.run_id?state.deployRun:null;
    let run;
    if(d.status==='failed') run={tone:'',state:'pending',label:'Not started — deploy failed'};
    else if(d.status!=='succeeded') run={tone:'',state:'pending',label:'Waiting for deploy'};
    else if(!d.run_id) run={tone:'fail',state:'failed',label:'No run was queued'};
    else if(live){
      const total=Math.max(live.total||0,live.done||0);
      const pct=total?Math.round((live.done||0)/total*100):0;
      const cur=live.current_case_id&&state.idx&&state.idx.caseById.get(live.current_case_id);
      const suite=live.test_suite_id&&state.idx&&state.idx.suiteById.get(live.test_suite_id);
      const elapsed=live.started_at?dur(serverNow()-ms(live.started_at)):null;
      // "Running — <suite> · case X/Y · <elapsed> · <current case>"
      const parts=[];
      if(suite)parts.push(esc(suite.name||suite.key));
      parts.push(`case ${live.done||0}/${total}`);
      if(elapsed)parts.push(elapsed);
      if(cur)parts.push(esc(cur.name));
      run={tone:'warn',state:'active',pct,label:'Running — '+parts.join(' · ')};
    }
    else if(sum){const t=sum.totals||{};const failed=(t.failed||0)+(t.inconclusive||0);run=failed?{tone:'fail',state:'done',label:`Ran ${t.reported||0}/${t.cases||0} · ${failed} failed`}:{tone:'pass',state:'done',label:`Ran ${t.reported||0}/${t.cases||0} · all passed`};}
    else run={tone:'warn',state:'active',label:'Run queued…'};
    stages.push({key:'run',name:'Run',...run});
  }

  if(d.teardown_after_run){
    const td=d.teardown;
    let tear;
    if(d.status!=='succeeded') tear={tone:'',state:'pending',label:'Waiting'};
    else if(!td) tear={tone:'',state:'pending',label:'Tears down after the run'};
    else if(td.status==='queued'||td.status==='running') tear={tone:'warn',state:'active',label:'Tearing down…'};
    else if(td.status==='succeeded') tear={tone:'pass',state:'done',label:'Torn down'};
    else tear={tone:'fail',state:'failed',label:'Teardown '+td.status};
    stages.push({key:'teardown',name:'Tear down',...tear});
  }
  return stages;
}
function deployStageDetail(d,key,stages){
  const s=stages.find(x=>x.key===key);if(!s)return'';
  let body='';
  if(key==='deploy'){
    const log=d.job&&d.job.log_tail?esc(String(d.job.log_tail).trim()):'';
    body=(d.error?`<div class="small" style="color:var(--red)">${esc(d.error)}</div>`:'')+(log?`<pre class="pbar-log">${log}</pre>`:'<span class="muted small">No deploy log yet.</span>');
  }else if(key==='run'){
    const live=activeRuns().find(e=>e.id===d.run_id);
    const sum=state.deployRun&&state.deployRun.run_id===d.run_id?state.deployRun:null;
    const rulesHtml=rollingFailRuleHtml(sum);
    if(live){
      const total=Math.max(live.total||0,live.done||0);
      const cur=live.current_case_id&&state.idx&&state.idx.caseById.get(live.current_case_id);
      const suite=live.test_suite_id&&state.idx&&state.idx.suiteById.get(live.test_suite_id);
      const elapsed=live.started_at?dur(serverNow()-ms(live.started_at)):'0s';
      const facts=`<div class="pbar-facts"><span><span class="muted small">Suite</span><b>${esc(suite?(suite.name||suite.key):'—')}</b></span><span><span class="muted small">Elapsed</span><b data-elapsed="${esc(live.started_at||live.created_at)}">${elapsed}</b></span><span><span class="muted small">Current case</span><b>${esc(cur?cur.name:(live.status==='queued'?'Waiting for a worker':'Finishing up'))}</b></span></div>`;
      body=`${facts}${progressHtml(live,'big')}<div class="live-meta"><span><b>${live.done||0}</b> / ${total} cases done</span>${countsHtml(live)}</div>${rulesHtml}<a class="small" href="#/run/${esc(live.id)}">Open the live run →</a>`;
    }else if(d.run_id){const t=(sum&&sum.totals)||{};
      body=`<div class="muted small">${sum?`Reported ${t.reported||0} of ${t.cases||0} · ${t.passed||0} passed · ${(t.failed||0)+(t.inconclusive||0)} failed`:'Run finished.'}</div>${rulesHtml}<a class="small" href="#/run/${esc(d.run_id)}">Open the run →</a>`;
    }else body='<span class="muted small">No run was queued for this deployment.</span>';
  }else if(key==='teardown'){
    const td=d.teardown;const log=td&&td.log_tail?esc(String(td.log_tail).trim()):'';
    body=(td&&td.error?`<div class="small" style="color:var(--red)">${esc(td.error)}</div>`:'')+(log?`<pre class="pbar-log">${log}</pre>`:`<span class="muted small">${td?'Teardown '+esc(td.status)+'.':'Teardown runs once every execution of the run has finished.'}</span>`);
  }
  return `<div class="pbar-detail"><div class="pbar-detail-head"><b>${esc(s.name)}</b> — ${esc(s.label)}</div>${body}</div>`;
}
function deployStatusHtml(){
  const d=state.deploy;if(!d)return'';
  const stages=deployStages(d);
  const segs=stages.map(s=>{
    const open=state.deployStage===s.key;
    const pulse=s.state==='active'?'<span class="pulse"></span> ':'';
    const fill=(s.state==='active'&&s.pct!=null)?`<span class="seg-fill" style="width:${s.pct}%"></span>`:'';
    return `<button class="pstage pstage-${s.tone||'idle'} st-${s.state}${open?' open':''}" data-action="deploy-stage" data-stage="${s.key}" title="${esc(s.label)} — click for detail">${fill}<span class="pstage-body">${pulse}<b>${esc(s.name)}</b><span class="pstage-label">${esc(s.label)}</span></span></button>`;
  }).join('<span class="pstage-arrow">›</span>');
  // Always keep a detail panel visible: if the user hasn't picked a stage,
  // auto-expand whichever one is active (Deploy / Run / Tear down) so the
  // user doesn't have to click to see what is happening — the "tearing down"
  // status, its log, and any error come up as a big tile instead of a small
  // row in the segmented bar.
  const active=stages.find(s=>s.state==='active')||stages.find(s=>s.state==='failed');
  const openKey=state.deployStage||(active&&active.key)||null;
  const detail=openKey?deployStageDetail(d,openKey,stages):'';
  // The detail block is styled bigger when the stage is active so the current
  // phase reads at a glance; errors and the log tail inside stay unchanged.
  const open=openKey?stages.find(s=>s.key===openKey):null;
  const bigCls=open&&(open.state==='active'||open.state==='failed')?' pbar-detail-big pbar-detail-'+(open.tone||'idle'):'';
  return `<div class="pbar-wrap"><div class="pbar">${segs}</div>${detail?detail.replace('<div class="pbar-detail"','<div class="pbar-detail'+bigCls+'"'):''}</div>`;
}
// Pick up a deployment already in flight for the current environment (started this session, via
// the API, or by the feedback loop) so the overview progress bar shows it and survives a refresh.
async function loadActiveDeployment(){
  if(!state.envId)return;
  try{
    const res=await api('/api/v1/deployments?limit=12');
    const latest=(res.data||[]).filter(d=>d.environment_id===state.envId)[0];
    if(!latest)return;
    const full=(await api('/api/v1/deployments/'+encodeURIComponent(latest.id))).data;
    const td=full.teardown;
    const runLive=full.run_id&&activeRuns().some(e=>e.id===full.run_id);
    const active=full.status==='queued'||full.status==='deploying'
      ||(full.status==='succeeded'&&(runLive||(full.teardown_after_run&&(!td||td.status==='queued'||td.status==='running'))));
    if(active){state.deploy=full;state.deployStage=null;state.deployRun=null;if(!FORM_VIEWS.has(state.view))renderCurrentView();pollDeployment();}
  }catch(e){/* best effort */}
}
async function deployMain(btn){
  if(!state.envId){toast('No environment available.');return;}
  const sel=el('deployMode');
  const choice=(sel&&sel.value)||state.deployMode||'deploy_run_teardown';
  state.deployMode=choice;
  if(choice==='deploy_run_teardown_loop'){return startCycleRun(btn,{clean_start:false});}
  if(choice==='clean_cycle'){return startCycleRun(btn,{clean_start:true});}
  const body={environment_id:state.envId,application:state.appKey,mode:choice==='deploy_only'?'deploy_only':'deploy_and_run',teardown_after_run:choice==='deploy_run_teardown'};
  const v=currentAppVersion();if(v)body.ref=v;
  if(btn)btn.disabled=true;
  // A fresh deploy supersedes the previous error state. Clear the retry/parked
  // banner and any terminal cycle banner locally so the user doesn't see
  // "Deploy to X is failing" (or "Cycle X failed") while the new attempt is
  // queued; the live poll will restore anything that is still live server-side.
  state.deployStage=null;state.deployRun=null;state.deployLoop=null;
  if(state.cycleRun&&state.cycleRun.status!=='running')state.cycleRun=null;
  renderBanner();
  try{
    const res=await postJson('/api/v1/deployments',body);
    state.deploy=res.data;
    renderCurrentView();
    if(res.warning)toast(res.warning,'#/config-infra');
    if(state.deploy&&state.deploy.status==='failed')toast('Deploy failed: '+(state.deploy.error||'unknown error'));
    else{pollDeployment();loadSummary().then(renderCurrentView);}
  }catch(e){toast('Deploy failed: '+e.message);}
  finally{if(btn)btn.disabled=false;}
}
async function startCycleRun(btn,opts){
  const clean=!!(opts&&opts.clean_start);
  const inp=el('cycleIterations');
  const iterations=Math.max(1,Math.min(100,Number(inp&&inp.value)||state.cycleIterations||1));
  state.cycleIterations=iterations;
  const prompt=clean
    ?'Clean cycle on '+envName()+': tear down whatever is there, prune Docker (stopped containers, dangling images, old build cache), then deploy–run–tear down '+iterations+' times. Start?'
    :'Start cycle: deploy, run, tear down — repeated '+iterations+' times on '+envName()+'?';
  if(!confirm(prompt))return;
  if(btn)btn.disabled=true;
  // Same reasoning as deployMain: a new cycle supersedes any stale deploy-loop
  // banner and any terminal cycle banner. Reset locally; the live poll
  // re-asserts the record if it is still live server-side.
  state.deployStage=null;state.deployRun=null;state.deployLoop=null;
  if(state.cycleRun&&state.cycleRun.status!=='running')state.cycleRun=null;
  state.deploy=null;renderBanner();
  try{
    const res=await postJson('/api/v1/cycle-runs',{application:state.appKey,environment:state.envId,iterations,clean_start:clean});
    state.cycleRun=res.data;
    toast(res.message||('Cycle started: '+iterations+' iterations'));
    // For a normal cycle the server has already queued the first deployment; pick it up so the
    // stage bar follows it. For a clean cycle we wait for preparation (teardown + prune) first;
    // once that finishes, the live poll's environment_cycle_run picks up the fresh deployment.
    if(!clean)loadActiveDeployment();
    renderCurrentView();
  }catch(e){toast('Cycle failed to start: '+e.message);}
  finally{if(btn)btn.disabled=false;}
}
async function cancelCycleRun(id,btn){
  if(!id||!confirm('Cancel this cycle? Any live run is cancelled; the current teardown is left to finish so the stack lands clean.'))return;
  if(btn)btn.disabled=true;
  try{
    const res=await postJson('/api/v1/cycle-runs/'+encodeURIComponent(id)+'/cancel',{});
    state.cycleRun=res.data;
    toast('Cycle cancelled'+(res.cancelled_runs?' · '+res.cancelled_runs+' run'+(res.cancelled_runs===1?'':'s')+' cancelled':''));
    pollLive();renderCurrentView();
  }catch(e){toast('Cancel failed: '+e.message);}
  finally{if(btn)btn.disabled=false;}
}
const deploySig=d=>JSON.stringify([d.status,d.run_id,d.error,d.teardown&&d.teardown.status,d.teardown&&d.teardown.log_tail,d.job&&d.job.log_tail,state.deployStage,state.deployRun&&state.deployRun.totals,activeRuns().find(e=>e.id===d.run_id)]);
async function pollDeployment(){
  if(deployPollTimer)clearTimeout(deployPollTimer);
  const d=state.deploy;
  if(!d||!d.id)return;
  const before=deploySig(d),wasDone=d.status==='succeeded'||d.status==='failed';
  try{
    const res=await api('/api/v1/deployments/'+encodeURIComponent(d.id));
    state.deploy=res.data;
    // Pull the run's own progress so the Run stage can show how far along it is.
    if(state.deploy.run_id){try{const rr=await api('/api/v1/runs/'+encodeURIComponent(state.deploy.run_id));state.deployRun=rr.data;}catch(e){}}
    if(deploySig(state.deploy)!==before&&!FORM_VIEWS.has(state.view))renderCurrentView();
  }catch(e){/* transient — keep last known state and retry */}
  const s=state.deploy;
  const done=s.status==='succeeded'||s.status==='failed';
  if(!done){deployPollTimer=setTimeout(pollDeployment,3000);return;}
  if(!wasDone){
    if(s.status==='succeeded'){toast(s.run_id?'Deploy succeeded — run queued':'Deploy succeeded','#/history');pollLive();}
    else toast('Deploy failed: '+(s.error||'unknown error'));
    loadSummary().then(renderCurrentView);
  }
  // Keep following while the run is still going, or until the teardown has finished.
  const td=s.teardown;
  const runLive=s.run_id&&activeRuns().some(e=>e.id===s.run_id);
  if(s.status==='succeeded'&&runLive){deployPollTimer=setTimeout(pollDeployment,3000);return;}
  if(s.status==='succeeded'&&s.teardown_after_run&&(!td||td.status==='queued'||td.status==='running')){deployPollTimer=setTimeout(pollDeployment,15000);return;}
  if(td&&td.status==='succeeded'&&!(d.teardown&&d.teardown.status==='succeeded')){toast(envName()+' torn down after the run','#/config-infra');loadSummary().then(renderCurrentView);}
}

// ---------------------------------------------------------------------------
// Configuration · Infrastructure — managed Docker stacks: up/down, deploy, tear down, housekeeping
// ---------------------------------------------------------------------------
const STACK_STATE={up:['pass','Up'],down:['','Down'],deploying:['warn','Deploying…'],tearing_down:['warn','Tearing down…'],failed:['fail','Deploy failed'],unknown:['','Unknown']};
function stackState(env){const d=env&&env.deployment,s=d&&d.state;if(STACK_STATE[s])return s;return d&&d.deployed_at?'up':'unknown';}
function stackChipHtml(env,title){if(!env||!env.infra)return'';const s=stackState(env);const [tone,label]=STACK_STATE[s];const pulse=(s==='deploying'||s==='tearing_down')?'<span class="pulse"></span> ':'';return `${pulse}<span class="chip${tone?' chip-'+tone:''}" title="${esc(title||'')}">${esc(label)}</span>`;}
// A single case or suite run goes straight to the queue; on a stack that is down it would only fail.
function stackDownGuard(envId){
  const e=state.environments.find(x=>x.id===(envId||state.envId));
  if(!e||!e.infra)return false;
  const s=stackState(e);
  if(s!=='down'&&s!=='tearing_down'&&s!=='failed')return false;
  toast((e.name||e.key)+' is '+STACK_STATE[s][1].toLowerCase().replace('…','')+' — use Deploy, or Run everything (it deploys first).','#/config-infra');
  return true;
}
function infraNavDot(){const d=state.infra;if(!d||!d.environments)return null;if(d.jobs&&d.jobs.some(j=>j.status==='running'||j.status==='queued'))return 'amber pulse-dot';if(!d.agent_online&&d.environments.length)return 'red';return null;}
function infraFormFocused(){const a=document.activeElement;return !!(a&&a.closest&&a.closest('#infraPolicy'));}
function fromNow(t){const s=(ms(t)-serverNow())/1000;return s<=0?'now':'in '+dur(s*1000);}
const INFRA_NUM=['idle_teardown_hours','max_uptime_hours','prune_every_hours','prune_build_cache_hours','job_timeout_minutes'];
const INFRA_BOOL=['teardown_after_run_default','remove_images_on_teardown','remove_volumes_on_teardown','auto_deploy_when_down'];
async function loadInfra(quiet){
  if(!quiet&&!(state.infra&&state.infra.environments)){state.infra={loading:true};if(state.view==='config-infra')renderCurrentView();}
  try{
    const d=(await api('/api/v1/infra')).data||{};
    const sig=JSON.stringify([d.agent_online,d.environments,(d.jobs||[]).map(j=>[j.id,j.status,j.updated_at]),d.last_prune&&d.last_prune.id]);
    const changed=sig!==state.infraSig;
    state.infraSig=sig;
    state.infra={...d,loading:false,error:null,policyDraft:(state.infra&&state.infra.policyDraft)||null};
    if((changed||!quiet)&&state.view==='config-infra'&&!infraFormFocused()){renderSideNav();renderCurrentView();}
  }catch(e){
    state.infra={...(state.infra||{}),loading:false,error:e.message};
    if(state.view==='config-infra'&&!quiet)renderCurrentView();
  }
}
function readInfraPolicyForm(){
  const d=state.infra;if(!d)return;
  const draft={};
  for(const k of INFRA_NUM){const i=el('ip_'+k);if(i)draft[k]=i.value;}
  for(const k of INFRA_BOOL){const i=el('ip_'+k);if(i)draft[k]=i.checked;}
  d.policyDraft=draft;
}
async function saveInfraPolicy(btn){
  readInfraPolicyForm();
  const draft=(state.infra&&state.infra.policyDraft)||{},body={};
  for(const k of INFRA_NUM)if(draft[k]!==undefined&&draft[k]!=='')body[k]=Number(draft[k]);
  for(const k of INFRA_BOOL)if(draft[k]!==undefined)body[k]=!!draft[k];
  formError('infraPolicyError','');
  btn.disabled=true;
  try{
    const res=await api('/api/v1/infra/policy',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    state.infra.policy=res.data;state.infra.policyDraft=null;
    toast('Lifecycle policy saved');
    await loadInfra(true);renderCurrentView();
  }catch(e){formError('infraPolicyError','Save failed: '+e.message);}
  finally{btn.disabled=false;}
}
async function infraDeploy(node){
  const env=((state.infra&&state.infra.environments)||[]).find(e=>e.id===node.dataset.id);
  if(!env)return;
  node.disabled=true;
  try{
    const res=await postJson('/api/v1/deployments',{environment_id:env.id,application:(env.applications&&env.applications[0])||state.appKey,mode:'deploy_only'});
    toast(res.warning||('Deploy of '+env.name+' queued — the stack stays up afterwards'));
  }catch(e){toast('Deploy failed: '+e.message);}
  await loadInfra(true);renderCurrentView();
}
async function infraTeardown(node){
  const name=node.dataset.name,active=Number(node.dataset.active)||0;
  const policy=(state.infra&&state.infra.policy)||{};
  const what='Containers'+(policy.remove_images_on_teardown===false?'':' and images')+(policy.remove_volumes_on_teardown?' and data volumes':'');
  if(!confirm('Tear down '+name+' now?'+(active?' It has '+plural(active,'run')+' in progress — they will fail.':'')+'\n\n'+what+' are removed. It is deployed again on the next deploy or run.'))return;
  node.disabled=true;
  try{
    const res=await postJson('/api/v1/infra/jobs',{kind:'teardown',environment_id:node.dataset.id,force:active>0});
    toast(res.message||('Teardown of '+name+' queued'),'#/config-infra');
  }catch(e){toast('Teardown failed: '+e.message);}
  await loadInfra(true);
  loadSummary().then(renderCurrentView);
}
async function infraPrune(dry){
  try{
    const res=await postJson('/api/v1/infra/jobs',{kind:'prune',dry_run:!!dry});
    toast(res.message||(dry?'Housekeeping preview queued — see Recent jobs for what it would remove':'Docker housekeeping queued'));
  }catch(e){toast('Housekeeping failed: '+e.message);}
  await loadInfra(true);renderCurrentView();
}
async function infraCancelJob(id){
  try{await postJson('/api/v1/infra/jobs/'+encodeURIComponent(id)+'/cancel',{});toast('Job cancelled');}
  catch(e){toast('Cancel failed: '+e.message);}
  await loadInfra(true);renderCurrentView();
}
function renderInfraView(){
  el('viewTitle').textContent='Configuration · Infrastructure';
  const d=state.infra;
  if(!d||(d.loading&&!d.environments)){el('content').innerHTML=skeletonHtml();return;}
  if(d.error&&!d.environments){el('content').innerHTML=`<div class="card empty">Could not load infrastructure: ${esc(d.error)}</div>`;return;}
  const p={...(d.policy||{}),...(d.policyDraft||{})};
  const agents=d.agents||[],online=agents.filter(a=>a.online);
  const envs=d.environments||[],jobs=d.jobs||[];
  const gb=b=>b!=null?(b/1e9).toFixed(1)+' GB':'—';
  let h=`<div class="group-head first"><h2>Infrastructure</h2><div class="hp-actions"><button class="btn" data-action="infra-refresh">Refresh</button><button class="btn" data-action="infra-prune-preview" title="Report what housekeeping would remove, without removing anything">Preview housekeeping</button><button class="btn primary" data-action="infra-prune" title="Remove stopped containers and unused images of the managed stacks, dangling images and old build cache now">Prune Docker now</button></div></div>`;
  h+=online.length
    ?`<div class="muted small" style="margin:-4px 0 12px">Infra agent ${online.map(a=>`<span class="chip chip-pass">${esc(a.name)}</span> on ${esc(a.host||'?')} · heartbeat ${ago(a.last_heartbeat)}`).join(' · ')}</div>`
    :`<div class="banner" style="margin:0 0 12px">No infrastructure agent is online — deploys, teardowns and housekeeping wait in the queue. Start one on the Docker host: <code>npm run start:infra-agent</code>${agents.length?' (last seen: '+esc(agents[0].name)+' '+ago(agents[0].last_heartbeat)+')':''}</div>`;
  const up=envs.filter(e=>e.state==='up').length,pending=jobs.filter(j=>j.status==='queued'||j.status==='running').length;
  const lp=d.last_prune,lr=lp&&lp.result||{},after=lr.after||{};
  h+='<div class="kpi-grid">'+
    kpi('Managed stacks',envs.length,up+' up · '+envs.filter(e=>e.state==='down').length+' down')+
    kpi('Jobs pending',pending,pending?'queued or running':'nothing to do',pending?'amber':'')+
    kpi('Last housekeeping',lp?ago(lp.finished_at):'—',lp?(lr.dry_run?'preview only':lp.status==='failed'?'failed':'reclaimed '+gb(lr.reclaimed_bytes)):'not yet run','sm'+(lp&&lp.status==='failed'?' red':''))+
    kpi('Docker images',after.images?after.images.total:'—',after.images?gb(after.images.size_bytes)+' · '+esc(after.images.reclaimable)+' reclaimable':'known after housekeeping','sm')+
    kpi('Build cache',after.build_cache?gb(after.build_cache.size_bytes):'—',after.build_cache?esc(after.build_cache.reclaimable)+' reclaimable':'known after housekeeping','sm')+
  '</div>';
  const rows=envs.map(e=>{
    const [tone,label]=STACK_STATE[e.state]||STACK_STATE.unknown;
    const pulse=(e.state==='deploying'||e.state==='tearing_down')?'<span class="pulse"></span> ':'';
    const dep=e.deployed||{};
    const deployed=dep.commit?`${esc(String(dep.commit).slice(0,10))}${dep.ref?' <span class="muted">('+esc(dep.ref)+')</span>':''}<div class="muted small">${e.state==='down'?'torn down '+ago(dep.torn_down_at):'deployed '+ago(dep.deployed_at)}</div>`:'<span class="muted">never deployed from here</span>';
    const next=e.next_teardown?`${e.next_teardown.reason==='idle'?'Idle':'Up too long'} → tear down ${fromNow(e.next_teardown.at)}${e.next_teardown.blocked_by_active_runs?' <span class="muted">(after the run)</span>':''}`:(e.state==='down'?'<span class="muted">stays down until a deploy or a run</span>':'<span class="muted">no rule applies</span>');
    const job=e.pending_job?`<div class="muted small">${esc(e.pending_job.kind)} ${esc(e.pending_job.status)}${e.pending_job.reason?' · '+esc(e.pending_job.reason.replace(/_/g,' ')):''}</div>`:'';
    const busy=e.state==='deploying'||e.state==='tearing_down'||!!e.pending_job;
    const canTear=!busy&&e.state!=='down';
    return `<tr><td><strong>${esc(e.name)}</strong><div class="muted small">${esc(e.key)}${e.compose_project?' · '+esc(e.compose_project):''}</div></td><td class="nowrap">${pulse}<span class="chip${tone?' chip-'+tone:''}">${esc(label)}</span>${job}</td><td>${deployed}</td><td class="muted small">${e.active_runs?plural(e.active_runs,'active run'):(e.last_run_at?'last run '+ago(e.last_run_at):'never run')}</td><td class="small">${next}</td><td class="nowrap"><button class="btn small-btn" style="margin-top:0" data-action="infra-deploy" data-id="${esc(e.id)}"${busy?' disabled':''} title="Deploy ${esc(e.default_ref||'main')} and keep the stack up (nothing is run)">Deploy ${esc(e.default_ref||'main')}</button> <button class="btn small-btn" style="margin-top:0" data-action="infra-teardown" data-id="${esc(e.id)}" data-name="${esc(e.name)}" data-active="${e.active_runs||0}"${canTear?'':' disabled'}>Tear down</button></td></tr>`;
  }).join('');
  h+=`<div class="card"><div class="card-head"><div><h2>Managed stacks</h2><div class="muted small">Local Docker stacks the engine deploys and tears down itself — they run only while they are being tested. Everything else on this machine is left alone.</div></div></div><div class="table-wrap"><table><thead><tr><th>Environment</th><th>State</th><th>Deployed</th><th>Usage</th><th>Next automatic action</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6" class="empty">No managed stacks. Set Lifecycle to “Local Docker stack” on an environment (Configuration › Environments), or run deploy/staging/deploy.mjs deploy — it registers the environment as managed.</td></tr>'}</tbody></table></div></div>`;
  const num=(k,label,hint)=>`<div class="form-row"><span class="form-label">${esc(label)}</span><div><input type="number" id="ip_${k}" min="0" step="1" value="${esc(p[k])}" style="width:110px"> <span class="muted small">${esc(hint)}</span></div></div>`;
  const bool=(k,label,hint)=>`<div class="form-row"><span class="form-label">${esc(label)}</span><div><label class="type-check"><input type="checkbox" id="ip_${k}"${p[k]?' checked':''}> <span class="muted small">${esc(hint)}</span></label></div></div>`;
  h+=`<div class="card" id="infraPolicy"><div class="card-head"><div><h2>Lifecycle policy</h2><div class="muted small">When stacks come down on their own, and how Docker is kept clean</div></div></div><div class="hp-body">
    ${num('idle_teardown_hours','Tear down when idle for','hours without a run since the deploy or the last run (0 = never)')}
    ${num('max_uptime_hours','Tear down when up for','hours since the deploy, as soon as no run is active (0 = never)')}
    ${num('prune_every_hours','Housekeeping every','hours (0 = never): stopped containers and unused images of the managed stacks, dangling images, old build cache')}
    ${num('prune_build_cache_hours','Remove build cache unused for','hours (0 = keep all build cache)')}
    ${num('job_timeout_minutes','Fail a job after','minutes')}
    ${bool('teardown_after_run_default','Tear down after a run','“Deploy and run” takes the stack down once the run has finished, whatever the result')}
    ${bool('remove_images_on_teardown','Remove images on teardown','the stack’s images go with its containers; the next deploy rebuilds from cache')}
    ${bool('remove_volumes_on_teardown','Remove data volumes on teardown','the stack’s database starts empty on the next deploy')}
    ${bool('auto_deploy_when_down','Deploy first when a run finds the stack down','Run everything, schedules and POST /api/v1/runs deploy, run, then tear down')}
    <div class="form-row"><span></span><div><button class="btn primary" data-action="infra-save-policy">Save policy</button><div id="infraPolicyError" class="field-error" hidden></div></div></div>
  </div></div>`;
  const jrows=jobs.map(j=>{
    const tone=j.status==='succeeded'?'pass':j.status==='failed'?'fail':(j.status==='running'||j.status==='queued')?'warn':'';
    const prm=j.params||{},res=j.result||{},rm=res.removed||{};
    const what=j.kind==='prune'?'Housekeeping'+(prm.dry_run?' (preview)':''):j.kind==='deploy'?'Deploy '+esc(prm.ref||''):'Tear down';
    let detail='';
    if(j.kind==='prune'&&j.status==='succeeded')detail=`${(rm.containers||[]).length} containers, ${(rm.images||[]).length} images, ${rm.dangling_images||0} dangling${rm.build_cache?', build cache '+esc(rm.build_cache):''}${res.reclaimed_bytes!=null?' · reclaimed '+gb(res.reclaimed_bytes):''}`;
    else if(j.kind==='deploy'&&j.status==='succeeded')detail=(res.commit?'commit '+esc(String(res.commit).slice(0,10)):'')+(j.run_id?' · <a href="#/history">run →</a>':'');
    else if(j.kind==='teardown'&&j.status==='succeeded'&&res.swept)detail=`${res.swept.containers} containers, ${res.swept.images} images swept${res.script_error?' <span class="muted">(script reported an error; sweep finished the job)</span>':''}`;
    if(j.error)detail+=(detail?' · ':'')+`<span style="color:var(--red)">${esc(String(j.error).split('\n')[0]).slice(0,200)}</span>`;
    const took=j.started_at?dur((j.finished_at?ms(j.finished_at):serverNow())-ms(j.started_at)):'—';
    const open=state.infraOpenJob===j.id;
    const live=j.status==='running'||j.status==='queued';
    return `<tr><td class="nowrap">${live?'<span class="pulse'+(j.status==='queued'?' queued':'')+'"></span> ':''}<span class="chip${tone?' chip-'+tone:''}">${esc(j.status)}</span></td><td>${what}<div class="muted small">${esc((j.reason||'').replace(/_/g,' '))}${j.agent_id?' · '+esc(j.agent_id):''}</div></td><td>${esc(j.environment_name||(j.kind==='prune'?'all managed stacks':'—'))}</td><td class="muted small nowrap">${when(j.created_at)}<div>${took}</div></td><td class="small">${detail||'<span class="muted">—</span>'}</td><td class="nowrap">${j.log_tail?`<button class="btn small-btn" style="margin-top:0" data-action="infra-job-log" data-id="${esc(j.id)}">${open?'Hide log':'Log'}</button>`:''}${j.status==='queued'?` <button class="btn small-btn" style="margin-top:0" data-action="infra-cancel-job" data-id="${esc(j.id)}">Cancel</button>`:''}</td></tr>${open?`<tr><td colspan="6"><pre class="small" style="white-space:pre-wrap;max-height:320px;overflow:auto;margin:0;background:var(--panel2);padding:10px;border-radius:6px">${esc(j.log_tail)}</pre></td></tr>`:''}`;
  }).join('');
  h+=`<div class="card"><div class="card-head"><h2>Recent jobs</h2><span class="muted small">${plural(jobs.length,'job')}</span></div><div class="table-wrap"><table><thead><tr><th>Status</th><th>Job</th><th>Stack</th><th>When</th><th>Result</th><th></th></tr></thead><tbody>${jrows||'<tr><td colspan="6" class="empty">No jobs yet. They appear here when a deploy, teardown or housekeeping is queued.</td></tr>'}</tbody></table></div></div>`;
  el('content').innerHTML=h;
}

// ---------------------------------------------------------------------------
// Routing + wiring (event delegation: bound once, survives re-renders)
// ---------------------------------------------------------------------------
function parseHash(){
  // A link may carry filters after "?" (#/test-cases?passes=10): they go to state.hashQuery and are kept out of the path.
  const [hashPath,hashQs]=(location.hash||'#/home').replace(/^#\/?/,'').split('?');
  const parts=hashPath.split('/').map(p=>p?decodeURIComponent(p):p);
  const v=parts[0]||'home',arg=parts[1]||null;
  state.hashQuery=new URLSearchParams(hashQs||'');
  Object.assign(state,{typeId:null,sitGroupId:null,runId:null,suiteId:null,tile:null,selected:new Set(),rowLimit:ROWS,caseId:null,caseTab:'details',methodName:null,tagName:null,tbMode:null,tbArg:null});
  if(v==='type'&&arg){state.view='type';state.typeId=arg;if(parts[2]==='suite'&&parts[3])state.suiteId=parts[3];}
  // Test bench (testbench.js): #/test-cases[/<id>], #/test-case-form[/new|edit/<id>|clone/<id>], #/test-suites[/<id>], #/test-suite-form
  else if(v==='test-cases'||v==='test-suites'){state.view=v;state.tbMode=arg;}
  else if(v==='test-case-form'){state.view=v;state.tbMode=arg||'new';state.tbArg=parts[2]||null;}
  else if(v==='test-suite-form')state.view=v;
  else if(v==='sit'){state.view=arg?'sit':'sit-all';state.sitGroupId=arg;if(parts[2]==='suite'&&parts[3])state.suiteId=parts[3];}
  else if(v==='run'&&arg){state.view='run';state.runId=arg;state.runTab=parts[2]==='order'?'order':'results';}
  else if(v==='dashboard'){state.view='dashboard';state.dashApp=arg;}
  else if(v==='case'&&arg){state.view='case';state.caseId=arg;state.caseTab=parts[2]==='runs'?'runs':'details';}
  else if(v==='method'&&arg){state.view='method';state.methodName=arg;}
  else if(v==='tag'&&arg){state.view='tag';state.tagName=arg;}
  else if(v==='workers'){state.view=v;state.workersTab=arg==='gpw'?'gpw':'list';}
  else if(v==='home'||v==='history'||v==='runs-running'||v==='runs-all'||v==='builds'||v==='baseline'||v==='config-retention'||v==='config-timeouts'||v==='config-per-type-retention'||v==='config-circuit-breaker'||v==='config-auto-fix'||v==='config-insights'||v==='config-remote-triggers'||v==='config-apps'||v==='config-envs'||v==='config-infra'||v==='schedules'||v==='create-run'||v==='fixes'||v==='defect-log'||v==='defect-dashboard'||v==='reports'||v==='insights'||v==='catalog-coverage'||v==='record-new')state.view=v;
  else state.view='overview';
}
async function onRoute(){
  parseHash();renderSideNav();
  if(state.view!=='record-new'&&!(state.view==='type'&&state.typeId==='recordAndPlay'))stopRecordAgentPoll();
  const runId=state.runId,caseId=state.caseId;
  // Lazy-loading contract: each view declares exactly what it needs. Views
  // that do not run cases or watch workers don't trigger live polls, overview
  // stats or any other background fetch. The idle poller keeps running for
  // views that do need live state.
  const V=state.view;
  // Overview needs the per-type rollup for its tiles (and the build/stats KPIs).
  if(V==='overview')loadOverviewStats();
  // Sidebar tone dots prefer the rollup — fetch it the first time we show the
  // sidebar for an application, then let it refresh on Overview visits.
  else if(!state.overviewStats||state.overviewStats._loadedForApp!==state.appKey)loadOverviewStats();
  if(V==='workers')pollLive();
  if(V==='builds'&&state.buildRows===null)loadBuildRows();
  if(SETTINGS_VIEWS.has(V)&&state.settings===null)loadSettings();
  if(V==='config-remote-triggers'&&state.remoteTriggers===null)loadRemoteTriggers();
  if(V==='schedules')loadSchedules();
  if(V==='fixes')loadFixProposals();
  if(V==='config-infra')loadInfra();
  // All three run sub-pages need the runs list in state (runs-all uses it
  // directly; running/history show it on a sibling tab via navigation).
  if(V==='history'||V==='runs-running'||V==='runs-all'){
    if(!state.runsFilter.environment_id)state.runsFilter.environment_id=state.envId||'';
    if(!state.runsList.loaded)loadRunsList(true);
  }
  // The method / tag / search views each hit /ui/cases on open; triggering the
  // fetch here means the skeleton is on screen while the request is in flight
  // instead of after it lands.
  if(V==='method'&&state.methodName){const key='method:'+String(state.methodName).toLowerCase();if(!state.viewCases.has(key))loadViewCases(key,'&execution_method='+encodeURIComponent(state.methodName));}
  if(V==='tag'&&state.tagName){const key='tag:'+String(state.tagName).toLowerCase();if(!state.viewCases.has(key))loadViewCases(key,'&tag='+encodeURIComponent(state.tagName));}
  renderCurrentView();
  window.scrollTo(0,0);
  if(V==='test-cases'||V==='test-case-form'||V==='test-suites'||V==='test-suite-form'){TB.route(V,state.tbMode,state.tbArg);return;}
  if(runId){await loadRun(runId);if(state.runId===runId)renderCurrentView();}
  if(caseId&&(!state.caseDetail||state.caseDetail.id!==caseId)){await loadCaseDetail(caseId);if(state.caseId===caseId)renderCurrentView();}
}
async function refreshAll(){
  try{
    // Refresh everything the current view actually depends on. Counts +
    // summary are cheap; overview-stats reloads only when Overview is the
    // active view so the user can refresh its tiles without paying for the
    // rollup on every other page.
    const jobs=[loadCatalogCounts(),loadSummary(),pollLive(),loadHealth()];
    if(state.view==='overview')jobs.push(loadOverviewStats(true));
    await Promise.all(jobs);
    banner(null);renderBanner();renderSideNav();renderCurrentView();
  }
  catch(e){banner('Failed to load: '+e.message);}
}
el('menuToggle').onclick=()=>el('sidebar').classList.toggle('open');
el('refreshBtn').onclick=()=>refreshAll();
el('envSelect').onchange=()=>switchEnvironment(el('envSelect').value);
el('headedCheck').onchange=()=>{state.headed=el('headedCheck').checked;try{localStorage.setItem('te.headed',state.headed?'1':'');}catch{}};
// Overview auto-fix opt-in: hydrated from localStorage so the preference
// survives reloads. Each run kicked off from the Overview bar reads these,
// matching the testbench autoFix pair.
(function initAutoFix(){
  try{state.autoFix=localStorage.getItem('te.autoFix')==='1';}catch{}
  try{const n=parseInt(localStorage.getItem('te.autoFixMax')||'',10);if(Number.isFinite(n)&&n>=1&&n<=20)state.autoFixMax=n;}catch{}
  // Legacy stored values (default used to be 2) carry over per-browser; normalise them to the
  // new default of 1 so operators don't accidentally fan out two attempts without noticing.
  if(state.autoFixMax==null||state.autoFixMax<1)state.autoFixMax=1;
})();
function persistAutoFix(){try{localStorage.setItem('te.autoFix',state.autoFix?'1':'0');localStorage.setItem('te.autoFixMax',String(state.autoFixMax||1));}catch{}}
function autoFixPayload(){return state.autoFix?{enabled:true,max_attempts:state.autoFixMax||1}:null;}
function autoFixControlsHtml(){
  return `<label class="type-check" style="margin-left:6px;white-space:nowrap" title="On a failing case, open a fix proposal and let the fixer-agent patch the test; otherwise redeploy + rerun up to the cap."><input type="checkbox" id="ovAutoFix"${state.autoFix?' checked':''}> Auto-fix on failure</label> <input type="number" id="ovAutoFixMax" min="1" max="20" step="1" value="${state.autoFixMax||1}" style="width:60px"${state.autoFix?'':' disabled'}> <span class="muted small">attempts</span>`;
}

// Application version: top-bar input. Hydrates from localStorage (default "main"),
// persists on change, feeds every run / schedule call via currentAppVersion().
(function initAppVersion(){
  const input=el('appVersionInput');if(!input)return;
  try{const saved=localStorage.getItem('te.appVersion');if(saved)input.value=saved;else input.value=state.appVersion||'main';}catch{input.value=state.appVersion||'main';}
  state.appVersion=input.value;
  input.addEventListener('change',()=>{state.appVersion=input.value.trim()||'main';input.value=state.appVersion;try{localStorage.setItem('te.appVersion',state.appVersion);}catch{}});
})();
/** Fill the top-bar version datalist from facets the runs page already returns, so the user sees past versions used. */
function updateAppVersionDatalist(){
  const dl=document.getElementById('appVersionList');if(!dl)return;
  const facets=state.runsList&&state.runsList.facets;
  const versions=facets&&Array.isArray(facets.versions)?facets.versions.filter(Boolean):[];
  dl.innerHTML=['main',...versions].filter((v,i,a)=>a.indexOf(v)===i).map(v=>`<option value="${esc(v)}">`).join('');
}
el('appSelect').onchange=()=>switchApplication(el('appSelect').value);
el('globalSearch').oninput=debounce(e=>{
  state.search=e.target.value;state.rowLimit=ROWS;
  // Overview search is server-driven in lazy mode — kick a /ui/cases?q=
  // fetch so matching cases show up without iterating state.cases on the client.
  if(state.search&&state.view==='overview')overviewSearchDebounced();
  renderCurrentView();
},120);

// Scope-picker typeahead: re-wire the search input so each keystroke updates
// state.schedForm.caseText (or reportForm.caseText) and triggers the lookup.
document.addEventListener('input',e=>{
  const t=e.target;
  if(!t||!t.id)return;
  if(t.id.endsWith('CaseSearch')){
    const prefix=t.id.slice(0,-'CaseSearch'.length);
    const form=prefix==='sched'?state.schedForm:prefix==='report'?state.reportForm:null;
    if(form){form.caseText=t.value;scopeCaseLookup(String(t.value||'').trim().toLowerCase());}
  }
});
el('sideNav').addEventListener('click',e=>{
  const sec=e.target.closest('.nav-sec');
  if(sec){toggleNavSection(sec.dataset.sec);return;}
  const b=e.target.closest('.nav-item');if(!b)return;
  if(b.tagName==='A')return; // a real link (e.g. Defect log) — let the browser follow its href
  const v=b.dataset.view,id=b.dataset.id;
  location.hash=v==='type'?'#/type/'+encodeURIComponent(id):v==='sit'?'#/sit/'+encodeURIComponent(id):v==='sit-all'?'#/sit':v==='overview'?'#/overview':'#/'+v;
  el('sidebar').classList.remove('open');
});
const content=el('content');
content.addEventListener('click',e=>{
  const t=e.target;
  const act=t.closest('[data-action]');if(act){if(!act.disabled)handleAction(act.dataset.action,act);return;}
  const nav=t.closest('[data-nav]');if(nav){location.hash=nav.dataset.nav;return;}
  const rt=t.closest('.run-tile');if(rt){location.hash='#/run/'+encodeURIComponent(rt.dataset.run);return;}
  const tile=t.closest('[data-tile]');if(tile){toggleTile(tile.dataset.tile);return;}
  const cs=t.closest('[data-case]');if(cs){location.hash='#/case/'+encodeURIComponent(cs.dataset.case);return;}
  const run=t.closest('[data-run]');if(run&&!t.closest('a,button,input'))location.hash='#/run/'+encodeURIComponent(run.dataset.run);
});
content.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('[data-run]'))location.hash='#/run/'+encodeURIComponent(e.target.dataset.run);});
// Server-paged type view: fire a filtered reload while the user types, debounced.
const typeSearchDebounced=debounce(()=>{if(state.typePage){loadTypeCasesPage(true);}},200);
content.addEventListener('input',e=>{
  if(e.target.id==='schedWorkers'&&state.schedForm){
    state.schedForm.workersTouched=true;
    const hint=el('schedWorkersHint');
    if(hint?.dataset.capacity)hint.textContent=(e.target.value||'—')+' requested · '+hint.dataset.capacity;
  }
  if(e.target.matches('[data-action="type-search"]')&&state.typePage){
    state.typePage.search=e.target.value;
    typeSearchDebounced();
  }
});
content.addEventListener('change',e=>{
  if(e.target.id==='schedWorkers'&&state.schedForm)state.schedForm.workersTouched=true;
  if(e.target.id==='deployMode'){state.deployMode=e.target.value;renderCurrentView();return;}
  if(e.target.id==='ovEnvSelect'){switchEnvironment(e.target.value);return;}
  if(e.target.id==='ovVersionSelect'){
    const v=(e.target.value||'main').trim()||'main';
    state.appVersion=v;
    const hidden=el('appVersionInput');if(hidden)hidden.value=v;
    try{localStorage.setItem('te.appVersion',v);}catch{}
    return;
  }
  if(e.target.id==='ovAutoFix'){state.autoFix=!!e.target.checked;persistAutoFix();renderCurrentView();return;}
  if(e.target.id==='ovAutoFixMax'){const n=Number(e.target.value);if(Number.isFinite(n)&&n>=1&&n<=20){state.autoFixMax=Math.round(n);persistAutoFix();}return;}
  if(e.target.id==='cycleIterations'){const n=Math.max(1,Math.min(100,Number(e.target.value)||1));state.cycleIterations=n;e.target.value=String(n);return;}
  // Defect-log selection: individual tick + "select all" header checkbox.
  if(e.target.matches('[data-defect-pick]')){
    const id=e.target.dataset.defectPick;
    if(!state.defectLogSelected)state.defectLogSelected=new Set();
    if(e.target.checked)state.defectLogSelected.add(id);else state.defectLogSelected.delete(id);
    renderCurrentView();
    return;
  }
  if(e.target.id==='defectPickAll'){
    const on=e.target.checked;
    if(!state.defectLogSelected)state.defectLogSelected=new Set();
    if(on){for(const r of (state.defectLog?.rows||[]))state.defectLogSelected.add(r.id);}
    else{state.defectLogSelected.clear();}
    renderCurrentView();
    return;
  }
  if(e.target.closest('#infraPolicy')){readInfraPolicyForm();return;}
  const form=e.target.closest('[data-form]');
  if(form){
    if(form.dataset.form==='sched')readSchedForm();else readReportForm();
    // Text and date fields only sync to state; re-rendering on their blur would swallow the click that caused it.
    if(e.target.matches('input[type=radio],input[type=checkbox],select'))renderCurrentView();
    return;
  }
  if(e.target.matches('#runsEnvFilter,#runsStatusFilter,#runsTriggerFilter,#runsVersionFilter,#runsFromFilter,#runsToFilter')){applyRunFilters();return;}
  if(e.target.id==='timeoutPickAll'){
    const on=e.target.checked;for(const p of document.querySelectorAll('.timeoutPick'))p.checked=on;
    return;
  }
  if(e.target.id==='retentionPickAll'){
    const on=e.target.checked;for(const p of document.querySelectorAll('.retentionPick'))p.checked=on;
    return;
  }
  if(e.target.matches('select[data-action="runs-page-size"]')){
    const n=Number(e.target.value);
    if([25,50,75,100,200].includes(n)){state.runsPageSize=n;try{localStorage.setItem('te.runsPageSize',String(n));}catch{}loadRunsList(true);}
    return;
  }
  const typesel=e.target.closest('[data-typesel]');
  if(typesel){
    if(typesel.checked)state.selectedTypes.add(typesel.dataset.typesel);else state.selectedTypes.delete(typesel.dataset.typesel);
    renderCurrentView();
    return;
  }
  // Runs page: individual + select-all checkboxes.
  const runPick=e.target.closest('[data-run-pick]');
  if(runPick){
    state.runsSel=state.runsSel||new Set();
    if(runPick.checked)state.runsSel.add(runPick.dataset.runPick);else state.runsSel.delete(runPick.dataset.runPick);
    renderCurrentView();
    return;
  }
  const runAll=e.target.closest('[data-run-pickall]');
  if(runAll){
    state.runsSel=state.runsSel||new Set();
    const ids=(state.runsList.rows||[]).map(r=>r.id);
    if(runAll.checked)ids.forEach(id=>state.runsSel.add(id));else ids.forEach(id=>state.runsSel.delete(id));
    renderCurrentView();
    return;
  }
  const all=e.target.closest('[data-selall]');
  if(all){
    const ids=[...all.closest('table').querySelectorAll('[data-sel]')].map(cb=>cb.dataset.sel);
    if(all.checked)ids.forEach(id=>state.selected.add(id));else ids.forEach(id=>state.selected.delete(id));
    renderCurrentView();
    return;
  }
  const cb=e.target.closest('[data-sel]');if(!cb)return;
  if(cb.checked)state.selected.add(cb.dataset.sel);else state.selected.delete(cb.dataset.sel);
  content.querySelectorAll('[data-action="run-selected"]').forEach(b=>{b.disabled=!state.selected.size;b.textContent=runSelLabel();});
  content.querySelectorAll('[data-action="save-suite"]').forEach(b=>{b.disabled=!state.selected.size;b.textContent='Save selected as suite'+(state.selected.size?' ('+state.selected.size+')':'');});
});
content.addEventListener('toggle',e=>{const d=e.target;if(d.dataset&&d.dataset.keep){if(d.open)state.open.add(d.dataset.keep);else state.open.delete(d.dataset.keep);}},true);
window.addEventListener('hashchange',onRoute);
window.addEventListener('resize',debounce(drawCharts,150));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollLive();});
let tick=0;
setInterval(()=>{
  document.querySelectorAll('[data-elapsed]').forEach(n=>{n.textContent=dur(serverNow()-ms(n.dataset.elapsed));});
  if(++tick%5===0)document.querySelectorAll('[data-ago]').forEach(n=>{n.textContent=ago(n.dataset.ago);});
},1000);
(async function init(){
  try{state.headed=!!localStorage.getItem('te.headed');}catch{}
  try{const n=Number(localStorage.getItem('te.runsPageSize'));if([25,50,75,100,200].includes(n))state.runsPageSize=n;}catch{}
  el('headedCheck').checked=state.headed;
  parseHash();renderSideNav();renderCurrentView();       // skeleton paints before any data arrives
  loadHealth();setInterval(loadHealth,60000);
  // Boot path is lean: applications → catalog-counts (sidebar numbers) → lean
  // summary (envs + application metadata + suites). onRoute then fires the
  // per-view fetches the current route actually needs. Overview-stats and the
  // live poll kick off in the background without blocking the first paint.
  try{
    await loadApplications();
    await loadCatalogCounts();renderSideNav();renderCurrentView();
    await loadSummary();
    renderSideNav();renderCurrentView();
  }catch(e){banner('Failed to load: '+e.message);return;}
  renderBanner();onRoute();
  // Background: live poll + active deployment. These are needed by many views
  // (Overview, History, Run) but not by the first-paint chrome, so they run
  // after render() has already shown the UI.
  pollLive();
  loadActiveDeployment();
})();
