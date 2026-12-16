/** Read-only post-deploy smoke check. No test jobs, model requests or publications. */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function readiness(env=process.env,request=fetch) {
  const engine=new URL(env.TEST_ENGINE_API||'http://127.0.0.1:8797');
  const application=env.TEST_ENGINE_APPLICATION||'sand-bench';
  const minimum=Number(env.GPW_MIN_WORKERS||1);
  if (!Number.isSafeInteger(minimum)||minimum<1) throw Error('GPW_MIN_WORKERS must be a positive integer');
  const token=env.GPW_REVIEW_TOKEN;
  if (token&&engine.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(engine.hostname)) throw Error('Review token requires HTTPS');
  async function get(path,base=engine) {
    const res=await request(new URL(path,base),{redirect:'error',signal:AbortSignal.timeout(20000),
      headers:base===engine&&token?{authorization:'Bearer '+token}:{}});
    if (!res.ok) throw Error('Readiness endpoint '+path.split('?')[0]+' returned HTTP '+res.status);
    return res.json();
  }
  const name=encodeURIComponent(application);
  const {data:context}=await get('/api/v1/gpw/context/'+name);
  if (!context?.ready||context.application!==application) throw Error('Application guidance unavailable');
  const {data:live}=await get('/api/v1/ui/live?application_key='+name+'&limit=1');
  const {data:team}=await get('/api/v1/gpw/missions?application='+name);
  const online=live.workers.filter(w=>w.gpw&&['online','busy'].includes(w.status));
  const issues=[];
  if (context.revision!==live.gpw_context?.revision) issues.push('Guidance changed during verification');
  if (context.roles?.length!==6) issues.push('Expected six delivery roles');
  if (!team.environments?.length) issues.push('No active application environment');
  if (online.length<minimum) issues.push('Too few live GPWs');
  let portal='unchecked';
  if (env.GPW_APP_ASSIST_URL) {
    const {engine:overview}=await get('/appassist/overview',new URL(env.GPW_APP_ASSIST_URL));
    const expected=new URL('/assist/'+name+'/#workers',engine);
    const connected=overview?.configured&&overview.workersUrl===expected.href&&
      Number.isInteger(overview.summary?.workersOnline)&&overview.summary.workersOnline>=minimum;
    portal=connected?'connected':'unavailable';
    if (!connected) issues.push('Check the App Assistant pool and scoped link');
  }
  return {ready:!issues.length,application,revision:context.revision,sources:context.sources.length,
    online:online.length,environments:team.environments.map(e=>e.key),portal,issues};
}
if (process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const result=await readiness();
    console.log(JSON.stringify(result,null,2));
    if (!result.ready) process.exitCode=1;
  } catch (err) {
    console.error('GPW readiness failed',err.message);
    process.exitCode=1;
  }
}
