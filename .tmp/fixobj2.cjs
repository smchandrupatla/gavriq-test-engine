const fs = require('fs'), path = require('path');
const root = process.argv[2];
const NEW = {
  'SB-UC-configurationDataRetention-MAIN': 'Walk through the "Data retention" screen the way its main use case describes it: the administrator opens it, the system shows the displayed policy and the data it covers, and the administrator reviews cutoff, timezone and exceptions before any change. This case checks only what can be seen without signing in: the screen opens as a real web page with its own screen marker, is not a "not found" page, does not ask the visitor to sign in, and comes back the same way a second time.',
  'SB-UC-configurationDataRetention-ALT-2': 'Check an alternative path of "Data retention": legal holds or explicit exceptions require separate policy decisions. The Data retention screen must open as a real web page that carries its own screen marker, must not be a "Not Found" page, must not ask the visitor to sign in, and must come back the same way when it is opened a second time.',
  'SB-UC-repSuites-MAIN': 'Walk through the "Test suite reports" screen the way its main use case describes it: the reviewer opens suite evidence, enters the suite, requests the package and checks its totals against the included cases. This case checks only what can be seen without signing in: the screen opens as a real web page with its own screen marker, is not a "not found" page, does not ask the visitor to sign in, and comes back the same way a second time.',
  'SB-UC-ruleCanvas-MAIN': 'Walk through the "Rule Canvas" screen the way its main use case describes it: the analyst opens the companion canvas from a creation screen, sketches the intended logic, then returns to the rule form to save and validate. This case opens the standalone canvas and checks it is the real Rule Canvas page: it loads as an ordinary web page, carries the Rule Canvas label, does not ask for a sign-in and is not an error page, and the same page comes back when it is opened a second time.',
  'SB-UC-tcNew-ALT-2': 'Check an alternative path of "New test case": the describe step supplies a suggestion for the analyst to review, not a proven assertion, and it never creates a test case itself. The check confirms that the operator signs in and receives a sign-in token, that the application answers with structured data, that the suggested objective is present and not empty, and that the answer is only a suggestion and not a saved test case (it carries no record identifier of its own).',
};
const dir = path.join(root, 'apps/api/src/catalog');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => path.join(dir, f));
for (const [key, text] of Object.entries(NEW)) {
  if (text.length > 520) throw new Error('too long: ' + key + ' ' + text.length);
  let hit = false;
  for (const f of files) {
    let s = fs.readFileSync(f, 'utf8');
    const at = s.search(new RegExp(`key:\\s*['"]${key}['"]`));
    if (at < 0) continue;
    const m = /objective:\s*'((?:\\.|[^'\\])*)'/.exec(s.slice(at));
    if (!m) throw new Error('no objective literal for ' + key);
    const start = at + m.index;
    s = s.slice(0, start) + `objective: '${text}'` + s.slice(start + m[0].length);
    fs.writeFileSync(f, s); hit = true; break;
  }
  if (!hit) console.log('not in', root, ':', key);
}
console.log(root, 'done');
