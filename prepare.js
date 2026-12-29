const fs = require('fs');
(async () => {
  const res = await fetch('https://cdn.tailwindcss.com');
  if (!res.ok) throw new Error('Tailwind se nepodařilo stáhnout');
  fs.writeFileSync('www/tailwind.js', await res.text());
  let h = fs.readFileSync('www/index.html', 'utf8').replace(/https:\/\/cdn\.tailwindcss\.com/g, 'tailwind.js');
  const add = ['fitcore-opravy.js', 'fitcore-realne.js'].filter(f => !h.includes(f)).map(f => `<script src="${f}"></script>\n`).join('');
  const i = h.lastIndexOf('</body>');
  if (i < 0) throw new Error('V index.html chybí </body>');
  fs.writeFileSync('www/index.html', h.slice(0, i) + add + h.slice(i));
  const m = 'android/app/src/main/AndroidManifest.xml';
  let x = fs.readFileSync(m, 'utf8');
  const perms = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS', 'SCHEDULE_EXACT_ALARM']
    .filter(p => !x.includes(`android.permission.${p}"`)).map(p => `    <uses-permission android:name="android.permission.${p}" />\n`).join('');
  fs.writeFileSync(m, x.replace('</manifest>', perms + '</manifest>'));
})();
