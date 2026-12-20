// usage: node resolve.cjs <file> <pick,pick,...>   pick = ours | theirs | both   (one per conflict hunk, in order)
const fs = require('fs');
const [file, picks] = [process.argv[2], process.argv[3].split(',')];
let s = fs.readFileSync(file, 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
const re = /<<<<<<< [^\r\n]*\r?\n([\s\S]*?)=======\r?\n([\s\S]*?)>>>>>>> [^\r\n]*\r?\n/g;
let i = 0, count = 0;
s = s.replace(re, (_m, ours, theirs) => { const p = picks[i++]; count++; if (p === 'ours') return ours; if (p === 'theirs') return theirs; if (p === 'both') return ours + theirs; throw new Error('bad pick ' + p); });
if (count !== picks.length) throw new Error(`${file}: ${count} hunks but ${picks.length} picks`);
fs.writeFileSync(file, s);
console.log(file, 'resolved', count, 'hunks');
