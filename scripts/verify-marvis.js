/* 平台自检入口：npm test / npm run verify */
'use strict';

const { runSuite } = require('../marvis/eval');

runSuite().then(report => {
  console.log('\nmarvis P0 eval · ' + report.suiteVersion);
  console.log('passRate ' + report.passRate + '% · ' + report.passed + '/' + report.total + ' · ' + report.status);
  report.results.filter(r => !r.ok).forEach(r => console.log('  FAIL ' + r.name + ' :: ' + r.error));
  process.exit(report.status === 'pass' ? 0 : 1);
}).catch(e => {
  console.error('eval crashed:', e);
  process.exit(1);
});
