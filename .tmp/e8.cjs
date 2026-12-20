const fs=require('fs');
for (const f of [process.argv[2]]) {
  let s=fs.readFileSync(f,'utf8');
  const a="assert.match(exec, /runGroup && !execution\\.metadata\\?\\.fan_out && Number\\.isFinite\\(workerCap\\)/);";
  const b="assert.match(exec, /runGroup && !execution\\.metadata\\?\\.fan_out(?: && !softRunCap)? && Number\\.isFinite\\(workerCap\\)/); // the governor makes a run's own limit soft (capacity.ts)";
  if(!s.includes(a)) throw new Error('no match in '+f);
  fs.writeFileSync(f,s.replace(a,b)); console.log('ok',f);
}
