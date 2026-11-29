// TerraHomes CRM — Service Worker
const CACHE = 'terrahomes-v8';

// Αρχεία που cache-άρουμε για γρήγορο άνοιγμα
const STATIC = [
  '/',
  '/index.html',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
  'https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/tabler-icons.min.css',
  'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap'
];

// Σελίδα «αναβάθμισης» — εμφανίζεται ΜΟΝΟ ως έσχατη λύση: όταν ο server απαντά
// 404/σφάλμα (ή είμαστε offline) ΚΑΙ δεν υπάρχει cached έκδοση του app να δείξουμε.
// Έτσι ο χρήστης δεν βλέπει ποτέ ωμό 404.
const MAINTENANCE = `<!doctype html><html lang="el"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TerraHomes</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;
    font-family:-apple-system,BlinkMacSystemFont,Inter,'Segoe UI',Roboto,sans-serif;
    background:#0f1115;color:#e8eaed;text-align:center;padding:24px}
  .box{max-width:420px}
  .ic{font-size:44px;margin-bottom:14px}
  h1{font-size:19px;font-weight:700;margin:0 0 10px}
  p{font-size:15px;line-height:1.5;color:#aab0b8;margin:0 0 20px}
  button{font:inherit;font-weight:600;color:#0f1115;background:#d4af37;
    border:0;border-radius:10px;padding:11px 22px;cursor:pointer}
</style></head><body><div class="box">
  <div class="ic">🛠️</div>
  <h1>Αναβάθμιση σε εξέλιξη</h1>
  <p>Αυτήν τη στιγμή πραγματοποιούμε αναβάθμιση στην εφαρμογή. Προσπαθήστε ξανά σε λίγο.</p>
  <button onclick="location.reload()">Δοκιμάστε ξανά</button>
</div></body></html>`;

function maintenancePage() {
  return new Response(MAINTENANCE, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

// Έσχατη λύση για ανοίγματα σελίδας: cached app → cached «/» → σελίδα αναβάθμισης
function htmlFallback() {
  return caches.match('/index.html')
    .then(c => c || caches.match('/'))
    .then(c => c || maintenancePage());
}

// Install: cache τα static assets
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(STATIC))
  );
});

// Skip waiting ΜΟΝΟ όταν ο χρήστης πατήσει το toast «Ανανέωση»
// (το index.html στέλνει postMessage('SKIP_WAITING')). Έτσι ΔΕΝ γίνεται
// ξαφνικό auto-reload πάνω σε ανοιχτή φόρμα.
self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

// Activate: καθάρισε παλιά caches
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Fetch: network-first για Supabase/Cloudinary, cache-first για static
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Supabase και Cloudinary — πάντα network (live data). Δεν τα αγγίζουμε καθόλου:
  // ο browser τα στέλνει απευθείας, ώστε η εφαρμογή να βλέπει το ΠΡΑΓΜΑΤΙΚΟ σφάλμα
  // δικτύου (και όχι ψεύτικο «503 σφάλμα server») και να περνά σωστά σε offline.
  if (url.hostname.includes('supabase.co') || url.hostname.includes('cloudinary.com')) {
    return;
  }

  // HTML (το ίδιο το app) — NETWORK-FIRST ώστε να φορτώνει πάντα η νεότερη έκδοση.
  // Έτσι ΔΕΝ χρειάζεται ποτέ να αλλάζουμε το version του sw.js χειροκίνητα.
  // Offline → fallback στο cached index.html.
  const isHTML = e.request.mode === 'navigate' ||
                 url.pathname === '/' ||
                 url.pathname.endsWith('/index.html');
  if (isHTML) {
    let netDone = false, servedCache = false, cacheUpd = Promise.resolve();
    const net = fetch(e.request).then(res => {
      netDone = true;
      if (res.ok) {
        const copy = res.clone();
        cacheUpd = caches.open(CACHE).then(async cache => {
          // Ανοίξαμε την αποθηκευμένη έκδοση (αργό σήμα); αν η νέα διαφέρει,
          // ειδοποίησε την εφαρμογή να δείξει «Νέα έκδοση διαθέσιμη».
          const old = servedCache ? await cache.match('/index.html') : null;
          const changed = old ? (await old.text()) !== (await copy.clone().text()) : false;
          await cache.put('/index.html', copy);
          if (changed) {
            const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
            all.forEach(c => c.postMessage({ type: 'newVersion' }));
          }
        }).catch(() => {});
        return res;
      }
      // 404/500 κ.λπ. → μη δείχνεις το ωμό σφάλμα· δώσε το cached app,
      // αλλιώς τη σελίδα «Αναβάθμιση σε εξέλιξη».
      return htmlFallback();
    }).catch(() => { netDone = true; return htmlFallback(); });   // offline / δικτυακό σφάλμα
    // Αδύναμο σήμα (το κινητό «φαίνεται» συνδεδεμένο αλλά δεν περνάνε δεδομένα):
    // μετά από 2,5″ δείξε την αποθηκευμένη εφαρμογή αντί να μένει κολλημένη η οθόνη.
    // Το δίκτυο συνεχίζει στο παρασκήνιο και ανανεώνει το cache για το επόμενο άνοιγμα.
    const slow = new Promise(r => setTimeout(r, 2500))
      .then(() => caches.match('/index.html').then(c => {
        if (c && !netDone) { servedCache = true; return c; }
        return net;
      }));
    e.respondWith(Promise.race([net, slow]));
    e.waitUntil(net.then(() => cacheUpd).catch(() => {}));
    return;
  }

  // Static assets (βιβλιοθήκες/fonts) — cache-first, fallback network
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(res => {
        // Κλωνοποίηση ΠΡΙΝ οποιαδήποτε χρήση του body. Αποκλείουμε μόνο opaque responses.
        if (res && res.ok && e.request.method === 'GET' && res.type !== 'opaque') {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(e.request, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});

// Πάτημα σε ειδοποίηση υπενθύμισης → άνοιγμα της εφαρμογής στο ραντεβού
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.ergId;
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = all.find(w => w.url.startsWith(self.registration.scope)) || all[0];
    if (c) { await c.focus(); if (id) c.postMessage({ type: 'openErg', id }); return; }
    await clients.openWindow('/' + (id ? '#erg=' + id : ''));
  })());
});