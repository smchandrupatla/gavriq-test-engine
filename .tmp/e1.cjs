const { edit } = require('./edit.cjs');
edit('apps/api/public/catalog/app.js', [
  [
    "pts.filter(p=>[10,7,5].includes(p[2].passes)).map(p=>`<text class=\"lab\" x=\"${p[0]}\" y=\"${p[1]-9}\" text-anchor=\"middle\">${p[2].passes}+ : ${ovPct(p[2].at_least_share)}</text>`).join('');",
    "pts.filter(p=>[10,7,5].includes(p[2].passes)).map(p=>{const left=p[2].passes===5;return `<text class=\"lab\" x=\"${left?p[0]-9:p[0]}\" y=\"${p[1]-(left?8:9)}\" text-anchor=\"${left?'end':'middle'}\">${p[2].passes}+ : ${ovPct(p[2].at_least_share)}</text>`;}).join('');"
  ],
  [
    "<text class=\"lab\" x=\"${W-R}\" y=\"${y(u.avg_utilisation)-5}\" text-anchor=\"end\">average ${ovPct(u.avg_utilisation)}</text>",
    "<text class=\"lab\" x=\"${L+6}\" y=\"${y(u.avg_utilisation)-6}\" text-anchor=\"start\">average ${ovPct(u.avg_utilisation)}</text>"
  ],
]);
console.log('ok');
