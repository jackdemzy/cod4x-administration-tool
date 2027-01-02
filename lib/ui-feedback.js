// Design A: click feedback without touching the individual buttons. A ripple on every click, and
// for the POST/PUT/PATCH/DELETE a click starts: spinner on that button, then a check and a toast.
// Everything is drawn outside React's DOM; only aria-busy and data-done are set on the button.
let clicked = null;

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function ripple(button, event) {
  if (still()) return;
  const r = button.getBoundingClientRect(), size = Math.hypot(r.width, r.height) * 2;
  const box = document.createElement('span'), wave = document.createElement('span');
  box.className = 'fx-box'; box.setAttribute('aria-hidden', 'true');
  box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${getComputedStyle(button).borderRadius};color:${getComputedStyle(button).color}`;
  wave.className = 'fx-wave';
  wave.style.cssText = `width:${size}px;height:${size}px;left:${(event.clientX || r.left + r.width / 2) - r.left - size / 2}px;top:${(event.clientY || r.top + r.height / 2) - r.top - size / 2}px`;
  box.append(wave); document.body.append(box);
  setTimeout(() => box.remove(), 600);
}

export function toast(text) {
  document.querySelector('.ui-toast')?.remove();
  const el = document.createElement('div');
  el.className = 'ui-toast'; el.setAttribute('role', 'status'); el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 2600);
}

// Call with the request's method; returns done(ok) for a write that a click started, else null.
export function trackAction(method = 'GET') {
  if (!clicked || /^(GET|HEAD)$/i.test(method) || Date.now() - clicked.at > 1500) return null;
  const { button } = clicked; clicked = null;
  button.setAttribute('aria-busy', 'true');
  return ok => {
    button.removeAttribute('aria-busy');
    if (!ok) return;
    button.setAttribute('data-done', '');
    setTimeout(() => button.removeAttribute('data-done'), 1200);
    toast(document.documentElement.lang === 'de' ? 'Erledigt' : 'Done');
  };
}

export function installClickEffects(root = document) {
  const onClick = event => {
    const button = event.target.closest?.('button');
    if (!button || button.disabled) return;
    // Menu and tab clicks only open a page; what that page posts by itself is not "done" work.
    clicked = button.closest('nav,[role=tablist]') ? null : { button, at: Date.now() };
    ripple(button, event);
  };
  root.addEventListener('click', onClick, true);
  // The time a confirm dialog stays open does not count against the click.
  const ask = window.confirm;
  window.confirm = message => { const answer = ask?.call(window, message); if (clicked) clicked.at = Date.now(); return answer; };
  return () => { root.removeEventListener('click', onClick, true); window.confirm = ask; clicked = null; };
}
