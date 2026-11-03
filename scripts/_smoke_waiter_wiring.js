// Read-only smoke: confirm waiter wiring is present (no DB writes).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

const checks = [];
function ok(name, pass, detail) {
  checks.push({ name, pass: !!pass, detail: detail || '' });
}

const preload = read('electron/preload.js');
ok('preload tables.setWaiter', /setWaiter:\s*\(tableId, waiterId\)/.test(preload));
ok('preload reports.waiterPayments', /waiterPayments:\s*\(start, end/.test(preload));
ok('preload waiterTasks API', /waiterTasks:\s*\{[\s\S]*assign:/.test(preload));

const ops = read('electron/ipc/operations.js');
ok('ops tables:setWaiter', /'tables:setWaiter'/.test(ops));
ok('ops reports:waiterPayments', /'reports:waiterPayments'/.test(ops));
ok('ops waiterTasks:assign', /'waiterTasks:assign'/.test(ops));
ok('ops waiterTasks:list', /'waiterTasks:list'/.test(ops));

const db = read('database/db.js');
ok('migration served_by v93', /version:\s*93[\s\S]*served_by/.test(db));
ok('migration current_waiter_id v94', /version:\s*94[\s\S]*current_waiter_id/.test(db));
ok('migration waiter_tasks v95', /version:\s*95[\s\S]*waiter_tasks/.test(db));

const main = read('electron/main.js');
ok('main registers waiterTasks', /registerWaiterTasksHandlers/.test(main));

const tablesUi = read('src/screens/TablesScreen.jsx');
ok('Assign Waiter uses is_active', /role === 'waiter' && u\.is_active/.test(tablesUi));
ok('Assign Waiter OM-only menu', /user\?\.role === 'owner'[\s\S]*Assign Waiter/.test(tablesUi));

const app = read('src/App.jsx');
ok('tasks route', /path="tasks"/.test(app) && /TaskAssignment/.test(app));

const reports = read('src/screens/Reports.jsx');
ok('Waiter Performance report', /waiterperf/.test(reports));
ok('Task Completion report', /taskcompletion/.test(reports));

const mobile = read('public/mobile/app.js');
ok('mobile My Tasks route', /#tasks/.test(mobile) && /renderMyTasks/.test(mobile));
ok('mobile served_by on create', /served_by:\s*state\.user\?\.id/.test(mobile));
ok('mobile SSE waiter-tasks', /waiter-tasks-changed/.test(mobile));
ok('mobile offline task queue', /queueTaskOp/.test(mobile));

const reportsIpc = read('electron/ipc/reports.js');
ok('waiterPayments binds params', /reports:waiterPayments[\s\S]*stmt\.bind\(params\)/.test(reportsIpc));
ok('waiterPayments uses bills basis', /FROM bills b[\s\S]*JOIN orders o/.test(reportsIpc));

const ordersIpc = read('electron/ipc/orders.js');
ok('orders resolveServedBy', /resolveServedBy/.test(ordersIpc));
ok('orders prefer table waiter', /current_waiter_id/.test(ordersIpc));

const tablesIpc = read('electron/ipc/tables.js');
ok('setWaiter syncs order served_by', /UPDATE orders SET served_by/.test(tablesIpc));
ok('setWaiter requires active waiter', /is_active=1/.test(tablesIpc));
ok('forceReset clears waiter', /current_waiter_id=NULL/.test(tablesIpc));

const tasksIpc = read('electron/ipc/waiterTasks.js');
ok('task ownership guard', /Not allowed to update this task/.test(tasksIpc));
ok('task list date filter', /startDate/.test(tasksIpc) && /assigned_at/.test(tasksIpc));

ok('migration staff unique v96', /version:\s*96[\s\S]*idx_staff_user_id_unique/.test(db));
ok('LAN force served_by for waiter', /session\.role === 'waiter'/.test(read('electron/lan/policy.js')));

const failed = checks.filter(c => !c.pass);
checks.forEach(c => console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? ' — ' + c.detail : ''}`));
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
process.exit(failed.length ? 1 : 0);
