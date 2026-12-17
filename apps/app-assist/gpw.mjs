/**
 * Server-side App Assist client. Takes engineCall and engineSettings() from
 * App Assist's overview.mjs so the portal owns identity and endpoint settings.
 */
export function gpwClient(settings, engineCall) {
  const application = settings.application;
  async function call(method, path, body) {
    const result = await engineCall(settings, method, '/api/v1/' + path, body);
    if (!result.ok) throw new Error('GPW request failed (' + result.error + ')');
    return result.data;
  }
  const task = (kind, environment, scope, requested_workers, reason) =>
    call('POST', 'gpw/tasks', { application, environment, scope, requested_workers, reason, kind });
  async function report(id) {
    const data = await call('GET', 'gpw/runs/' + encodeURIComponent(id));
    if (data.application !== application) throw new Error('Run belongs to another application');
    return { ...data, url: settings.publicUrl + '/#/run/' + encodeURIComponent(id),
      briefing_url: settings.publicUrl + '/catalog/gpw.html?run=' + encodeURIComponent(id) };
  }
  return {
    plan: (env, scope, workers) => task('qa.plan', env, scope, workers),
    run: (env, scope, workers, reason) => task('qa.run', env, scope, workers, reason),
    report,
    issues: (before='') => call('GET','gpw/issues/'+encodeURIComponent(application)+'?before='+encodeURIComponent(before)),
    deliveries: () => call('GET','gpw/missions?application='+encodeURIComponent(application)),
    deliver: (objective,environment,case_keys,requested_workers=1,monitor_minutes) =>
      call('POST','gpw/missions',{application,objective,environment,case_keys,requested_workers,monitor_minutes}),
    async delivery(id) {
      const data=await call('GET','gpw/missions/'+encodeURIComponent(id));
      if (data.application!==application) throw new Error('Delivery belongs to another application');
      return data;
    },
    control: (id,action) => call('POST','gpw/missions/'+encodeURIComponent(id)+'/control',{application,action}),
    context: () => call('GET','gpw/context/'+encodeURIComponent(application)),
    assign: (role,objective) => call('POST','gpw/assignments',{application,role,objective}),
    async assignment(id) {
      const data=await call('GET','gpw/assignments/'+encodeURIComponent(id));
      if (data.application!==application) throw new Error('Assignment belongs to another application');
      return data;
    },
    async investigate(id) {
      await report(id);
      return call('POST', 'gpw/runs/' + encodeURIComponent(id) + '/review', {});
    },
    async diagnose(id, resultId) {
      const r = await report(id);
      if (!r.items.some(item => item.result_id === resultId)) throw new Error('Unknown result');
      return engineCall({ ...settings,timeoutMs:30000 }, 'POST',
        '/api/v1/gpw/results/' + encodeURIComponent(resultId) + '/diagnose', {}).then(response=>{
          if (!response.ok) throw new Error('GPW diagnosis failed ('+response.error+')');
          return response.data;
        });
    },
    async propose(id, resultId) {
      const r = await report(id);
      if (!r.items.some(item => item.result_id === resultId)) throw new Error('Unknown result');
      return call('POST', 'gpw/results/' + encodeURIComponent(resultId) + '/propose', {});
    },
    live: () => call('GET','ui/live?application_key=' + encodeURIComponent(application)),
    insights: () => call('GET','insights?application_key=' + encodeURIComponent(application)),
    research: (window_days = 7) => call('POST','insights',{application_key:application,window_days,gpw:true}),
    async schedule(name,environment,scope,trigger) {
      const plan=await task('qa.plan',environment,scope);
      if (!plan.total_cases) throw new Error('No runnable cases in this scope');
      const when=trigger.event ? {event_trigger:trigger.event} : {cron_expression:trigger.cron};
      return call('POST','schedules',{name,application,environment,scope:{...scope,gpw:true},...when});
    },
    async verify(id) {
      const previous=await report(id);
      const case_keys=[...new Set(previous.items.filter(i=>['failed','error','timed_out'].includes(i.status)).map(i=>i.case_key))];
      if (!case_keys.length) throw new Error('No failed cases to verify');
      return task('qa.run',previous.environment_id,{case_keys},undefined,'Verify failures from '+id);
    },
  };
}
