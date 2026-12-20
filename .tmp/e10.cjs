const { edit } = require('./edit.cjs');
edit('apps/api/src/seed-realistic-catalog.ts', [[
"  ftpPortal: 'http://127.0.0.1:18102',\n  tenant: 'default',",
"  ftpPortal: 'http://127.0.0.1:18102',\n  // App Assist on the host (the SIT cases that open its pages skip when it cannot be reached; the worker maps 127.0.0.1 to the host).\n  appAssist: 'http://127.0.0.1:8103',\n  tenant: 'default',"]]);
console.log('ok');
