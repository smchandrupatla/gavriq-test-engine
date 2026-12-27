/** Server-owned application profiles. A task can name an application, never
 * a repository path, permissions, or a replacement set of rules. */
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { searchTerms, type Source } from '../../worker/src/gpw-roles.js';

const actions = z.enum(['brief','plan','run','review','schedule','research','diagnose','publish','propose','apply','model','deploy','coordinate','draft','source_model','apply_source']);
export type Action = z.infer<typeof actions>;
const label = z.string().trim().min(1).max(500);
const profile = z.strictObject({
  root:label,
  documents:z.object({rules:label,playbook:label,charter:label,business:label,features:label,quality:label,regulations:label}).catchall(label),
  code:z.array(label).min(1).max(100),
  discover:z.array(label).max(12).default([]),
  checks:z.record(z.string(),z.array(label).min(1)),
  authority_sha256:z.record(z.string(),z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  guidance:z.array(label).min(1).max(20),
  actions:z.array(actions),
  history_limit:z.number().int().min(0).max(12),
  require_evidence:z.boolean(),
});
export type Context = {
  application:string; revision:string;
  /** Governing documents and profile only. An ordinary run is held to this, so fixing application code does not stop it. */
  rules_revision:string; actions:Action[]; guidance:string[]; sources:Source[];
  history_limit:number; require_evidence:boolean;
};
export type Decision = {ok:true;context:Context} | {ok:false;error:string;code:'gpw_policy_blocked'};
export function blocked(error:string): Extract<Decision,{ok:false}> {
  return {ok:false,code:'gpw_policy_blocked',error};
}
const sha = (s:string) => createHash('sha256').update(s).digest('hex');
const defaultFile = fileURLToPath(new URL('../../../config/gpw.json',import.meta.url));
/** Where an application's checkout is: GPW_<KEY>_ROOT (GPW_SAND_BENCH_ROOT, GPW_GAVRIQ_SFS_ENTERPRISE_ROOT …), else its profile's root. */
export function rootVariable(application:string) {
  return 'GPW_'+application.toUpperCase().replace(/[^A-Z0-9]+/g,'_')+'_ROOT';
}
/** False only when the profile file can be read and does not name the application: no rules were ever agreed for it, so
 * there are none to check before an ordinary run. An unreadable file answers true, and the caller's own check refuses. */
export async function isOnboarded(application:string) {
  try { return Object.hasOwn(JSON.parse(await readFile(resolve(process.env.GPW_PROFILE_FILE || defaultFile),'utf8')),application); }
  catch { return true; }
}
const cached = new Map<string,{stamp:string;text:string;sha256:string}>();

/** Local implementation tool only. Request bodies cannot select a worktree. */
export async function repositoryRoot(application:string) {
  const file=resolve(process.env.GPW_PROFILE_FILE || defaultFile);
  const cfg=profile.parse(JSON.parse(await readFile(file,'utf8'))[application]);
  return realpath(resolve(dirname(file),process.env[rootVariable(application)] || cfg.root));
}

/** Resolve links before checking containment. Reuse unchanged bytes across
 * workers but check the filesystem again at every authorization boundary. */
async function readSource(root:string,kind:string,path:string): Promise<Source> {
  if (isAbsolute(path) || !(kind==='code' ? /\.[cm]?[jt]sx?$/ : /\.md$/i).test(path)) throw Error();
  const absolute = await realpath(resolve(root,path));
  const rel = relative(root,absolute);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error();
  const info = await stat(absolute,{bigint:true});
  if (!info.isFile() || info.size>2_000_000n) throw Error();
  const stamp = [info.ino,info.size,info.mtimeNs,info.ctimeNs].join('/');
  let entry = cached.get(absolute);
  if (!entry || entry.stamp!==stamp) {
    const text = (await readFile(absolute,'utf8')).replace(/\r\n/g,'\n');
    if (!text.trim() || text.includes('\0')) throw Error();
    entry = {stamp,text,sha256:sha(text)};
    if (cached.size>=512) cached.clear();
    cached.set(absolute,entry);
  }
  return {kind,path,text:entry.text,sha256:entry.sha256};
}

/** Expand a brief to new modules which match the assignment. Directory
 * boundaries come exclusively from the operator's application profile. */
async function discoverCode(root:string,dirs:string[],objective:string) {
  const terms=searchTerms(objective);
  if (!terms.length) return [];
  const candidates=await Promise.all(dirs.map(async dir=>{
    const base=await realpath(resolve(root,dir));
    const rel=relative(root,base);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error();
    const files=await readdir(base,{withFileTypes:true});
    return files.flatMap(file=>{
      if (!file.isFile() || !/^[\w.-]+\.[cm]?[jt]sx?$/.test(file.name) || /\.d\.ts$|\.min\.js$/i.test(file.name)) return [];
      const words=searchTerms(file.name);
      const score=terms.filter(t=>words.includes(t)).length;
      return score ? [{path:dir+'/'+file.name,score}] : [];
    });
  }));
  return candidates.flat().sort((a,b)=>b.score-a.score || a.path.localeCompare(b.path)).slice(0,10).map(x=>x.path);
}

/** Read the application-specific authorities and implementation together.
 * A missing source or changed standing rule cannot fall back to a different
 * application, a prior snapshot, or instructions in a task description. */
async function readProfile(application:string,objective:string):Promise<Decision> {
  if (!application) return blocked('GPW could not establish the application.');
  try {
    const file = resolve(process.env.GPW_PROFILE_FILE || defaultFile);
    const profiles = JSON.parse(await readFile(file,'utf8'));
    if (!Object.hasOwn(profiles,application)) return blocked('No GPW repository profile for '+application+'.');
    const p = profile.safeParse(profiles[application]);
    if (!p.success) return blocked('Incomplete GPW profile for '+application+' at '+p.error.issues[0]?.path.join('.')+'.');
    const cfg = p.data;
    const wanted = resolve(dirname(file),process.env[rootVariable(application)] || cfg.root);
    let root:string;
    try { root = await realpath(wanted); }
    catch { return blocked('Unavailable GPW source: the engine cannot read the '+application+' checkout. Set '+rootVariable(application)+' to its folder and restart the engine.'); }
    const paths=[...new Set([...cfg.code,...await discoverCode(root,cfg.discover,objective)])];
    const files = [...Object.entries(cfg.documents),...paths.map(path=>['code',path] as const)];
    const sources = await Promise.all(files.map(async ([kind,path])=>{
      try { return await readSource(root,kind!,path!); }
      catch { throw new Error('Unavailable GPW source '+kind+' for '+application+'. Check that '+rootVariable(application)+' points at its checkout and restart the engine.'); }
    }));
    // A contradictory rule can preserve every old search phrase. Check complete
    // governing documents against a separately maintained local baseline.
    // Business/features and source evolve with each new assessment.
    const builtIn=resolve(file)===resolve(defaultFile);
    const pins=builtIn ? JSON.parse(await readFile(resolve(dirname(file),'gpw-authorities.json'),'utf8'))[application]
      : cfg.authority_sha256;
    if (builtIn||pins) {
      for (const source of sources.filter(s=>!['business','features','code'].includes(s.kind))) {
        if (pins?.[source.kind]!==source.sha256) return blocked('Review changed '+source.kind+' authority for '+application+' in '+source.path+'.');
      }
      if (Object.keys(pins).some(kind=>!sources.some(s=>s.kind===kind))) return blocked('A governing source was removed for '+application+'.');
    }
    for (const [kind,checks] of Object.entries(cfg.checks)) {
      const source = sources.find(s=>s.kind===kind);
      if (!source || !checks.every(c=>source.text.includes(c))) return blocked('Review changed '+kind+' requirements for '+application+'.');
    }
    const version = sha(JSON.stringify([application,cfg,sources.map(s=>[s.path,s.sha256])]));
    const rules = sha(JSON.stringify(['rules',application,cfg,sources.filter(s=>!['business','features','code'].includes(s.kind)).map(s=>[s.path,s.sha256])]));
    return {ok:true,context:{application,revision:version,rules_revision:rules,sources,actions:cfg.actions,guidance:cfg.guidance,
      history_limit:cfg.history_limit,require_evidence:cfg.require_evidence}};
  } catch (err) {
    const message = (err as Error).message;
    return blocked(message.startsWith('Unavailable GPW source ')?message:'Cannot read the GPW repository profile for '+application+'.');
  }
}

// Coalesce bursts of worker heartbeats on slow filesystem mounts. A request
// arriving during a read joins the NEXT read, never the one already in flight.
const pending=new Map<string,Promise<Decision>>();
const reading=new Map<string,Promise<Decision>>();
export async function authorize(application:string,action:Action,revision?:string|null,objective=''):Promise<Decision> {
  const key=JSON.stringify([process.env.GPW_PROFILE_FILE,process.env[rootVariable(application)],application,objective]);
  let next=pending.get(key);
  if (!next) {
    const prior=reading.get(key);
    next=(async()=>{
      await prior;
      pending.delete(key);
      const snapshot=readProfile(application,objective);
      reading.set(key,snapshot);
      try { return await snapshot; }
      finally { if (reading.get(key)===snapshot) reading.delete(key); }
    })();
    pending.set(key,next);
  }
  return permits(await next,application,action,revision);
}

/** The checks authorize() makes on what it read: the revision a task was planned under, and the action. No file is read. */
export function permits(result:Decision,application:string,action:Action,revision?:string|null):Decision {
  if (!result.ok) return result;
  const ctx=result.context;
  if (revision!==undefined && revision!==ctx.revision && !(action==='run' && revision===ctx.rules_revision)) return blocked('Application guidance or code changed. Refresh the GPW assessment.');
  if (!ctx.actions.includes(action)) return blocked('GPW '+action+' is not authorized for '+application+'.');
  if (['diagnose','propose'].includes(action) && !ctx.actions.includes('model')) return blocked('Model access is disabled for '+application+'.');
  return result;
}

let runRead:{at:number;file:string;decisions:Promise<Map<string,Decision>|null>}|undefined;
/** Every profiled application's 'run' decision (null: the profile file cannot be read), read before a claim's transaction so
 * no file is read while it holds the claim lock. shortcut: claims within 5 s share one read; a rule change in that gap is
 * still caught by the status poll (GET /api/v1/executions/:id/status) while the run goes. */
export function runDecisions():Promise<Map<string,Decision>|null> {
  const file=resolve(process.env.GPW_PROFILE_FILE || defaultFile);
  if (!runRead || runRead.file!==file || Date.now()-runRead.at>5000) runRead={at:Date.now(),file,decisions:(async()=>{
    let apps:string[];
    try { apps=Object.keys(JSON.parse(await readFile(file,'utf8'))); }
    catch { return null; }
    return new Map(await Promise.all(apps.map(async a=>[a,await authorize(a,'run')] as const)));
  })()};
  return runRead.decisions;
}

/** Local QA workers get the governing source locations and current supporting
 * text as well as the structured controls. Never export these excerpts to a
 * publication, analyst prompt, or execution metadata. */
export function safeReading(line:string) {
  return /(?:password|secret|authorization|api[_-]?key|access[_-]?token)\s*[:=]|private key|bearer\s+\S+|https?:\/\/[^\s/]+@/i.test(line)?'':line;
}

export function workerContext(c:Context) {
  const {application,revision,require_evidence,guidance}=c;
  const focus:Record<string,RegExp>={
    business:/the problem|enterprise test engineering/i,features:/what the product is|capabilities/i,
    rules:/change discipline|standing instruction/i,quality:/tests \(non-negotiable\)|baseline/i,
    regulations:/context that decides|non-negotiable rules/i,playbook:/the short version|before writing code/i,
    charter:/the SDLC this implementation|what that means/i,
    delivery:/rollback|deploy|release/i,security:/tenant isolation|boundar|decision/i,
  };
  const readings=c.sources.filter(s=>s.kind!=='code').map(s=>{
    const lines=s.text.split('\n').map(safeReading);
    const i=Math.max(0,lines.findIndex(l=>focus[s.kind]?.test(l)??!!l.trim()));
    return {kind:s.kind,path:s.path,line:i+1,extract:lines.slice(i,i+12).join('\n').trim().slice(0,650)};
  });
  return {application,revision,require_evidence,guidance,readings};
}

/** Safe to store in a run or display in the console. No repository bodies. */
export function statusOf(decision:Decision) {
  if (!decision.ok) return {ready:false,reason:decision.error,actions:[]};
  const c = decision.context;
  return {ready:true,application:c.application,revision:c.revision,actions:c.actions,
    sources:c.sources.map(({kind,path,sha256})=>({kind,path,sha256}))};
}

/** Restrict external analysis to the operator-written, exportable guidance.
 * Documents, code and user task text are never forwarded to a model here. */
export function modelGuidance(context: Context) {
  return 'Apply these application constraints. If facts conflict or authority is missing, flag the conflict and stop. '+
    JSON.stringify({application:context.application,revision:context.revision,requirements:context.guidance});
}
