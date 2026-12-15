'use strict';
/**
 * Dashboard view (#/dashboard[/<application key>]) for the unified console.
 *
 * One screen per application: what the test cases are (by type), how they
 * stand on their latest run, how runs have gone recently, what fails most,
 * what is flaky, every suite with its last result, and the latest Quality
 * insights review with the daily job's next run. Everything comes from one
 * call, GET /api/v1/dashboard/applications/:key, which aggregates in SQL.
 *
 * Lazy-loaded by app.js (loadBundle) the first time #/dashboard opens; reads
 * app.js globals (state, el, esc, api, when, ago, plural, kpi, badge, secs,
 * skeletonHtml, Charts) at call time. The application picked here does not
 * change the console's selected application.
 */
const DB_SERIES=[['passing','Passed','var(--viz-pass)'],['failing','Failed','var(--viz-fail)'],['other','Skipped / blocked','var(--viz-other)'],['never_run','Never run','var(--viz-never)']];
const DB_HEALTH={passing:['chip-pass','✓','Passing'],failing:['chip-fail','✕','Failing'],mixed:['chip-warn','!','Some failing'],not_run:['','–','Not run']};
const DB_SUITE={passed:['chip-pass','✓','Passed'],failed:['chip-fail','✕','Failures'],partial:['chip-warn','!','Partly run'],not_run:['','–','Not run'],empty:['','–','No cases']};
const DB_VERDICT={good:['chip-pass','✓','Good'],watch:['chip-warn','!','Watch'],at_risk:['chip-warn','!','At risk'],critical:['chip-fail','✕','Critical']};
const DB_REFRESH_MS=60000;

function dbState(){return state.dash||(state.dash={app:null,days:14,data:null,loading:false,error:null,tab:'console',suitesAll:false,charts:{},timer:null,loadedFor:null});}
function dbChip(map,v){const c=map[v];return c?`<span class="chip ${c[0]}"><span aria-hidden="true">${c[1]}</span>${c[2]}</span>`:'';}
const dbPct=v=>v==null?'—':v+'%';
const dbDur=ms=>{if(ms==null)return '—';const s=Math.round(ms/1000);if(s<60)return s+'s';const m=Math.floor(s/60);if(m<60)return m+'m '+String(s%60).padStart(2,'0')+'s';return Math.floor(m/60)+'h '+String(m%60).padStart(2,'0')+'m';};
const dbDay=d=>new Date(d+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric'});
function dbAppKey(){const q=dbState();return q.app||state.appKey||(state.applications[0]&&state.applications[0].key)||'sand-bench';}

async function dbLoad(force){
  const q=dbState(),key=dbAppKey(),sig=key+'|'+q.days;
  if(q.loading)return;
  if(!force&&q.data&&q.loadedFor===sig)return;
  q.loading=true;clearTimeout(q.timer);
  if(state.view==='dashboard')renderDashboardView();
  try{
    const res=await api('/api/v1/dashboard/applications/'+encodeURIComponent(key)+'?days='+q.days);
    if(dbAppKey()!==key)return;
    q.data=res.data;q.error=null;q.loadedFor=sig;
  }catch(e){q.error=e.message;}
  finally{
    q.loading=false;
    // Keep the numbers current while the screen is open (a run may be in progress).
    if(state.view==='dashboard'){q.timer=setTimeout(()=>{if(state.view==='dashboard')dbLoad(true);},DB_REFRESH_MS);renderDashboardView();}
  }
}

// ---------------------------------------------------------------------------
// Fragments
// ---------------------------------------------------------------------------
function dbFigure(title,note,name,legend){
  const lg=legend?`<span class="legend">${legend.map(([,l,c])=>`<span><i style="background:${c}"></i>${esc(l)}</span>`).join('')}</span>`:(note?`<span class="muted small">${esc(note)}</span>`:'');
  return `<figure class="viz"><figcaption><span>${esc(title)}</span>${lg}</figcaption>${legend&&note?`<div class="muted small qi-note">${esc(note)}</div>`:''}<div class="chart qi-chart" data-dbchart="${name}"></div></figure>`;
}
function dbSameApp(){return dbAppKey()===state.appKey;}
function dbCaseLink(r){return `<a href="#/case/${esc(r.id)}">${esc(r.name||r.key)}</a><div class="key small">${esc(r.key)}</div>`;}
function dbTypeLabel(t){return dbSameApp()&&t.type!=='other'?`<a href="#/type/${esc(encodeURIComponent(t.type))}">${esc(t.label)}</a>`:esc(t.label);}
function dbMeter(t){const seg=(v,c)=>v?`<span class="seg ${c}" style="flex-grow:${v}"></span>`:'';return `<div class="meter" aria-hidden="true">${seg(t.passed,'pass')}${seg(t.failed,'fail')}${seg(t.other,'other')}${seg(t.not_run,'never')}</div>`;}

function dbKpis(d){
  const k=d.kpis,lr=k.last_run;
  const lifecycle=[`${k.active_cases} active`,k.draft_cases?`${k.draft_cases} draft`:'',k.suspended_cases?`${k.suspended_cases} suspended`:'',k.archived_cases?`${k.archived_cases} archived`:''].filter(Boolean).join(' · ');
  const autoPct=k.active_cases?Math.round(k.automated_cases/k.active_cases*100):0;
  const st=d.stability||{window:10,stable:0,flaky:0,stabilising:0,confirmed:0};
  return '<div class="kpi-grid">'+
    kpi('Test cases',k.total_cases,esc(lifecycle))+
    kpi('Automated',k.automated_cases,`${autoPct}% of active · ${k.manual_cases} manual`)+
    kpi('Latest pass rate',dbPct(k.latest_pass_rate),`${k.passing_cases} passing · ${k.failing_cases} failing`,k.latest_pass_rate==null?'':k.latest_pass_rate>=95?'green':k.latest_pass_rate<70?'red':'amber')+
    kpi('Never run',k.never_run_cases,'active cases with no result yet',k.never_run_cases?'amber':'')+
    kpi('Stable test cases',st.stable,`passed each of their last ${st.window} runs · ${st.stabilising} still building the streak (${st.confirmed} past 5 in a row)`,st.stable?'green':'')+
    kpi('Flaky test cases',st.flaky,`failed at least once in their last ${st.window} runs, and passed at least once`,st.flaky?'amber':'')+
    kpi('Runs, last 24 hours',k.runs_last_24h,`${k.results_last_24h} case results${k.runs_in_progress?` · ${k.runs_in_progress} running now`:''}`,k.runs_in_progress?'blue':'')+
    kpi('Runs, last 7 days',k.runs_last_7d,`${k.results_last_7d} results · ${dbPct(k.pass_rate_last_7d)} passed`)+
    kpi('Last run',lr?`<a href="#/run/${esc(lr.id)}">${badge(lr.status)}</a>`:'—',lr?`${esc(lr.name)}<br>${esc(when(lr.created_at))} · ${esc(ago(lr.created_at))}`:'no run recorded')+
  '</div>';
}

function dbLatest(d){
  const s=d.latest_status,t=s.passed+s.failed+s.other+s.not_run;
  const pct=v=>t?Math.round(v/t*100)+'%':'0%';
  return `<div class="card"><div class="card-head"><h2>Where every active case stands</h2><span class="muted small">latest result of each case, on any environment</span></div>
    <div class="hp-body">${dbMeter(s)}
      <div class="db-legend">${[['passed','Passed',s.passed,'var(--viz-pass)'],['failed','Failed',s.failed,'var(--viz-fail)'],['other','Skipped / blocked / cancelled',s.other,'var(--viz-other)'],['not_run','Never run',s.not_run,'var(--viz-never)']].map(([,l,v,c])=>`<span><i style="background:${c}"></i><b>${v}</b> ${esc(l)} <span class="muted small">${pct(v)}</span></span>`).join('')}</div></div></div>`;
}

function dbTypes(d,q){
  const rows=q.tab==='stored'?d.by_test_type:d.by_type.length?d.by_type:d.by_test_type;
  const tabs=`<div class="tabs qi-tabs"><button class="tab-btn${q.tab!=='stored'?' active':''}" data-dash-act="tab" data-tab="console">By test type (as in the menu)</button><button class="tab-btn${q.tab==='stored'?' active':''}" data-dash-act="tab" data-tab="stored">By recorded kind</button></div>`;
  const shown=rows.slice(0,12),rest=rows.slice(12);
  const chartRows=shown.map(t=>({label:t.label,values:{passing:t.passed,failing:t.failed,other:t.other,never_run:t.not_run}}));
  if(rest.length)chartRows.push({label:`${rest.length} other types`,values:rest.reduce((a,t)=>({passing:a.passing+t.passed,failing:a.failing+t.failed,other:a.other+t.other,never_run:a.never_run+t.not_run}),{passing:0,failing:0,other:0,never_run:0})});
  q.charts.types={type:'hbars',data:chartRows,opts:{series:DB_SERIES}};
  const body=rows.map(t=>`<tr><td>${dbTypeLabel(t)}${t.samples&&t.samples.length?`<div class="muted small">e.g. ${t.samples.map(esc).join(' · ')}</div>`:''}</td><td class="num">${t.total}</td><td class="num">${t.automated}</td><td class="num">${t.passed}</td><td class="num">${t.failed}</td><td class="num">${t.other}</td><td class="num">${t.not_run}</td><td class="num">${dbPct(t.pass_rate)}</td><td>${dbChip(DB_HEALTH,t.health)}</td><td class="muted small nowrap">${t.last_result_at?esc(ago(t.last_result_at)):'—'}</td></tr>`).join('');
  return `<div class="group-head"><h2>What the test cases are</h2><span class="muted small">${rows.length} types · latest result of each active case</span></div>
    <div class="card">${tabs}<div class="hp-body">${rows.length?dbFigure('Latest result by test type',null,'types',DB_SERIES):''}</div>
    <div class="table-wrap"><table><thead><tr><th>Type</th><th class="num">Cases</th><th class="num">Automated</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Skipped</th><th class="num">Never run</th><th class="num">Pass rate</th><th>State</th><th>Last result</th></tr></thead><tbody>${body||'<tr><td colspan="10" class="empty">No active test cases.</td></tr>'}</tbody></table></div></div>`;
}

function dbTrend(d,q){
  const trend=d.trend.map(t=>({id:t.day,key:plural(t.runs,'run'),created_at:t.day+'T12:00:00Z',passed:t.passed,failed:t.failed,other:t.other}));
  const title=r=>dbDay(r.id)+' · '+r.key;
  q.charts.daily={type:'stacked',data:trend,opts:{title}};
  q.charts.rate={type:'rate',data:trend.map(t=>({...t,other:0})),opts:{title,noun:'verdicts passed'}};
  const days=[7,14,30,90].map(n=>`<option value="${n}"${q.days===n?' selected':''}>last ${n} days</option>`).join('');
  return `<div class="group-head"><h2>How runs have gone</h2><span class="muted small"><label for="dbDays" class="sr-only">Window</label><select id="dbDays">${days}</select> · days in ${esc(d.time_zone)}</span></div>
    ${trend.length?`<div class="hp-charts">${dbFigure('Case results per day',null,'daily',[['passed','Passed','var(--viz-pass)'],['failed','Failed','var(--viz-fail)'],['other','Other','var(--viz-other)']])}${dbFigure('Pass rate per day','passed ÷ (passed + failed)','rate')}</div>`:`<div class="card empty">No case results in the last ${q.days} days.</div>`}`;
}

function dbRuns(d){
  const rows=d.recent_runs.map(r=>`<tr class="clickable" data-dash-nav="#/run/${esc(r.id)}"><td><a href="#/run/${esc(r.id)}">${esc(r.name||r.key)}</a><div class="key small">${esc(r.key||'')}</div></td><td>${badge(r.status)}</td><td class="num">${r.passed}</td><td class="num">${r.failed}</td><td class="num">${r.skipped}</td><td class="num">${r.done}/${Math.max(r.planned,r.done)}</td><td class="num">${esc(dbDur(r.duration_ms))}</td><td class="muted small">${esc(r.environment_name||r.environment_key||'—')}</td><td class="muted small">${esc(r.triggered_by)}</td><td class="muted small nowrap">${esc(when(r.created_at))}</td></tr>`).join('');
  return `<div class="card"><div class="card-head"><h2>Recent runs</h2>${dbSameApp()?'<a class="btn" href="#/runs-all">All runs →</a>':''}</div>
    ${rows?`<div class="table-wrap"><table><thead><tr><th>Run</th><th>Status</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Skipped</th><th class="num">Done</th><th class="num">Duration</th><th>Environment</th><th>Triggered by</th><th>Started</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<div class="empty">No runs recorded for this application yet.</div>'}</div>`;
}

function dbProblems(d){
  const fail=d.top_failing.map(r=>`<tr><td>${dbCaseLink(r)}${r.last_message?`<div class="muted small db-msg">${esc(r.last_message)}</div>`:''}</td><td class="num">${r.failures} / ${r.runs}</td><td>${badge(r.latest_status)}</td><td class="muted small nowrap">${esc(ago(r.last_failed_at))}</td></tr>`).join('');
  const flaky=d.flaky.cases.map(r=>`<tr><td>${dbCaseLink(r)}</td><td class="num">${r.flips}</td><td class="num">${r.passed}</td><td class="num">${r.failed}</td><td class="num">${dbPct(r.pass_rate)}</td></tr>`).join('');
  return `<div class="qi-two"><div class="card"><div class="card-head"><h2>Failing most often</h2><span class="muted small">last ${d.window_days} days</span></div>
      ${fail?`<div class="table-wrap"><table><thead><tr><th>Test case</th><th class="num">Failed / runs</th><th>Latest</th><th>Last failed</th></tr></thead><tbody>${fail}</tbody></table></div>`:'<div class="empty">Nothing failed in the window.</div>'}</div>
    <div class="card"><div class="card-head"><h2>Flaky cases</h2><span class="muted small">${d.flaky.total?`${plural(d.flaky.total,'case')} switched between pass and fail at least twice on one environment`:'pass and fail on the same environment'}</span></div>
      ${flaky?`<div class="table-wrap"><table><thead><tr><th>Test case</th><th class="num">Switches</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Pass rate</th></tr></thead><tbody>${flaky}</tbody></table></div>`:'<div class="empty">No flaky cases in the window.</div>'}</div></div>`;
}

function dbSuites(d,q){
  const order={failed:0,partial:1,passed:2,not_run:3,empty:4};
  const all=d.suites.slice().sort((a,b)=>order[a.result]-order[b.result]||b.failed-a.failed||a.name.localeCompare(b.name));
  const rows=q.suitesAll?all:all.slice(0,20);
  const slow=d.suites.filter(s=>s.latest_duration_ms).sort((a,b)=>b.latest_duration_ms-a.latest_duration_ms)[0];
  const suiteHref=s=>dbSameApp()?'#/test-suites/'+encodeURIComponent(s.id):null;
  const body=rows.map(s=>{const href=suiteHref(s);return `<tr><td>${href?`<a href="${esc(href)}">${esc(s.name)}</a>`:esc(s.name)}<div class="key small">${esc(s.key)}${s.suite_type?' · '+esc(s.suite_type):''}</div></td><td class="num">${s.cases}</td><td class="num">${s.passed}</td><td class="num">${s.failed}</td><td class="num">${s.not_run}</td><td class="num">${dbPct(s.pass_rate)}</td><td>${dbChip(DB_SUITE,s.result)}</td><td class="num">${esc(dbDur(s.latest_duration_ms))}</td><td class="muted small nowrap">${s.last_result_at?esc(ago(s.last_result_at)):'—'}</td></tr>`;}).join('');
  return `<div class="card"><div class="card-head"><h2>Suites</h2><span class="muted small">${plural(d.suites.length,'suite')}${slow?` · longest: ${esc(slow.name)} (${esc(dbDur(slow.latest_duration_ms))} of case time)`:''}</span></div>
    ${body?`<div class="table-wrap"><table><thead><tr><th>Suite</th><th class="num">Cases</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Never run</th><th class="num">Pass rate</th><th>Last result</th><th class="num">Case time</th><th>Updated</th></tr></thead><tbody>${body}</tbody></table></div>`:'<div class="empty">No suites.</div>'}
    ${all.length>20?`<div class="more"><button class="btn" data-dash-act="suites">${q.suitesAll?'Show the first 20':'Show all '+all.length+' suites'}</button><span class="muted small">failing suites first</span></div>`:''}</div>`;
}

function dbInsights(d){
  const i=d.insights,j=d.daily_insights;
  const job=j?(j.enabled
      ?`Daily review at <b>${esc(j.time_of_day)}</b> (${esc(j.timezone)}) · next ${j.next_run_at?esc(when(j.next_run_at)):'—'}${j.last_run_at?` · last ${esc(ago(j.last_run_at))}: ${esc(String(j.last_outcome||'').replace(/_/g,' '))}`:''}${j.ticker_running===false?' · <span class="qi-warn">the daily job is not running on this engine</span>':''}`
      :'The daily review is paused.'):'';
  const link=dbSameApp()?'<a class="btn" href="#/insights">Open Quality insights →</a>':'';
  if(!i)return `<div class="card"><div class="card-head"><h2>Quality insights</h2>${link}</div><div class="hp-body"><p>No review has been written for this application yet.</p><p class="muted small">${job}</p></div></div>`;
  const findings=i.findings.map(f=>`<li class="qi-finding"><div class="qi-finding-head"><span class="chip ${f.severity==='critical'||f.severity==='high'?'chip-fail':f.severity==='medium'?'chip-warn':''}">${esc(f.severity)}</span><b>${esc(f.title)}</b></div>${f.recommendation?`<p class="qi-rec"><span class="muted small">Recommendation</span> ${esc(f.recommendation)}</p>`:''}</li>`).join('');
  const sugg=i.suggestions.map(x=>`<li><b>${esc(x.title)}</b> <span class="tag">${esc(x.priority)}</span> <span class="tag" title="Effort">effort ${esc(x.effort)}</span><p>${esc(x.detail)}</p></li>`).join('');
  return `<div class="card"><div class="card-head"><div><h2>Quality insights ${dbChip(DB_VERDICT,i.verdict)}</h2><div class="muted small">Version ${i.version} · ${esc(when(i.completed_at||i.created_at))} · by ${esc(i.analyst||'—')}${i.model?' ('+esc(i.model)+')':''}${i.trigger_source==='daily'?' · daily review':''}</div></div>${link}</div>
    <div class="hp-body"><h3 class="qi-headline">${esc(i.headline||'')}</h3>
      <div class="qi-two"><div><div class="dlg-h">Top findings${i.findings_total>i.findings.length?` (${i.findings.length} of ${i.findings_total})`:''}</div>${findings?`<ol class="qi-findings">${findings}</ol>`:'<p class="muted">No findings.</p>'}</div>
      <div><div class="dlg-h">Recommendations</div>${sugg?`<ol class="qi-suggest">${sugg}</ol>`:'<p class="muted">No recommendations.</p>'}</div></div>
      <p class="muted small">${job}</p></div></div>`;
}

function dbHtml(q){
  const apps=state.applications||[],key=dbAppKey();
  const sel=`<label class="sr-only" for="dbApp">Application</label><select id="dbApp" aria-label="Application">${apps.map(a=>`<option value="${esc(a.key)}"${a.key===key?' selected':''}>${esc(a.name||a.key)}</option>`).join('')}</select>`;
  const refresh=`<button class="btn" data-dash-act="refresh"${q.loading?' disabled':''}>${q.loading?'Refreshing…':'↻ Refresh'}</button>`;
  const d=q.data&&q.loadedFor===key+'|'+q.days?q.data:null;
  const head=`<div class="group-head first"><div><h2>${esc(d?d.application.name:key)} · dashboard</h2><div class="muted small">${d?`updated ${esc(when(d.generated_at))}`:''}</div></div><div class="hp-actions">${sel}${refresh}</div></div>`;
  if(q.error&&!d)return head+`<div class="card empty">Could not load the dashboard: ${esc(q.error)} <button class="btn" data-dash-act="refresh">Retry</button></div>`;
  if(!d)return head+skeletonHtml();
  q.charts={};
  return head+(q.error?`<div class="card qi-notice"><div class="hp-body">Could not refresh: ${esc(q.error)}</div></div>`:'')+
    `<p class="db-headline">${esc(d.headline)}</p>`+
    dbKpis(d)+dbLatest(d)+dbInsights(d)+dbTypes(d,q)+dbTrend(d,q)+dbRuns(d)+dbProblems(d)+dbSuites(d,q);
}

function dbDraw(){
  const q=dbState();
  document.querySelectorAll('#content [data-dbchart]').forEach(host=>{const c=q.charts[host.dataset.dbchart];if(c&&c.data.length)Charts[c.type](host,c.data,c.opts);});
}
function dbStyles(){
  if(document.getElementById('dbStyles'))return;
  const s=document.createElement('style');s.id='dbStyles';
  s.textContent='.db-headline{margin:0 0 16px;max-width:90ch;color:var(--text)}.db-legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:10px;font-size:13px}.db-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}.db-msg{max-width:60ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
  document.head.appendChild(s);
}

function renderDashboardView(){
  el('viewTitle').textContent='Dashboard';
  dbStyles();
  const q=dbState();
  q.app=state.dashApp||null;
  if(!q.loading&&(!q.data||q.loadedFor!==dbAppKey()+'|'+q.days))dbLoad();
  const sig=JSON.stringify([dbAppKey(),q.days,q.loading,q.error,q.tab,q.suitesAll,q.data&&q.data.generated_at,(state.applications||[]).length,state.appKey]);
  const host=el('content'),cur=host.firstElementChild;
  if(cur&&cur.dataset.dash===sig)return;
  const wrap=document.createElement('div');
  wrap.dataset.dash=sig;
  wrap.innerHTML=dbHtml(q);
  host.replaceChildren(wrap);
  dbDraw();
}
(function(){
  const host=document.getElementById('content');
  host.addEventListener('click',e=>{
    if(state.view!=='dashboard')return;
    const n=e.target.closest('[data-dash-act]');
    const q=dbState();
    if(n&&!n.disabled){
      const act=n.dataset.dashAct;
      if(act==='refresh')dbLoad(true);
      else if(act==='tab'){q.tab=n.dataset.tab;renderDashboardView();}
      else if(act==='suites'){q.suitesAll=!q.suitesAll;renderDashboardView();}
      return;
    }
    const row=e.target.closest('[data-dash-nav]');
    if(row&&!e.target.closest('a,button'))location.hash=row.dataset.dashNav;
  });
  host.addEventListener('change',e=>{
    if(state.view!=='dashboard')return;
    const q=dbState();
    if(e.target.id==='dbApp'){q.app=e.target.value;state.dashApp=q.app;history.replaceState(null,'','#/dashboard/'+encodeURIComponent(q.app));dbLoad(true);}
    else if(e.target.id==='dbDays'){q.days=Number(e.target.value)||14;dbLoad(true);}
  });
  let t;window.addEventListener('resize',()=>{clearTimeout(t);t=setTimeout(()=>{if(state.view==='dashboard')dbDraw();},150);});
})();
