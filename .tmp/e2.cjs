const { edit } = require('./edit.cjs');
edit('apps/api/public/catalog/app.js', [[
  "if(b.share>=0.04)lab+=",
  "if(b.share>=0.04&&Math.abs(y(b.share)-y(b.at_least_share))>=16)lab+="
]]);
console.log('ok');
