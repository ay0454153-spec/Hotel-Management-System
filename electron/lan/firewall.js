// electron/lan/firewall.js
// Windows Firewall status + one-click allow-rule for the LAN port.
// The #1 remote-connection failure is Windows silently dropping inbound
// TCP :4077 — the app runs unelevated, so the rule is added through an
// elevated `netsh` spawned by Start-Process -Verb RunAs (standard UAC prompt
// on the host screen, no installer needed).
const { execFile } = require('child_process');

// Space-free on purpose: Start-Process -ArgumentList strips embedded quotes
// on their way to the native exe (verified — netsh receives the token broken),
// so `name="HotelBarDost LAN"` never actually created a rule even when the
// user approved the UAC prompt. No spaces, no quoting, nothing left to mangle.
const RULE_NAME = 'HotelBarDost-LAN';
const LEGACY_RULE_NAME = 'HotelBarDost LAN';

// Run a PowerShell one-liner; resolve { ok, out } — never throws.
function ps(cmd, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout) => resolve({ ok: !err, out: String(stdout || '').trim() }));
  });
}

// status: 'open' (rule exists) | 'missing' (none — likely blocking) | 'unknown'
async function checkFirewall(port) {
  if (process.platform !== 'win32') return { supported: false, status: 'na', port };
  const { ok, out } = await ps(
    `(Get-NetFirewallRule -DisplayName '${RULE_NAME}','${LEGACY_RULE_NAME}' -ErrorAction SilentlyContinue | Measure-Object).Count`,
    15000); // cold PowerShell + first rule enumeration can exceed 8s
  if (!ok) return { supported: true, status: 'unknown', rule: RULE_NAME, port };
  return { supported: true, status: parseInt(out, 10) > 0 ? 'open' : 'missing', rule: RULE_NAME, port };
}

// Fires the UAC prompt on the host screen, then re-checks the rule.
async function openFirewall(port) {
  if (process.platform !== 'win32') return { success: false, error: 'Windows only' };
  const argList = ['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_NAME}`,
    'dir=in', 'action=allow', 'protocol=TCP', `localport=${port}`]
    .map((a) => `'${a.replace(/'/g, "''")}'`).join(',');
  // -Wait keeps the outer shell alive until the elevated netsh exits, so the
  // follow-up check sees the final state. UAC decline throws → ok=false.
  const { ok } = await ps(`Start-Process netsh -Verb RunAs -Wait -ArgumentList @(${argList})`, 90000);
  if (!ok) return { success: false, error: 'Windows prompt was declined or timed out' };
  const st = await checkFirewall(port);
  if (st.status === 'open') return { success: true, status: 'open' };
  return { success: false, status: st.status, error: 'Rule still missing — the Windows prompt may have been declined' };
}

module.exports = { checkFirewall, openFirewall, RULE_NAME };
