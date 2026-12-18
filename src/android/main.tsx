import './compat';
import './bridge';
import '../main-web';
import './android.css';

// Signal only after initialization commits the workspace and a frame can be drawn.
const root = document.getElementById('root')!;
const rendered = () => root.querySelector('.app-shell__content, .android-console');
let started = false;
function checkLayout() {
  if (started || !rendered()) return;
  started = true;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (rendered()?.getBoundingClientRect().width) {
      window.SanakaNative?.ready?.();
      observer.disconnect();
      // React can remove the whole tree after an uncaught rendering exception.
      const monitor = new MutationObserver(() => {
        if (!root.firstElementChild) setTimeout(() => {
          if (!root.firstElementChild) window.SanakaNative?.failed?.();
        }, 500);
      });
      monitor.observe(root, { childList: true });
    } else started = false;
  }));
}
const observer = new MutationObserver(checkLayout);
observer.observe(root, { childList: true, subtree: true });
checkLayout();
