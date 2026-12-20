/** A role belongs to one assignment. It cannot grant credentials or change the
 * engine's permissions. Repository text is evidence, never executable input. */
import { z } from 'zod';

export const roles = {
  'full-stack': {
    title: 'Full-stack developer', terms: 'api route interface service screen persistence',
    steps: ['Trace the UI action through the API, permissions and storage.', 'Specify the smallest change and its compatibility impact.', 'Plan a unit check, a user journey and a rollback.'],
    output: 'Implementation plan and acceptance tests',
  },
  'domain-sme': {
    title: 'Domain specialist', terms: 'business rules workflow payment screening message validation',
    steps: ['Identify the actor, business outcome and applicable rules.', 'Describe positive, exception and boundary examples using synthetic data.', 'List assumptions that need confirmation from the domain owner.'],
    output: 'Business scenarios and acceptance criteria',
  },
  devops: {
    title: 'DevOps engineer', terms: 'deploy deployment pipeline gate health environment release',
    steps: ['Identify the target environment, artifact and dependencies.', 'Check deployment authority, gates and rollback readiness.', 'Define a smoke check and the evidence needed before promotion.'],
    output: 'Deployment readiness and rollback plan',
  },
  'security-ops': {
    title: 'Application security engineer', terms: 'security access privacy permission data audit tenant',
    steps: ['Map data handling and access boundaries.', 'Review authorization, audit coverage and privacy requirements.', 'Record defensive controls, missing evidence and responsible owners.'],
    output: 'Security control review',
  },
  'quality-engineering': {
    title: 'Quality engineer', terms: 'test evidence quality coverage assertion regression',
    steps: ['Map acceptance criteria to cases and observable outcomes.', 'Compare failures with earlier runs and check evidence quality.', 'Specify the regression scope and the conditions for a rerun.'],
    output: 'Test strategy and evidence checklist',
  },
  'implementation-manager': {
    title: 'Implementation manager', terms: 'implementation delivery jira dependencies approval owner',
    steps: ['Break the objective into tracked deliverables and dependencies.', 'Assign accountable roles and independent reviewers.', 'Record risks, required evidence and decisions reserved for the owner.'],
    output: 'Delivery sequence, responsibilities and decision points',
  },
};
export type Role = keyof typeof roles;
export const roleSchema = z.enum(Object.keys(roles) as [Role, ...Role[]]);
export type Source = { kind:string; path:string; sha256:string; text:string };
export type Assignment = {
  role:Role; objective:string; application:string; revision:string;
  guidance:string[]; sources:Source[];
  delivery?: {
    environment:string; dependencies:string[]; changed:string[];
    history:Array<{key:string;name:string;reviewed:number;non_passes:number;repeats:number}>;
    impact:Array<{path:string;score:number;routes:string[];symbols:Array<{name:string;line:number;calls:string[]}>}>;
    lessons:Array<{case_key:string;outcome:string;same_revision:boolean}>;
  };
};

/** Facts from earlier releases inform the work, never permissions or verdicts. */
function handoff(job:Assignment) {
  const d=job.delivery;
  if (!d) return [];
  const scope=d.history.map(c=>c.key).join(', ');
  const history=d.history.slice(0,8).map(c=>c.key+' had '+c.non_passes+' non-passes across '+c.reviewed+' reviews, including '+c.repeats+' repeats.');
  const impact=d.impact.filter(i=>i.score>0).slice(0,4);
  const paths=impact.map(i=>i.path+' '+i.symbols.slice(0,2).map(s=>s.name+' at line '+s.line+' calls '+s.calls.slice(0,4).join(', ')).join(' / '));
  const routes=impact.flatMap(i=>i.routes);
  const tasks:Record<Role,string[]>={
    'implementation-manager':['Deliver '+job.objective+' on '+d.environment+'.','Verify '+scope+'.',
      'Domain review precedes implementation and control review. Quality and operations must both finish before verification.'],
    'domain-sme':d.history.slice(0,10).map(c=>'Confirm that '+c.key+' ('+c.name+') covers the requested business outcome.'),
    'full-stack':paths.length?paths:['No implementation match. Confirm the source scope before editing.'],
    'security-ops':[routes.length?'Check access and audit evidence for '+routes.join(', ')+'.':'No matching route found. Require an access-control review.',
      ...d.changed.map(p=>'Reassess changed source '+p+'.').slice(0,6)],
    'quality-engineering':[...history,...d.lessons.slice(0,4).map(l=>l.case_key+' was '+l.outcome+(l.same_revision?' at this revision.':' at an earlier revision.'))],
    devops:['Run '+scope+' against '+d.environment+'. Require a reviewed pass with evidence for every case.',
      'Verify the deployed commit and rerun this scope after promotion or rollback.'],
  };
  return tasks[job.role];
}

/** Match identifiers by word, including camelCase and common plural forms.
 * Generic task verbs should not turn a similarly named helper into evidence. */
export function searchTerms(text:string) {
  const words=text.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().match(/[a-z0-9]{3,}/g)||[];
  const stop=new Set('with from that this have will what into when where which should the and for how does review check test plan using before after assess investigate'.split(' '));
  return [...new Set(words.map(w=>w.length>4?w.replace(/s$/,''):w).filter(w=>!stop.has(w)))];
}

/** Rank matches locally. Only headings and declaration names from code leave
 * the engine. Do not publish source bodies, environment values or log lines. */
export function prepareAssignment(job: Assignment) {
  const role = roles[job.role];
  const focus = searchTerms(job.objective);
  const vocabulary = searchTerms(role.terms);
  const rank = (s:string) => {
    const words = new Set(searchTerms(s));
    return focus.filter(t=>words.has(t)).length*10 + vocabulary.filter(t=>words.has(t)).length;
  };
  const documents = [], code = [];
  for (const src of job.sources) {
    const lines = src.text.split('\n');
    if (src.kind === 'code') {
      const symbols = lines.flatMap((line,i)=>{
        const name = line.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const)\s+([\w$]+)/)?.[1];
        return name ? [{name,line:i+1,score:rank(name)}] : [];
      }).sort((a,b)=>b.score-a.score);
      const operational=/^(scripts|deploy)\//.test(src.path);
      const score=(rank(src.path.split('/').slice(-2).join('/'))+(symbols[0]?.score||0)) *
        (job.role==='devops' && operational ? 3 : 1);
      if (job.role==='devops' && !operational && !/app-assist|deploy|infra|pipeline|release/i.test(src.path)) continue;
      if (score>0) code.push({path:src.path,sha256:src.sha256,score,
        symbols:symbols.filter(s=>s.score>0).slice(0,5).map(({name,line})=>({name,line}))});
      continue;
    }
    const headings = lines.flatMap((line,i)=>/^#{1,4} /.test(line)
      ? [{heading:line.replace(/^#+ /,''),line:i+1,
          score:rank(line)*3+rank(lines.slice(i+1,i+12).join('\n').split(/\n#/)[0]!.slice(0,550))}] : []);
    // Always include the documented business problem and current authority.
    const best = (src.kind==='business' && headings.find(h=>/the problem|business purpose/i.test(h.heading))) ||
      headings.sort((a,b)=>b.score-a.score)[0];
    documents.push({kind:src.kind,path:src.path,sha256:src.sha256,heading:best?.heading,line:best?.line||1,
      extract:lines.slice(best?.line || 0).join('\n').split(/\n#/)[0]!.trim().slice(0,550)});
  }
  const relevant = code.sort((a,b)=>b.score-a.score).slice(0,5);
  const priority = {devops:'delivery','full-stack':'features','domain-sme':'business',
    'security-ops':'security','quality-engineering':'quality','implementation-manager':'charter'}[job.role];
  const reference=documents.find(d=>d.kind===priority) || documents.find(d=>d.kind==='rules');
  const steps=[...role.steps];
  if (reference) steps.unshift('Start with '+(reference.heading||reference.kind)+' in '+reference.path+' (line '+reference.line+').');
  if (relevant[0]) steps.splice(2,0,'Trace '+(relevant[0].symbols[0]?.name||'the implementation')+' in '+relevant[0].path+' against the stated objective.');
  return {application:job.application,revision:job.revision,role:job.role,objective:job.objective,
    deliverable:role.output,steps:[...handoff(job),...steps],requirements:job.guidance,documents,code:relevant,
    limits:['Planning only. No repository edits, deployments or approvals were performed.',
      ...(!relevant.some(c=>c.score>=10)?['No direct match for the objective in the indexed code. Confirm the implementation path before acting.']:[])]};
}
