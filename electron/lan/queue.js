// electron/lan/queue.js
// Deferred-invoke queue for a CLIENT that has lost its host mid-write.
// Used only for ops that carry an idempotency key (kot/bar/payment/expense/
// purchase/transfer/create-bill): retrying them is safe — the host replays
// or rejects, never double-writes. The caller's promise resolves when the
// queued invoke finally lands, or rejects after the timeout so the UI can
// unblock.
//
//   const q = createQueue({ send, timeoutMs });
//   q.invoke(channel, args)   → promise (sends now, or queues on network fail)
//   q.flush()                 → drain in FIFO order once the host is back
//   q.size                    → pending count (drives the banner badge)
const QUEUEABLE = new Set([
  'kot:create',
  'bar:create',
  'billing:generateBill',
  'billing:completePayment',
  'billing:collectKhata',
  'expenses:create',
  'purchases:create',
  'transfers:create',
]);

function isQueueable(channel) {
  return QUEUEABLE.has(channel);
}

// Offline means the fetch itself failed (TypeError / AbortError), NOT that
// the host answered with an error — a real 4xx/5xx reply must never queue.
function isOfflineError(err, res) {
  if (res) return false;
  if (!err) return false;
  const name = err.name || '';
  const msg = String(err.message || '');
  return name === 'AbortError' || name === 'TypeError' || /fetch|network|abort/i.test(msg);
}

function createQueue({ send, timeoutMs = 90000, onChange } = {}) {
  const items = []; // {channel, args, resolve, reject, timer}
  let flushing = false;

  const notify = () => { try { onChange && onChange(items.length); } catch (_) {} };

  function drop(item, err) {
    const i = items.indexOf(item);
    if (i >= 0) items.splice(i, 1);
    clearTimeout(item.timer);
    item.reject(err);
    notify();
  }

  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (items.length) {
        const item = items[0];
        try {
          const res = await send(item.channel, item.args);
          items.shift();
          clearTimeout(item.timer);
          item.resolve(res);
          notify();
        } catch (e) {
          // Still offline — stop flushing, keep the queue for next recovery.
          if (isOfflineError(e)) break;
          drop(item, e); // genuine error → surface it, keep draining
        }
      }
    } finally {
      flushing = false;
    }
  }

  function invoke(channel, args) {
    return Promise.resolve()
      .then(() => send(channel, args))
      .catch((err) => {
        if (!isOfflineError(err) || !isQueueable(channel)) throw err;
        return new Promise((resolve, reject) => {
          const item = { channel, args, resolve, reject };
          item.timer = setTimeout(
            () => drop(item, { success: false, code: 'OFFLINE_TIMEOUT', error: 'Host unreachable — change could not be saved' }),
            timeoutMs
          );
          items.push(item);
          notify();
        });
      });
  }

  return { invoke, flush, get size() { return items.length; } };
}

module.exports = { createQueue, isQueueable, isOfflineError, QUEUEABLE };
