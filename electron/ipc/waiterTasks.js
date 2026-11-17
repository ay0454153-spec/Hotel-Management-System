// electron/ipc/waiterTasks.js — manager assigns tasks; waiters update/complete on PWA.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { getActor } = require('../utils/session');
const { emitChanged } = require('../utils/events');
const { deniedFor, effectivePerm } = require('../utils/guard');

const TASK_TYPES = new Set(['serve', 'take_order', 'clear_table', 'deliver_food', 'deliver_drinks', 'other']);
const STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);

function tableReady(db) {
  try {
    const st = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='waiter_tasks'");
    const ok = st.step();
    st.free();
    return ok;
  } catch (_) {
    return false;
  }
}

function isManager(actor) {
  return actor && (actor.role === 'owner' || actor.role === 'manager');
}

// Dispatch-level authority: owner/manager by role OR anyone the owner granted
// 'tasks.manage' via the Access drawer (preset elevation / per-key override).
// The guard's effectivePerm reads users.permissions fresh, so grants apply
// without re-login.
function canDispatch(actor) {
  return isManager(actor) || effectivePerm(actor, 'tasks.manage') >= 1;
}

function loadTask(db, id) {
  const st = db.prepare('SELECT * FROM waiter_tasks WHERE id=?');
  st.bind([id]);
  const row = st.step() ? st.getAsObject() : null;
  st.free();
  return row;
}

function registerWaiterTasksHandlers() {
  ipcMain.handle('waiterTasks:assign', (_, data = {}) => {
    const deny = deniedFor('waiterTasks:assign');
    if (deny) return deny;
    const db = getDb();
    try {
      if (!tableReady(db)) return { success: false, error: 'Waiter tasks not available on this database version' };
      // Access control lives in deniedFor('waiterTasks:assign') — OPS grants
      // OM roles and honors 'tasks.manage' Access-drawer grants. A hardcoded
      // role re-check here would deny owners' explicit grants.
      const actor = getActor();
      const waiterId = Number(data.waiter_id);
      if (!waiterId) return { success: false, error: 'Waiter required' };
      const taskType = String(data.task_type || 'serve');
      if (!TASK_TYPES.has(taskType)) return { success: false, error: 'Invalid task type' };

      // Any active staff member is a valid assignee — tasks aren't waiter-only
      // (managers dispatch to kitchen/bar/cashier too). Column name stays
      // waiter_id; it holds a generic user id.
      const waiterStmt = db.prepare('SELECT id FROM users WHERE id=? AND is_active=1');
      waiterStmt.bind([waiterId]);
      const waiter = waiterStmt.step() ? waiterStmt.getAsObject() : null;
      waiterStmt.free();
      if (!waiter) return { success: false, error: 'Invalid waiter user' };

      const tableId = data.table_id ? Number(data.table_id) : null;
      const assignedBy = actor?.id || null;

      const stmt = db.prepare(`
        INSERT INTO waiter_tasks (waiter_id, table_id, task_type, description, status, assigned_by, assigned_at, notes)
        VALUES (?, ?, ?, ?, 'pending', ?, datetime('now','localtime'), ?)
      `);
      stmt.run([
        waiterId,
        tableId,
        taskType,
        String(data.description || ''),
        assignedBy,
        String(data.notes || ''),
      ]);
      stmt.free();
      saveDb();
      emitChanged('waiter-tasks-changed');
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('waiterTasks:list', (_, waiterId = null, status = null, startDate = null, endDate = null) => {
    const db = getDb();
    try {
      if (!tableReady(db)) return [];
      const actor = getActor();
      // Waiters only see their own tasks; OM/cashier can filter or see all.
      let effectiveWaiterId = waiterId ? Number(waiterId) : null;
      if (actor?.role === 'waiter') {
        effectiveWaiterId = Number(actor.id);
      }

      let sql = `
        SELECT
          wt.*,
          w.name as waiter_name,
          w.role as waiter_role,
          t.table_number,
          t.floor_name,
          a.name as assigned_by_name
        FROM waiter_tasks wt
        LEFT JOIN users w ON wt.waiter_id = w.id
        LEFT JOIN tables t ON wt.table_id = t.id
        LEFT JOIN users a ON wt.assigned_by = a.id
        WHERE 1=1
      `;
      const params = [];
      if (effectiveWaiterId) {
        sql += ' AND wt.waiter_id = ?';
        params.push(effectiveWaiterId);
      }
      if (status) {
        sql += ' AND wt.status = ?';
        params.push(String(status));
      }
      if (startDate) {
        sql += ' AND date(wt.assigned_at) >= date(?)';
        params.push(String(startDate));
      }
      if (endDate) {
        sql += ' AND date(wt.assigned_at) <= date(?)';
        params.push(String(endDate));
      }
      sql += ' ORDER BY CASE wt.status WHEN \'pending\' THEN 0 WHEN \'in_progress\' THEN 1 ELSE 2 END, wt.assigned_at DESC';
      // Cap unbounded OM dumps so a year of history can't freeze the UI.
      if (!effectiveWaiterId && !startDate && !endDate) {
        sql += ' LIMIT 500';
      }

      const stmt = db.prepare(sql);
      if (params.length) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) {
      console.error('waiterTasks:list error:', e.message);
      return [];
    }
  });

  ipcMain.handle('waiterTasks:update', (_, taskId, data = {}) => {
    const db = getDb();
    try {
      if (!tableReady(db)) return { success: false, error: 'Waiter tasks not available on this database version' };
      const id = Number(taskId);
      if (!id) return { success: false, error: 'Task id required' };

      const task = loadTask(db, id);
      if (!task) return { success: false, error: 'Task not found' };
      const actor = getActor();
      if (!canDispatch(actor) && Number(task.waiter_id) !== Number(actor?.id)) {
        return { success: false, error: 'Not allowed to update this task' };
      }

      const updates = [];
      const params = [];
      if (data.status !== undefined) {
        const status = String(data.status);
        if (!STATUSES.has(status)) return { success: false, error: 'Invalid status' };
        updates.push('status = ?');
        params.push(status);
        if (status === 'completed') {
          updates.push("completed_at = datetime('now','localtime')");
        } else if (status === 'pending' || status === 'in_progress' || status === 'cancelled') {
          updates.push('completed_at = NULL');
        }
      }
      if (data.notes !== undefined) {
        updates.push('notes = ?');
        params.push(String(data.notes || ''));
      }
      if (data.description !== undefined) {
        updates.push('description = ?');
        params.push(String(data.description || ''));
      }
      if (!updates.length) return { success: false, error: 'Nothing to update' };

      params.push(id);
      const stmt = db.prepare(`UPDATE waiter_tasks SET ${updates.join(', ')} WHERE id = ?`);
      stmt.run(params);
      stmt.free();
      saveDb();
      emitChanged('waiter-tasks-changed');
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('waiterTasks:complete', (_, taskId) => {
    const db = getDb();
    try {
      if (!tableReady(db)) return { success: false, error: 'Waiter tasks not available on this database version' };
      const id = Number(taskId);
      if (!id) return { success: false, error: 'Task id required' };

      const task = loadTask(db, id);
      if (!task) return { success: false, error: 'Task not found' };
      const actor = getActor();
      if (!canDispatch(actor) && Number(task.waiter_id) !== Number(actor?.id)) {
        return { success: false, error: 'Not allowed to complete this task' };
      }

      const stmt = db.prepare(`
        UPDATE waiter_tasks
        SET status = 'completed', completed_at = datetime('now','localtime')
        WHERE id = ?
      `);
      stmt.run([id]);
      stmt.free();
      saveDb();
      emitChanged('waiter-tasks-changed');
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerWaiterTasksHandlers };
