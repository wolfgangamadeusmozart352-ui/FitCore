/* FitCore – opravy a podpora APK. Načíst jako POSLEDNÍ skript před </body>. */
(() => {
const Cap = window.Capacitor, native = !!Cap?.isNativePlatform?.(), P = Cap?.Plugins || {};

/* 1. Přechod na nový den */
function roll() {
  const t = todayStr();
  if (state.day === t) return false;
  if (state.day && state.day < t) {
    const n = state.habits.length;
    state.habitHistory[state.day] = n ? state.habits.filter(h => h.done).length / n : 0;
    const gap = state.day !== dateStrOffset(1);
    state.habits.forEach(h => { h.streak = !gap && h.done ? h.streak + 1 : 0; h.done = false; });
    state.nutritionHistory = { ...state.nutritionHistory, [state.day]: state.nutritionEntries };
    state.nutritionEntries = [];
    state.waterMl = 0;
    state.supplements.forEach(s => s.done = false);
    state.checkIn.savedAt = formatDateCZ(state.day);
    state.notifFired = {};
    const now = new Date();
    Object.assign(state, { selectedCalendarDate: t, calendarMonth: now.getMonth(), calendarYear: now.getFullYear() });
  }
  state.day = t; saveState();
  const b = state.notifSettings?.backupReminder;
  if (b?.on && state.notifSettings.masterEnabled && (!state.lastBackup || Date.now() - new Date(state.lastBackup) > b.everyDays * 864e5))
    setTimeout(() => showToast('💾 Je čas zálohovat data (Já → Nastavení)', true), 1500);
  return true;
}

/* 2. Psaní do polí už neztrácí kurzor */
function keepFocus(fn) {
  return (...args) => {
    const a = document.activeElement, key = a?.tagName === 'INPUT' && a.type !== 'range' && a.getAttribute('oninput');
    fn(...args);
    if (!key) return;
    const next = [...document.querySelectorAll('input[oninput]')].find(n => n.getAttribute('oninput') === key);
    if (next) { next.replaceWith(a); a.focus(); }
  };
}
const baseRender = render;
render = keepFocus((...a) => {
  roll(); baseRender(...a);
  const file = document.querySelector('input[accept=".json"]');
  if (file) file.accept = '.json,application/json';
});
renderPlateCalculatorModal = keepFocus(renderPlateCalculatorModal);
const food = keepFocus(renderFoodPreviewModal);
renderFoodPreviewModal = () => {
  food();
  const r = document.querySelector('#modal-content input[type=range]');
  if (!r) return;
  r.oninput = () => { _previewGrams = Number(r.value); document.querySelector('#modal-content input[type=number]').value = r.value; };
  r.onchange = () => renderFoodPreviewModal();
};

/* 3. Tréninky a váha */
const guard = fn => (...a) => {
  if (!state.activeWorkout) return fn(...a);
  closeModal(); openActiveWorkoutScreen(); showToast('Nejdřív dokonči nebo zruš rozjetý trénink', true);
};
startWorkoutFromTemplate = guard(startWorkoutFromTemplate);
startEmptyWorkout = guard(startEmptyWorkout);
repeatWorkout = guard(repeatWorkout);
const finish = finishWorkout;
finishWorkout = () => {
  const w = state.activeWorkout; if (!w) return;
  if (!w.exercises.some(e => e.sets.some(s => s.done))) return showToast('Odškrtni aspoň jednu sérii', true);
  w.exercises = w.exercises.map(e => ({ ...e, sets: e.sets.filter(s => s.done) })).filter(e => e.sets.length);
  finish();
};
const weight = logBodyWeight;
logBodyWeight = () => {
  if (Number(document.getElementById('new-weight-kg').value) >= 30) state.weightLog = state.weightLog.filter(x => x.date !== todayStr());
  weight();
};
if (state.restTimer.flashed) skipRestTimer();
setInterval(() => { if (roll()) render(); }, 60000);

/* 4. Bezpečné okraje displeje */
document.querySelector('meta[name=viewport]').content += ', viewport-fit=cover';
const css = document.createElement('style');
css.textContent = `header{padding-top:calc(.75rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))!important}
nav{padding-bottom:calc(.375rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))!important}`;
document.head.append(css);

/* 5. Jen v APK */
if (!native) return;
const { LocalNotifications: LN, Filesystem, Share, App } = P;

window.exportData = async () => {
  try {
    const data = { ...state, lastBackup: new Date().toISOString() }; delete data.cardioSim;
    if (!document.getElementById('bk-photos').checked) ['photos', 'comparePhotoA', 'comparePhotoB'].forEach(k => delete data[k]);
    const { uri } = await Filesystem.writeFile({ path: `fitcore-zaloha-${todayStr()}.json`, data: JSON.stringify({ app: 'FitCore', version: 1, data }), directory: 'CACHE', encoding: 'utf8' });
    await Share.share({ title: 'Záloha FitCore', files: [uri] });
    state.lastBackup = data.lastBackup; saveState(); render();
  } catch (e) { showToast('Záloha nebyla uložena', true); }
};

App?.addListener('backButton', () => {
  const modal = document.getElementById('modal-root');
  if (!modal.classList.contains('hidden')) closeModal();
  else if (state.activeTab !== 'dashboard') switchTab('dashboard');
  else App.exitApp();
});

window.requestNotifPermission = async () => {
  const r = await LN.requestPermissions();
  showToast(r.display === 'granted' ? 'Oznámení povolena' : 'Oznámení jsou zakázaná', r.display !== 'granted');
};
LN?.requestPermissions();

const IDS = Array.from({ length: 80 }, (_, i) => ({ id: i + 1 }));
async function plan() {
  await LN.cancel({ notifications: IDS });
  const ns = state.notifSettings, list = [];
  if (document.visibilityState !== 'hidden' || !ns?.masterEnabled) return;
  const min = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const quiet = d => {
    const q = ns.quietHours, c = d.getHours() * 60 + d.getMinutes(), a = min(q.from), b = min(q.to);
    return q.on && (a <= b ? c >= a && c < b : c >= a || c < b);
  };
  const add = (at, title, body, always) => {
    if (at > Date.now() && (always || !quiet(at)) && list.length < 80) list.push({ id: list.length + 1, title, body, schedule: { at, allowWhileIdle: true } });
  };
  if (state.restTimer.active && ns.restEnd.on) add(new Date(state.restTimer.endsAt), '⏱ Pauza skončila!', 'Čas na další sérii.', true);
  const w = state.activeWorkout;
  if (w && ns.forgottenWorkout.on) add(new Date(w.startedAt + ns.forgottenWorkout.afterMin * 60000), '🏋️ Stále probíhá trénink', 'Nezapomeň ho uložit.', true);
  for (let i = 0; i < 7; i++) {
    const day = (key, time, title, body, needed = true) => {
      if (!ns[key].on || (i === 0 && !needed)) return;
      const d = new Date(), [h, m] = (time || ns[key].time).split(':').map(Number);
      d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0);
      if (key !== 'weeklyRecap' || d.getDay() === 0) add(d, title, body);
    };
    const supp = state.supplements.some(s => !s.done);
    day('morningCheckIn', null, '☀️ Ranní check-in', 'Zapiš váhu a spánek.', !state.weightLog.some(x => x.date === todayStr()));
    day('supplementsMorning', null, '💊 Ranní suplementy', 'Zkontroluj suplementy.', supp);
    day('supplementsEvening', null, '🌙 Večerní suplementy', 'Zkontroluj suplementy.', supp);
    day('hydration', ns.hydration.time1, '💧 Pitný režim', 'Dej si sklenici vody.', state.waterMl < state.waterTargetMl * 0.5);
    day('hydration', ns.hydration.time2, '💧 Pitný režim', 'Dej si sklenici vody.', state.waterMl < state.waterTargetMl * 0.8);
    day('eveningSummary', null, '🌙 Večerní kontrola', 'Zkontroluj bílkoviny a návyky.');
    day('weeklyRecap', null, '📊 Týdenní shrnutí', 'Podívej se na svalovou mapu.');
  }
  if (list.length) await LN.schedule({ notifications: list });
}
if (LN) document.addEventListener('visibilitychange', () => plan().catch(console.warn));
})();
