const { edit } = require('./edit.cjs');
edit('scripts/gpw-accounts.mjs', [
["    docker(['exec','-i',worker.slice(7),'node','-e',WRITE_IDENTITY],JSON.stringify(identity));\n    restored.push(worker);\n  }\n  console.log('Restored '+restored.length+' worker identities'+(skipped.length?'; no saved identity for '+skipped.join(', ')+' (run the full provisioning in a quiet queue)':''));\n  return {restored,skipped};",
 "    try { docker(['exec','-i',worker.slice(7),'node','-e',WRITE_IDENTITY],JSON.stringify(identity)); restored.push(worker); }\n    catch { failed.push(worker); }\n  }\n  console.log('Restored '+restored.length+' worker identities'+(skipped.length?'; no saved identity for '+skipped.join(', ')+' (run the full provisioning in a quiet queue)':'')+(failed.length?'; could not reach '+failed.join(', ')+' (run this again)':''));\n  return {restored,skipped,failed};"],
["  const restored=[], skipped=[];","  const restored=[], skipped=[], failed=[];"],
]);
console.log('ok');
