/** Local analysis. Only identifier references and route templates are retained. */
import ts from 'typescript';
import { query } from './db/client.js';
import type { Context } from './gpw-context.js';
import { searchTerms, type Source } from '../../worker/src/gpw-roles.js';

type Entry = {name:string; line:number; calls:string[]};
const indexCache=new Map<string,ReturnType<typeof parse>>();
function parse(source:Source) {
  const tree=ts.createSourceFile(source.path,source.text,ts.ScriptTarget.Latest,true);
  const declarations:Entry[]=[], imports:string[]=[], routes:string[]=[];
  function visit(n:ts.Node,owner?:Entry) {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) &&
        /^\.{1,2}\/[\w./-]+$/.test(n.moduleSpecifier.text)) imports.push(n.moduleSpecifier.text);
    if (ts.isFunctionDeclaration(n)||ts.isMethodDeclaration(n)||ts.isClassDeclaration(n)||
        (ts.isVariableDeclaration(n)&&n.initializer&&(ts.isArrowFunction(n.initializer)||ts.isFunctionExpression(n.initializer)))) {
      if (n.name && ts.isIdentifier(n.name)) {
        owner={name:n.name.text,line:tree.getLineAndCharacterOfPosition(n.getStart(tree)).line+1,calls:[]};
        declarations.push(owner);
      }
    }
    if (ts.isCallExpression(n)) {
      const exp=n.expression;
      const name=ts.isPropertyAccessExpression(exp)?exp.name.text:ts.isIdentifier(exp)?exp.text:'';
      if (owner && name && !owner.calls.includes(name) && owner.calls.length<16) owner.calls.push(name);
      const arg=n.arguments[0];
      if (/^(get|post|put|patch|delete)$/.test(name)&&arg&&ts.isStringLiteral(arg)&&/^\/[\w:/-]{1,140}$/.test(arg.text)) {
        routes.push(name.toUpperCase()+' '+arg.text);
      }
    }
    ts.forEachChild(n,child=>visit(child,owner));
  }
  visit(tree);
  return {declarations,imports,routes};
}

export function codeImpact(ctx:Context,objective:string) {
  const terms=searchTerms(objective);
  const score=(label:string)=>{
    const words=new Set(searchTerms(label));
    return terms.filter(t=>words.has(t)).length;
  };
  return ctx.sources.filter(s=>s.kind==='code').map(s=>{
    const key=s.path+':'+s.sha256;
    let index=indexCache.get(key);
    if (!index) {
      if (indexCache.size>=128) indexCache.clear();
      index=parse(s);
      indexCache.set(key,index);
    }
    const symbols=index.declarations.map(d=>({...d,score:score(d.name)*3+score(d.calls.join(' '))}))
      .sort((a,b)=>b.score-a.score).slice(0,6);
    const routes=index.routes.filter(r=>score(r)>0).slice(0,6);
    return {path:s.path,sha256:s.sha256,symbols,imports:index.imports.slice(0,12),routes,
      score:score(s.path)*2+(symbols[0]?.score||0)+routes.length};
  }).sort((a,b)=>b.score-a.score).slice(0,8);
}

export async function learn(ctx:Context,objective:string,env:string,cases:string[]) {
  const {rows:history}=await query(
    `SELECT tc.key,tc.name,tc.execution_method,stats.* FROM test_cases tc
     JOIN applications a ON a.id=tc.application_id JOIN environments e ON e.key=$2
     CROSS JOIN LATERAL (
       SELECT count(*)::int AS reviewed,count(*) FILTER(WHERE status<>'passed')::int AS non_passes,
         count(*) FILTER(WHERE outcome='repeat')::int AS repeats,
         round(avg(duration_ms) FILTER(WHERE status='passed'))::int AS mean_ms FROM (
           SELECT * FROM (SELECT DISTINCT ON (coalesce(x.metadata->>'run_group',x.id::text))
             r.status,r.duration_ms,r.created_at,g.finding->>'outcome' AS outcome FROM execution_results r
           JOIN executions x ON x.id=r.execution_id AND x.environment_id=e.id
           JOIN gpw_reviews g ON g.result_id=r.id AND g.finished_at IS NOT NULL
           WHERE r.test_case_id=tc.id AND coalesce(x.metadata->>'application_key',a.key)=a.key
           ORDER BY coalesce(x.metadata->>'run_group',x.id::text),r.created_at DESC,r.id DESC
           ) latest ORDER BY created_at DESC LIMIT $4
         ) observations
     ) stats WHERE a.key=$1 AND tc.key=ANY($3::text[]) ORDER BY non_passes DESC,tc.key`,
    [ctx.application,env,cases,ctx.history_limit]);
  const {rows:lessons}=await query(
    `SELECT l.*,m.revision=$4 AS same_revision FROM gpw_lessons l JOIN gpw_missions m ON l.mission_id=m.id
      JOIN applications a ON m.application_id=a.id JOIN environments e ON m.environment_id=e.id
      WHERE a.key=$1 AND e.key=$2 AND l.case_key=ANY($3::text[])
      ORDER BY l.recorded_at DESC LIMIT $5`,[ctx.application,env,cases,ctx.revision,ctx.history_limit]);
  const previous=(await query(`SELECT knowledge->'sources' AS sources FROM gpw_missions m JOIN applications a ON a.id=m.application_id
    WHERE a.key=$1 AND m.objective=$2 ORDER BY m.created_at DESC LIMIT 1`,[ctx.application,objective])).rows[0]?.sources;
  const sources=Object.fromEntries(ctx.sources.map(s=>[s.path,s.sha256]));
  const changed=previous?[...new Set([...Object.keys(previous),...Object.keys(sources)])].filter(k=>previous[k]!==sources[k]):[];
  return {sources,changed,history,lessons,impact:codeImpact(ctx,objective)};
}
