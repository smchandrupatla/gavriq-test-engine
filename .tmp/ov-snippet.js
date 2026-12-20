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
    if(b.share>=0.04)lab+=`<text class="lab" x="${x(i)}" y="${T+ph-bh-5}" text-anchor="middle">${ovN(b.cases)}</text>`;
    lab+=`<text x="${x(i)}" y="${H-B+16}" text-anchor="middle">${b.passes}</text>`;
    pts.push([x(i),y(b.at_least_share),b]);
    hit+=`<rect x="${x(i)-band/2}" y="${T}" width="${band}" height="${ph}" fill="transparent"><title>${esc(tip)}</title></rect>`;
  });
  const line=`<polyline fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" points="${pts.map(p=>p[0]+','+p[1]).join(' ')}"/>`+
    pts.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--gold)" stroke="var(--panel)" stroke-width="2"/>`).join('')+
    pts.filter(p=>[10,7,5].includes(p[2].passes)).map(p=>`<text class="lab" x="${p[0]}" y="${p[1]-9}" text-anchor="middle">${p[2].passes}+ : ${ovPct(p[2].at_least_share)}</text>`).join('');
  const svg=`<svg class="ov-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of cases by how many of their last 10 runs passed">${g}<line class="axis" x1="${L}" x2="${W-R}" y1="${T+ph}" y2="${T+ph}"/>${bars}${line}${lab}<text x="${L+pw/2}" y="${H-6}" text-anchor="middle">runs that passed, out of the case's last 10</text>${hit}</svg>`;
  const b10=h.buckets[0],b9=h.buckets[1];
  const stats=`<div class="ov-stats"><span><b>${ovN(b10.cases)}</b> passed all 10</span><span><b>${ovN(b10.cases+b9.cases)}</b> passed 9 or more (${ovPct(b9.at_least_share)})</span><span><b>${ovN(h.every_run_passed)}</b> passed every run they have had (${ovPct(h.every_run_passed/h.ran)})</span><span><b>${ovN(h.flaky)}</b> flaky: failed lately, passing now</span></div>`;
  const legend=`<div class="ov-legend"><span><i style="background:var(--viz-rate)"></i>cases with exactly this many passes</span><span><i class="ln" style="background:var(--gold)"></i>running total: this many or more</span></div>`;
  const note=`<div class="muted small">${ovN(h.fewer_than_10_runs)} of ${ovN(h.ran)} cases have fewer than 10 runs so far, so their count is of the runs they have (more runs are on the way). ${h.never_run?ovN(h.never_run)+' cases have not run at all and are not in the chart.':''}</div>`;
  const table=`<details class="ov-table"><summary>Show as table</summary><table><thead><tr><th>Passes in last 10 runs</th><th class="num">Cases</th><th class="num">Share</th><th class="num">This many or more</th></tr></thead><tbody>${h.buckets.map(b=>`<tr><td>${b.passes}</td><td class="num">${ovN(b.cases)}</td><td class="num">${ovPct(b.share)}</td><td class="num">${ovPct(b.at_least_share)}</td></tr>`).join('')}</tbody></table></details>`;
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
  const avgLine=`<line x1="${L}" x2="${W-R}" y1="${y(u.avg_utilisation)}" y2="${y(u.avg_utilisation)}" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="5 4"/><text class="lab" x="${W-R}" y="${y(u.avg_utilisation)-5}" text-anchor="end">average ${ovPct(u.avg_utilisation)}</text>`;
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
    ovCard('ov-pass-history','How many of the last 10 runs passed','Every case that has run, by the number of passes among its last 10 runs. Bars: share of cases with exactly that many. Line: share with that many or more.',ovPassHistoryHtml(d.pass_history))+
    ovCard('ov-fail-reasons','Why cases fail','The cause of the latest failure of each failing case, most common first.',ovReasonsHtml(d.failure_reasons))+
    ovCard('ov-worker-usage','How well the workers were used, last 24 hours','Every half hour: how much of the workers\' time had a test running. Gaps are time the workers had nothing to do, or work waited for room on the machine.',ovWorkerUsageHtml(d.worker_usage),true)+
    ovCard('ov-skipped','Skipped cases: what each is waiting for','A skipped case has no verdict. Re-running comes first; when it skips again, the reason it records is what is listed here.',ovSkippedHtml(d.skipped),true)+
  `</div>`;
}

