// el('button', { class: 'x', onclick }, 'text', child) — text always goes in as text, never HTML.
export function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) node.append(kid);
  return node;
}

export const LETTERS = ['A', 'B', 'C', 'D'];

export function show(root, ...nodes) {
  while (root.firstChild) root.removeChild(root.firstChild);
  for (const n of nodes.flat()) if (n) root.append(n);
}

export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

// A socket that keeps reconnecting. onclose may return true to stop.
export function connect({ hello, onmessage, onstatus, onclose }) {
  let ws; let stopped = false; let retry; let wait = 500;
  const open = () => {
    clearTimeout(retry);
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { wait = 500; onstatus?.(true); ws.send(JSON.stringify(hello())); };
    ws.onmessage = (e) => onmessage(JSON.parse(e.data));
    ws.onclose = (e) => {
      if (stopped) return;
      if (onclose?.(e)) { stopped = true; return; }
      onstatus?.(false);
      retry = setTimeout(open, wait);
      wait = Math.min(wait * 1.6, 5000);
    };
  };
  open();
  // Phones freeze sockets while locked; reconnect the moment the player looks again.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped && ws.readyState > 1) open();
  });
  return {
    send: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); },
    stop: () => { stopped = true; clearTimeout(retry); ws.close(); },
  };
}

// Shrinks the bar with a CSS transition, starting from the server's remaining time.
export function timerBar(left, duration) {
  const fill = el('i');
  fill.style.transform = `scaleX(${left / duration})`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    fill.style.transition = `transform ${left}ms linear`;
    fill.style.transform = 'scaleX(0)';
  }));
  return el('div', { class: 'timer', 'aria-hidden': 'true' }, fill);
}
