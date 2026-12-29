/* FitCore – skutečné GPS, skutečný skener kódů a čistý start */
(() => {
const P = window.Capacitor?.Plugins || {}, native = !!window.Capacitor?.isNativePlatform?.();
const Geo = P.BackgroundGeolocation, Scan = P.BarcodeScanner;

/* Při první instalaci smazat ukázková data */
if (native && !localStorage.getItem('fitcore_clean')) {
  Object.assign(state, { workouts: [], cardioActivities: [], nutritionEntries: [], weightLog: [], photos: [], todos: [], habitHistory: {}, waterMl: 0, selectedCardioId: null, unlockedAchievements: {}, achievementDays: { protein: [], clean: [], start: todayStr() } });
  state.habits.forEach(h => { h.done = false; h.streak = 0; });
  state.supplements.forEach(s => s.done = false);
  state.checklists.forEach(c => c.items.forEach(i => i.done = false));
  localStorage.setItem('fitcore_clean', '1'); saveState();
}

/* GPS */
let sport = 'Běh', last = null, watch = null;
const secs = r => ((r.pausedAt || Date.now()) - r.start - r.paused) / 1000;
const meters = (a, b) => {
  const k = Math.PI / 180, x = Math.sin((b.latitude - a.latitude) * k / 2), y = Math.sin((b.longitude - a.longitude) * k / 2);
  return 12742000 * Math.asin(Math.sqrt(x * x + Math.cos(a.latitude * k) * Math.cos(b.latitude * k) * y * y));
};
function onPos(p) {
  const r = state.run;
  if (!p || !r || r.pausedAt || p.accuracy > 30) return;
  const t = p.time || Date.now();
  if (last) {
    const d = meters(last, p);
    if (d < 4) return;
    if (d / Math.max(1, (t - last.t) / 1000) > 25) return; // skok GPS
    r.dist += d;
  }
  last = { latitude: p.latitude, longitude: p.longitude, t };
  if (p.altitude != null) {
    if (r.alt == null) r.alt = r.splitAlt = p.altitude;
    const diff = p.altitude - r.alt;
    if (Math.abs(diff) >= 4) { diff > 0 ? r.gain += diff : r.loss -= diff; r.alt = p.altitude; }
  }
  r.pts.push([p.latitude, p.longitude, Math.round(r.alt || 0)]);
  if (r.dist >= (r.splits.length + 1) * 1000) {
    const now = secs(r), km = r.splits.length + 1;
    r.splits.push({ km, paceSec: Math.round(now - r.splitTime), elevDiff: Math.round((r.alt || 0) - (r.splitAlt || 0)) });
    r.splitTime = now; r.splitAlt = r.alt; state.cardioSim.splits = r.splits;
    showToast(`🏃 Dokončen ${km}. km!`);
  }
  saveState();
}
async function startGps() {
  last = null;
  const fail = () => showToast('Povol aplikaci přesnou polohu', true);
  if (native && Geo) {
    await Geo.stop().catch(() => {});
    await Geo.start({ backgroundTitle: 'FitCore zaznamenává trasu', backgroundMessage: 'GPS záznam běží', requestPermissions: true, stale: false, distanceFilter: 4 }, (p, e) => e ? fail() : onPos(p));
  } else {
    navigator.geolocation.clearWatch(watch);
    watch = navigator.geolocation.watchPosition(x => onPos({ ...x.coords.toJSON?.(), latitude: x.coords.latitude, longitude: x.coords.longitude, accuracy: x.coords.accuracy, altitude: x.coords.altitude, time: x.timestamp }), fail, { enableHighAccuracy: true });
  }
}
const stopGps = () => native && Geo ? Geo.stop().catch(() => {}) : navigator.geolocation.clearWatch(watch);

window.runSport = s => { sport = s; render(); };
window.runStart = () => {
  state.run = { sport, start: Date.now(), paused: 0, pausedAt: 0, dist: 0, gain: 0, loss: 0, alt: null, pts: [], splits: [], splitTime: 0, splitAlt: null };
  saveState(); render(); startGps();
};
window.runPause = () => {
  const r = state.run;
  if (r.pausedAt) { r.paused += Date.now() - r.pausedAt; r.pausedAt = 0; startGps(); }
  else { r.pausedAt = Date.now(); stopGps(); }
  saveState(); render();
};
window.runEnd = save => {
  const r = state.run;
  if (save && (r.dist < 20 || r.pts.length < 2)) return showToast('Zatím není co uložit', true);
  stopGps();
  if (save) {
    const step = Math.max(1, Math.ceil(r.pts.length / 40));
    const a = { id: 'c_' + Date.now(), sport: r.sport, date: todayStr(), distanceKm: +(r.dist / 1000).toFixed(2), durationSec: Math.round(secs(r)), elevGain: Math.round(r.gain), elevLoss: Math.round(r.loss), points: r.pts.filter((_, i) => i % step === 0 || i === r.pts.length - 1).map(p => ({ x: 0, y: 0, elev: p[2] })), route: r.pts, splits: r.splits };
    state.cardioActivities.unshift(a); state.selectedCardioId = a.id;
  }
  delete state.run; saveState();
  window.checkAchievements?.(); render();
};
function line(pts) {
  if (pts.length < 2) return '<div class="h-40 flex items-center justify-center text-xs text-slate-500">Čekám na GPS signál…</div>';
  const k = Math.cos(pts[0][0] * Math.PI / 180), xs = pts.map(p => p[1] * k), ys = pts.map(p => p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), s = 150 / Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 1e-5);
  return `<svg viewBox="-10 -10 170 170" class="w-full h-40"><polyline points="${pts.map((p, i) => `${(xs[i] - x0) * s},${150 - (ys[i] - y0) * s}`).join(' ')}" fill="none" stroke="#3b82f6" stroke-width="3" stroke-linejoin="round"/></svg>`;
}
const stats = r => [['Vzdálenost', (r.dist / 1000).toFixed(2) + ' km'], ['Čas', formatMMSS(secs(r))], ['Tempo', formatPace(r.dist > 50 ? secs(r) / (r.dist / 1000) : 0)], ['Převýšení', '+' + Math.round(r.gain) + ' m']]
  .map(([l, v]) => `<div class="p-2 rounded-xl bg-[#0b1120]"><div class="text-[10px] text-slate-400">${l}</div><div class="text-[11px] font-black">${v}</div></div>`).join('');
const b = 'py-3 rounded-2xl text-xs font-extrabold ';
renderCardioTab = () => {
  const r = state.run, sel = state.cardioActivities.find(a => a.id === state.selectedCardioId) || state.cardioActivities[0];
  return `<section class="p-4 rounded-3xl bg-[#111827] border border-[#1e293b] space-y-3">
  ${r ? `<div class="text-xs font-bold text-emerald-400">● ${r.sport} ${r.pausedAt ? '– pauza' : '– záznam běží'}</div><div id="run-map" class="rounded-2xl bg-[#0b1120]">${line(r.pts)}</div><div id="run-stats" class="grid grid-cols-4 gap-2 text-center">${stats(r)}</div>
    <div class="grid grid-cols-2 gap-2"><button onclick="runPause()" class="${b}bg-amber-400 text-[#0b1120]">${r.pausedAt ? '▶ Pokračovat' : '⏸ Pauza'}</button><button onclick="runEnd(true)" class="${b}bg-emerald-400 text-[#0b1120]">✓ Uložit</button></div>
    <button onclick="runEnd(false)" class="w-full text-[11px] text-slate-500">Zahodit záznam</button>`
    : `<div class="flex gap-1">${['Běh', 'Kolo', 'Chůze'].map(s => `<button onclick="runSport('${s}')" class="flex-1 py-2 rounded-xl text-xs font-bold ${sport === s ? 'bg-blue-500' : 'bg-[#0b1120] text-slate-400'}">${s}</button>`).join('')}</div><button onclick="runStart()" class="w-full ${b}bg-blue-500">▶ Spustit GPS záznam</button>`}
  </section>
  <div class="flex gap-2 overflow-x-auto">${state.cardioActivities.map(a => `<button onclick="state.selectedCardioId='${a.id}'; render();" class="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border ${sel.id === a.id ? 'border-blue-400' : 'border-[#1e293b]'}">${a.sport} · ${a.distanceKm.toFixed(2)} km</button>`).join('')}</div>
  ${sel?.route ? `<div class="rounded-2xl bg-[#111827]">${line(sel.route)}</div>` : ''}${sel ? renderCardioDetail(sel) : ''}`;
};
setInterval(() => {
  const r = state.run, el = document.getElementById('run-stats');
  if (!r || !el) return;
  el.innerHTML = stats(r); document.getElementById('run-map').innerHTML = line(r.pts);
}, 1000);
if (state.run && !state.run.pausedAt) startGps();

/* Skener + Open Food Facts */
window.lookupCode = async code => {
  code = String(code).replace(/\D/g, '');
  if (!code) return;
  const own = state.customFoods.find(f => f.barcode === code);
  if (own) return openFoodPreview(own.id);
  try {
    showToast('Hledám produkt…');
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,brands,nutriments`);
    const p = (await res.json()).product, n = p?.nutriments;
    if (n?.['energy-kcal_100g'] == null) { openCustomFoodModal(); return showToast('Produkt nebo jeho hodnoty chybí, zadej je ručně', true); }
    const clean = s => String(s || '').replace(/[<>"'`\\]/g, '’');
    const v = k => Number(n[k + '_100g']) || 0;
    const food = { id: 'cf_' + Date.now(), barcode: code, name: clean(p.product_name) || 'Produkt ' + code, brand: clean(p.brands), kcal: v('energy-kcal'), p: v('proteins'), c: v('carbohydrates'), sugar: v('sugars'), f: v('fat'), salt: v('salt'), defaultG: 100 };
    state.customFoods.unshift(food); saveState(); openFoodPreview(food.id);
    if (['proteins', 'sugars', 'salt'].some(k => n[k + '_100g'] == null)) showToast('Některé hodnoty chybí, zkontroluj obal', true);
  } catch (e) { showToast('Hledání selhalo, zkontroluj internet', true); }
};
window.scanCode = async () => {
  try {
    if (!(await Scan.isGoogleBarcodeScannerModuleAvailable()).available) {
      await Scan.installGoogleBarcodeScannerModule();
      return showToast('Stahuje se modul skeneru, za chvíli to zkus znovu');
    }
    const code = (await Scan.scan()).barcodes[0]?.rawValue;
    if (code) lookupCode(code);
  } catch (e) { showToast('Skenování bylo zrušeno nebo selhalo', true); }
};
openBarcodeScannerModal = () => openModal(`<div class="space-y-3"><div class="flex justify-between"><h3 class="font-extrabold">Skener čárových kódů</h3><button onclick="closeModal()">✕</button></div>
  ${native && Scan ? `<button onclick="scanCode()" class="w-full ${b}bg-blue-500">📷 Naskenovat fotoaparátem</button>` : ''}
  <input id="ean" inputmode="numeric" placeholder="Nebo opiš číslo pod kódem" class="w-full bg-[#0b1120] border border-[#1e293b] rounded-xl px-3 py-2 text-xs text-white">
  <button onclick="lookupCode(document.getElementById('ean').value)" class="w-full ${b}bg-slate-800">Vyhledat</button>
  <p class="text-[10px] text-slate-500">Údaje pocházejí z databáze Open Food Facts.</p></div>`);
})();
