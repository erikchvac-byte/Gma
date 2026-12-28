import type { StatusChange } from './storeHours.js'

// The few lines of script on a store page (ADR-143). Everything else on the page works without them.
// Plain ES5: it isn't built, it goes to the browser as it stands here. A test runs it.
//
// 1. The line under the name: open or closed at the reader's own moment (storeHours.ts says why).
// 2. A click on the store's website counts as store_click, with the same three values as on the cards
//    (client/src/utils/analytics.ts).
// 3. "Back to the deals" on a page that a card opened in a new tab closes the tab: the list is still
//    there behind it, at the same place. When that isn't so, or the browser won't, the link works as ever.
export function storePageScript(changes: StatusChange[]): string {
  return `(function () {
        var changes = ${JSON.stringify(changes).replace(/</g, '\\u003c')};
        var line = document.getElementById('open-now');
        function show() {
          var now = Date.now(), text = '';
          for (var i = 0; i < changes.length; i++) if (changes[i][0] <= now) text = changes[i][1];
          line.textContent = text;
          line.hidden = text === '';
        }
        if (line && changes.length) {
          show();
          setInterval(show, 30000);
          document.addEventListener('visibilitychange', show);
        }
        document.addEventListener('click', function (e) {
          var a = e.target.closest ? e.target.closest('a') : null;
          if (!a) return;
          if (a.id === 'store-site' && window.gtag) {
            window.gtag('event', 'store_click', {
              store_id: a.getAttribute('data-id'),
              store_name: a.getAttribute('data-name'),
              link_url: a.href
            });
          }
          if (a.id === 'back' && !e.ctrlKey && !e.metaKey && !e.shiftKey && history.length === 1) {
            try {
              var list = window.opener && !window.opener.closed && window.opener.location;
              if (!list || list.origin !== location.origin || list.pathname !== '/') return;
            } catch (err) { return; }
            e.preventDefault();
            window.close();
            setTimeout(function () { location.href = a.href; }, 300);
          }
        });
      })();`
}
