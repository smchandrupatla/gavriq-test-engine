const fs=require('fs');
exports.edit=(p,pairs)=>{let s=fs.readFileSync(p,'utf8');const crlf=s.includes('\r\n');const N=(t)=>crlf?t.replace(/\r?\n/g,'\r\n'):t;
 for(const [a,b] of pairs){const A=N(a);if(!s.includes(A)) throw new Error('no match in '+p+': '+a.slice(0,70));s=s.replace(A,()=>N(b));}
 fs.writeFileSync(p,s);};
