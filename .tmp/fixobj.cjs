// usage: node fixobj.cjs <repo root>
const fs = require('fs'), path = require('path');
const root = process.argv[2];
const NEW = {
  'SB-UC-configurationEnvironmentDefaults-MAIN': 'Walk through the "Environment defaults" screen the way its main use case describes it: the administrator opens it, the system shows the available default (or labels it preview-only), and the administrator reviews the effect on future runs. Here the screen must open, arrive as a normal web page, show its own screen marker and not show a "Not Found" message.',
  'SB-UC-configurationUserRoles-MAIN': 'Walk through the "User roles" screen the way its main use case describes it: the operator opens User roles under Configuration, the system shows the available role setting or a clearly labelled informational row, and the operator follows a supported access-management path where one exists. The case also checks that the screen is a normal web page with nothing to type into or save, is not a "Not Found" page, and looks the same when opened a second time.',
  'SB-UC-messageDesigner-ALT-1': 'Check an alternative path of "Build a schema-ready message": a definition created against a real, already registered message type (pain.001.001.09) is accepted exactly as if it had been handed over from Scheme Definitions. The check confirms the new definition was really saved (it has its own identifier), keeps the exact name that was sent, points at the chosen message type, and that the answer is normal data rather than a sign-in refusal.',
  'SB-UC-naming-EXC-1': 'Check that "Naming conventions" fails safely: a pattern containing a code-injection-shaped token is treated as plain text and never evaluated. The service gives a normal successful answer that reports the literal token, not a server error. The case also confirms the sign-in hands back a session token, a suggested name is still given and is not empty, the typed "1+1" stays as text instead of being worked out as 2, and no crash trace leaks out.',
  'SB-UC-configurationAppConfigs-EXC-2': 'Check that "App configs" fails safely: the displayed origin data block is not an edit control, and the matching read can only be used as a read, so this flow fires no write. The case also checks that the block lists at least two origin header names, including x-sandbench-origin, and that looking at it a second time shows exactly the same list, so reading it changes nothing.',
  'SB-UC-security-ALT-2': 'Check an alternative path of "Security & cryptography": write-disabled behaviour follows the configured reject or pending-plaintext policy. The switch that turns writing on or off is deliberately not used here; instead the case confirms the security health report is a genuine report (overall state, vault state and vault transit state) and that the current encryption policy is clearly stated in it.',
};
const dir = path.join(root, 'apps/api/src/catalog');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => path.join(dir, f));
let done = 0;
for (const [key, text] of Object.entries(NEW)) {
  let hit = false;
  for (const f of files) {
    let s = fs.readFileSync(f, 'utf8');
    const at = s.search(new RegExp(`key:\\s*['"]${key}['"]`));
    if (at < 0) continue;
    const rest = s.slice(at);
    const m = /objective:\s*'((?:\\.|[^'\\])*)'/.exec(rest);
    if (!m) throw new Error('no objective literal for ' + key);
    const start = at + m.index, end = start + m[0].length;
    s = s.slice(0, start) + `objective: '${text}'` + s.slice(end);
    fs.writeFileSync(f, s); hit = true; done++; break;
  }
  if (!hit) throw new Error('case not found: ' + key);
  if (text.length > 520) throw new Error('still too long: ' + key + ' ' + text.length);
}
console.log(root, 'fixed', done, 'objectives');
