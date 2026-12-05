// v2 opens light, like the poster. The theme toggle still works and is remembered.
try { if (!localStorage.getItem('foodlens.theme')) localStorage.setItem('foodlens.theme', 'light'); } catch (_e) {}
