// FoodLens v2: consumer layer on top of the shared /static/script.js.
// Scan-on-pick, food-first result with full nutrition, a plates grid with
// detail pages (old plates backfilled from the dish library), custom
// "things I avoid", and every v1 model tool under "How we got this".
// script.js stays untouched.
(() => {
  const el = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(s == null ? '' : s);
  const DEFAULT_ALLERGIES = ['peanuts', 'nuts', 'dairy', 'gluten', 'egg', 'soy', 'sesame', 'fish', 'shellfish'];
  const pretty = (s) => String(s || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const keyOf = (s) => String(s || '').trim().toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const fmt = (n) => (n >= 10000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(n)));
  const SERVINGS = [[0.5, 'Half'], [1, 'One'], [2, 'Two']];
  const MEAT = ['beef', 'pork', 'chicken', 'lamb', 'veal', 'duck', 'turkey', 'bacon', 'ham', 'prosciutto', 'pancetta', 'guanciale', 'sausage', 'pepperoni', 'chorizo', 'meat', 'steak', 'rib', 'fish', 'salmon', 'tuna', 'anchov', 'cod', 'shrimp', 'prawn', 'crab', 'lobster', 'clam', 'mussel', 'oyster', 'scallop', 'squid', 'calamari', 'octopus', 'snail', 'escargot', 'foie', 'liver', 'gelatin', 'bonito', 'dashi', 'fish sauce', 'broth', 'stock'];
  const ANIMAL = ['egg', 'milk', 'cream', 'cheese', 'butter', 'yogurt', 'yoghurt', 'honey', 'mayo', 'ghee', 'custard', 'mascarpone', 'ricotta', 'mozzarella', 'parmesan', 'feta', 'paneer', 'ice cream', 'aioli', 'hollandaise'];

  /* ---------- Dish library (recipe + nutrition), loaded once ---------- */
  let FOODS = null;
  const foodsReady = fetch('/api/foods')
    .then((r) => (r.ok ? r.json() : {}))
    .then((d) => { FOODS = d || {}; return FOODS; })
    .catch(() => { FOODS = {}; return FOODS; });
  const lookup = (cls, name) => (FOODS && (FOODS[keyOf(cls)] || FOODS[keyOf(name)])) || null;

  /* ---------- Links ---------- */
  document.addEventListener('click', (e) => {
    const plate = e.target.closest('[data-plate]');
    if (plate) { e.preventDefault(); openPlate(Number(plate.dataset.plate)); return; }
    const serving = e.target.closest('[data-serving]');
    if (serving) { setServing(serving.closest('.nutri'), Number(serving.dataset.serving)); return; }
    const go = e.target.closest('[data-go]');
    if (!go) return;
    e.preventDefault();
    if (go.dataset.go === 'scan' && typeof resetScan === 'function') resetScan();
    navigate(go.dataset.go);
  });

  /* ---------- Scan as soon as a photo is picked ---------- */
  const baseHandleFile = window.handleFile;
  window.handleFile = function (file) {
    baseHandleFile(file);
    if (file && selectedFile === file) setTimeout(() => analyze(false), 60);
  };

  /* ---------- Shared bits ---------- */
  function customAvoids() {
    return (foodProfile.allergies || []).filter((a) => !DEFAULT_ALLERGIES.includes(a));
  }
  function avoidHits(ingredients, allergens) {
    const hay = [...(ingredients || []), ...(allergens || [])].map((s) => String(s).toLowerCase());
    return customAvoids().filter((t) => hay.some((h) => h.includes(t)));
  }
  function when(ts) {
    const d = new Date(ts), now = new Date();
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
    if (days === 0) return `Today, ${time}`;
    if (days === 1) return `Yesterday, ${time}`;
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }

  /* ---------- Nutrition ---------- */
  // Simple, explainable 1-10 score per serving: protein and fiber lift it,
  // sugar, salt, heavy fat and big portions pull it down.
  function healthScore(n) {
    const kcal = n.calories || 0;
    if (!kcal || n.protein_g == null) return null;
    const pShare = (n.protein_g * 4) / kcal, fShare = (n.fat_g * 9) / kcal;
    let s = 6;
    s += pShare >= 0.25 ? 2 : pShare >= 0.15 ? 1 : 0;
    s += n.fiber_g >= 6 ? 1.5 : n.fiber_g >= 3 ? 0.5 : 0;
    s -= n.sugar_g >= 30 ? 2.5 : n.sugar_g >= 15 ? 1.5 : n.sugar_g >= 8 ? 0.5 : 0;
    s -= n.sodium_mg >= 1300 ? 2 : n.sodium_mg >= 900 ? 1 : 0;
    if (fShare >= 0.45 && pShare < 0.2) s -= 1;
    if (pShare < 0.1) s -= 0.5;
    s += kcal >= 600 ? -1 : kcal <= 250 ? 0.5 : 0;
    const score = Math.max(1, Math.min(10, Math.round(s)));
    const label = score >= 8 ? 'Great pick' : score >= 6 ? 'Good balance' : score >= 4 ? 'Fine now and then' : 'A treat';
    const good = [], bad = [];
    if (pShare >= 0.25 || n.protein_g >= 25) good.push('High protein');
    if (n.fiber_g >= 5) good.push('Good fiber');
    if (kcal <= 250) good.push('Light');
    if (n.sugar_g >= 20) bad.push('High sugar');
    if (n.sodium_mg >= 1000) bad.push('Salty');
    if (fShare >= 0.55) bad.push('Rich');
    if (kcal >= 600) bad.push('Big portion');
    return { score, label, good, bad };
  }
  function dietFit(n) {
    const ings = (n.ingredients || []).map((s) => String(s).toLowerCase());
    const al = (n.allergens || []).map((s) => String(s).toLowerCase());
    const has = (list) => ings.some((i) => list.some((t) => i.includes(t)));
    const veg = !has(MEAT) && !al.some((a) => a === 'fish' || a === 'shellfish');
    const vegan = veg && !has(ANIMAL) && !al.some((a) => a === 'dairy' || a === 'egg');
    const out = [];
    if (vegan) out.push('Vegan'); else if (veg) out.push('Vegetarian');
    if (n.carbs_g != null && n.carbs_g <= 15) out.push('Low carb');
    if (!al.includes('gluten') && al.length + ings.length > 0 && !has(['bread', 'flour', 'pasta', 'noodle', 'bun', 'tortilla', 'pastry', 'crust'])) out.push('No gluten listed');
    return out;
  }
  function nutritionHtml(n, mult) {
    const m = mult || 1;
    const kcal = n.calories ? Math.round(n.calories * m) : null;
    const hasMacros = n.protein_g != null;
    const head = `
      <div class="nutri-head">
        <h3 class="block-title" id="nutriTitle">Nutrition</h3>
        ${hasMacros ? `<div class="seg" role="group" aria-label="Serving size">${SERVINGS.map(([v, l]) => `<button type="button" data-serving="${v}" aria-pressed="${v === m}">${l}</button>`).join('')}</div>` : ''}
      </div>`;
    const sub = [n.category, n.serving ? `${m === 1 ? n.serving : m === 0.5 ? `Half of ${n.serving.replace(/^1 /, 'a ')}` : `Two servings, ${n.serving} each`}` : '', n.grams ? `about ${fmt(n.grams * m)} g` : '']
      .filter(Boolean).map(esc).join(' <span aria-hidden="true">·</span> ');
    if (!kcal && !hasMacros) {
      return `${head}<p class="fine">We do not have nutrition for this dish yet.</p>`;
    }
    const hs = healthScore(n);
    const top = `
      <div class="nutri-top">
        <div class="kcal"><b>${kcal ? fmt(kcal) : '-'}</b><span>kcal</span></div>
        ${hs ? `<div class="score s${hs.score >= 8 ? 'a' : hs.score >= 6 ? 'b' : hs.score >= 4 ? 'c' : 'd'}"><b>${hs.score}<small>/10</small></b><span>${esc(hs.label)}</span></div>` : ''}
      </div>`;
    if (!hasMacros) return `${head}<p class="nutri-sub">${sub}</p>${top}<p class="fine">Estimate for a typical serving.</p>`;
    const p = Math.round(n.protein_g * m), c = Math.round(n.carbs_g * m), f = Math.round(n.fat_g * m);
    const kp = n.protein_g * 4, kc = n.carbs_g * 4, kf = n.fat_g * 9, kt = kp + kc + kf || 1;
    const pct = (x) => Math.round((x / kt) * 100);
    const macro = (cls, label, g, share) => `<div class="mac ${cls}"><span><i></i>${label}</span><b>${fmt(g)}<small> g</small></b><em>${share}% of calories</em></div>`;
    const rows = [
      ['Fiber', `${fmt(n.fiber_g * m)} g`, n.fiber_g >= 5 ? 'good' : ''],
      ['Sugar', `${fmt(n.sugar_g * m)} g`, n.sugar_g >= 20 ? 'high' : ''],
      ['Sodium', `${fmt(n.sodium_mg * m)} mg`, n.sodium_mg >= 1000 ? 'high' : ''],
    ].map(([k, v, t]) => `<div class="${t}"><dt>${k}</dt><dd>${v}${t === 'high' ? '<small>High</small>' : t === 'good' ? '<small>Good</small>' : ''}</dd></div>`).join('');
    const tags = [...(hs ? hs.good.map((t) => [t, 'good']) : []), ...dietFit(n).map((t) => [t, '']), ...(hs ? hs.bad.map((t) => [t, 'bad']) : [])]
      .map(([t, k]) => `<span class="tag ${k}">${esc(t)}</span>`).join('');
    return `${head}
      <p class="nutri-sub">${sub}</p>
      ${top}
      <div class="macro-bar" role="img" aria-label="Calories from protein ${pct(kp)}%, carbs ${pct(kc)}%, fat ${pct(kf)}%">
        <span class="p" style="width:${pct(kp)}%"></span><span class="c" style="width:${pct(kc)}%"></span><span class="f" style="width:${pct(kf)}%"></span>
      </div>
      <div class="macros">${macro('p', 'Protein', p, pct(kp))}${macro('c', 'Carbs', c, pct(kc))}${macro('f', 'Fat', f, pct(kf))}</div>
      <dl class="nutri-rows">${rows}</dl>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
      <p class="fine">Estimates for a typical restaurant serving. Recipes and portions vary.</p>`;
  }
  const nutriData = new WeakMap();
  function fillNutrition(box, n, mult) {
    if (!box) return;
    nutriData.set(box, n);
    box.innerHTML = nutritionHtml(n, mult);
    box.classList.remove('hidden');
  }
  function setServing(box, mult) {
    const n = box && nutriData.get(box);
    if (n) fillNutrition(box, n, mult);
  }
  function allergenText(list) {
    const a = (list || []).filter(Boolean);
    return a.length ? `<b>Contains</b> ${a.map(esc).join(', ')}` : '';
  }

  /* ---------- Result ---------- */
  const baseRender = window.renderResults;
  window.renderResults = function (data) {
    baseRender(data);
    const conf = data.top?.[0] ? Math.round(data.top[0].prob * 100) : 0;
    const threshold = Number(el('thresholdRange').value) || 45;
    el('results').querySelector('.results-title').textContent = conf < threshold ? 'Our best guess' : 'Looks like';
    el('results').classList.toggle('unsure', conf < threshold);

    const info = data.ingredients || {};
    const box = el('nutrition');
    const paint = () => fillNutrition(box, { ...info, ...(lookup(data.lead_class, data.lead_name) || {}), ...info }, 1);
    paint();
    if (!FOODS) foodsReady.then(() => { if (lastPrediction === data) paint(); });

    const line = el('allergenLine');
    line.innerHTML = allergenText(info.allergens);
    line.classList.toggle('hidden', !line.innerHTML);

    const guard = el('guardrailResult');
    const hits = avoidHits(info.ingredients, info.allergens);
    if (hits.length && !guard.classList.contains('danger')) {
      guard.className = 'guardrail-result danger';
      guard.innerHTML = `<b>Heads up.</b> This dish usually has ${hits.map(esc).join(', ')}. Check before you eat.`;
    } else if (guard.classList.contains('neutral')) {
      guard.innerHTML = 'Avoid something? <button type="button" data-go="profile">Tell us</button> and we will flag it.';
    }
    renderHow(data, conf);
    setTimeout(() => {
      const top = el('previewCard').getBoundingClientRect().top + window.scrollY - 72;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }, 120);
  };

  /* ---------- How we got this ---------- */
  function renderHow(data, conf) {
    el('howPanel').open = false;
    const top = data.top || [];
    const lead = top[0]?.name || 'this dish';
    const gap = top[1] ? Math.round((top[0].prob - top[1].prob) * 100) : conf;
    el('howLead').textContent = conf >= 70
      ? `We are confident. ${lead} was a clear match, ${gap} points ahead of the next guess.`
      : conf >= 45
        ? `A likely match. ${lead} shares a look with ${top[1]?.name || 'other dishes'}, so check the guesses below the name.`
        : 'We are not sure about this one. Treat the names as guesses, and tell us the right dish so we get better.';
    const run = data.inference || {};
    const unc = data.uncertainty || {};
    const q = data.image_quality || {};
    const light = q.brightness == null ? '' : q.brightness < 45 ? 'Too dark' : q.brightness > 220 ? 'Too bright' : 'Good';
    const sharp = q.edge_energy == null ? '' : q.edge_energy < 5 ? 'Soft' : 'Sharp';
    const stats = [
      ['Certainty', `${conf}%`],
      ['Lead over next guess', `${gap} points`],
      ['Views averaged', `${Number(run.tta_views || 1)}`],
      ['Time', run.latency_ms ? `${Math.round(run.latency_ms)} ms` : ''],
      ['Spread of guesses', unc.normalized_entropy != null ? `${Number(unc.normalized_entropy).toFixed(2)} (${unc.interpretation || 'n/a'})` : ''],
      ['Photo', q.width ? `${q.width} x ${q.height}` : ''],
      ['Lighting', light],
      ['Sharpness', sharp],
    ].filter(([, v]) => v);
    el('howStats').innerHTML = stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
    el('gradcamResult').classList.add('hidden');
    el('ttaComparison').classList.add('hidden');
    el('modelToolStatus').textContent = '';
  }
  // Plain-language status for the shared tools
  new MutationObserver(() => {
    const s = el('modelToolStatus');
    const t = s.textContent;
    const map = {
      'Computing Grad-CAM': 'Finding the parts of the photo that mattered...',
      'Grad-CAM generated': 'Warmer areas mattered more for the answer.',
      'Running single-view': 'Checking one view against three...',
      'Comparison complete': 'Three views cost a little time and usually give a steadier answer.',
      'Prediction report downloaded': 'Report saved to your downloads.',
    };
    const hit = Object.keys(map).find((k) => t.startsWith(k));
    if (hit && t !== map[hit]) s.textContent = map[hit];
  }).observe(el('modelToolStatus'), { childList: true, characterData: true, subtree: true });

  /* ---------- Scan settings persist ---------- */
  try {
    const saved = JSON.parse(localStorage.getItem('foodlens.scanSettings') || '{}');
    if (typeof saved.tta === 'boolean') el('ttaToggle').checked = saved.tta;
    if (saved.threshold) { el('thresholdRange').value = saved.threshold; el('thresholdValue').textContent = `${saved.threshold}%`; }
  } catch (_e) { /* ignore */ }
  const saveSettings = () => {
    try { localStorage.setItem('foodlens.scanSettings', JSON.stringify({ tta: el('ttaToggle').checked, threshold: Number(el('thresholdRange').value) })); } catch (_e) { /* ignore */ }
  };
  el('ttaToggle').addEventListener('change', saveSettings);
  el('thresholdRange').addEventListener('change', saveSettings);

  /* ---------- Correction on the result updates the plate too ---------- */
  el('btnFeedbackSubmit').addEventListener('click', () => {
    const cls = el('feedbackClass').value;
    if (!cls || !lastPrediction || cls === lastPrediction.lead_class) return;
    const rec = history[0];
    if (rec && rec.cls === lastPrediction.lead_class) relabel(rec, cls);
    const n = lookup(cls) || {};
    const label = el('topPredictions').querySelector('.pred-row .pred-label');
    if (label) label.textContent = pretty(cls);
    el('results').classList.add('fixed');
    el('results').querySelector('.results-title').textContent = 'You said it is';
    fillNutrition(el('nutrition'), n, 1);
    el('ingredientsList').innerHTML = (n.ingredients || []).map((i) => `<span class="ing-tag">${esc(i)}</span>`).join('');
    const line = el('allergenLine');
    line.innerHTML = allergenText(n.allergens);
    line.classList.toggle('hidden', !line.innerHTML);
    configureNearbyLink(pretty(cls));
  });

  /* ---------- Plates: save the full result ---------- */
  function thumbFrom(file, maxSide) {
    return new Promise((resolve) => {
      if (!file) return resolve('');
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); resolve(''); };
      img.onload = () => {
        const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.72));
      };
      img.src = url;
    });
  }
  function persist() {
    for (let i = 0; i < 6; i++) {
      try { localStorage.setItem('foodlens.history', JSON.stringify(history)); return; }
      catch (_e) { // storage full: drop the oldest photos first
        const withPhoto = history.map((h, idx) => (h.thumb ? idx : -1)).filter((x) => x >= 0);
        if (!withPhoto.length) return;
        history[withPhoto[withPhoto.length - 1]].thumb = '';
      }
    }
  }
  function relabel(h, cls) {
    if (!h.fixedFrom) h.fixedFrom = h.food;
    h.cls = cls;
    h.food = pretty(cls);
    const n = lookup(cls) || {};
    h.cal = n.calories || null;
    h.allergens = (n.allergens || []).filter(Boolean);
    h.ingredients = n.ingredients || [];
    persist();
    renderRecents();
  }
  window.addToHistory = async function (data) {
    const info = data.ingredients || {};
    history.unshift({
      id: Date.now(),
      cls: data.lead_class || keyOf(data.lead_name),
      food: data.lead_name || data.top?.[0]?.name || 'Dish',
      conf: data.top?.[0] ? Math.round(data.top[0].prob * 100) : 0,
      thumb: await thumbFrom(selectedFile, 560),
      ts: Date.now(),
      top: (data.top || []).slice(0, 3).map((p) => ({ name: p.name, prob: p.prob })),
      cal: info.calories || null,
      allergens: (info.allergens || []).filter(Boolean),
      ingredients: info.ingredients || [],
      ms: data.inference?.latency_ms || null,
      views: data.inference?.tta_views || null,
    });
    history = history.slice(0, 24);
    persist();
    renderRecents();
  };

  /* ---------- Plates grid ---------- */
  function tile(h) {
    const img = typeof h.thumb === 'string' && h.thumb.startsWith('data:image/')
      ? `<img src="${esc(h.thumb)}" alt="" loading="lazy"/>`
      : `<i>${esc(String(h.food || '?').slice(0, 1).toUpperCase())}</i>`;
    const n = lookup(h.cls, h.food);
    const kcal = (n && n.calories) || h.cal;
    return `<button type="button" class="plate-tile" data-plate="${Number(h.id)}">${img}<b>${esc(h.food)}</b><span>${when(h.ts)}${kcal ? ` <em aria-hidden="true">·</em> ${fmt(kcal)} kcal` : ''}</span></button>`;
  }
  window.renderHistory = function () {
    closePlate(true);
    const n = history.length;
    el('histCount').textContent = n ? `${n} plate${n > 1 ? 's' : ''}` : '';
    el('histEmpty').classList.toggle('hidden', n > 0);
    el('historyList').innerHTML = history.map(tile).join('');
    if (!FOODS) foodsReady.then(() => { if (!el('page-history').classList.contains('hidden')) el('historyList').innerHTML = history.map(tile).join(''); });
  };

  /* ---------- Plate detail ---------- */
  let openId = null;
  function openPlate(id) {
    const h = history.find((x) => x.id === id);
    if (!h) return;
    openId = id;
    if (el('page-history').classList.contains('hidden')) navigate('history');
    // Old plates only kept the name and a photo: fill everything else from the dish library.
    const lib = lookup(h.cls, h.food) || {};
    const n = { ...lib, calories: lib.calories || h.cal, ingredients: lib.ingredients || h.ingredients || [], allergens: lib.allergens || h.allergens || [] };
    const top = h.top && h.top.length ? h.top : [{ name: h.food, prob: (h.conf || 0) / 100 }];
    const rows = h.fixedFrom
      ? `<div class="pred-row fixed"><div class="pred-bar-wrap"><span class="pred-label">${esc(h.food)}</span></div><span class="pred-pct">Fixed by you</span></div>`
      : top.map((p) => {
        const pct = Math.round(p.prob * 100);
        return `<div class="pred-row"><div class="pred-bar-wrap"><div class="pred-bar" style="width:${pct}%"></div><span class="pred-label">${esc(p.name)}</span></div><span class="pred-pct">${pct}%</span></div>`;
      }).join('');
    const photo = h.thumb
      ? `<div class="preview-frame"><img src="${esc(h.thumb)}" alt="${esc(h.food)}"/></div>`
      : `<div class="preview-frame photo-none"><i>${esc(String(h.food || '?').slice(0, 1).toUpperCase())}</i><span>Photo not saved</span></div>`;
    const ings = (n.ingredients || []).map((i) => `<span class="ing-tag">${esc(i)}</span>`).join('');
    const hits = avoidHits(n.ingredients, n.allergens);
    const unsure = !h.fixedFrom && h.conf && h.conf < (Number(el('thresholdRange').value) || 45);
    const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`best ${h.food} near me`)}`;
    const names = Object.keys(FOODS || {}).sort();
    const sel = names.length ? `
      <details class="fix">
        <summary>Not ${esc(h.food)}? Change the dish</summary>
        <div class="fix-row">
          <select data-fix-select aria-label="Pick the right dish">${names.map((k) => `<option value="${esc(k)}"${k === keyOf(h.cls || h.food) ? ' selected' : ''}>${esc(pretty(k))}</option>`).join('')}</select>
          <button class="btn btn-primary btn-sm" type="button" data-fix-save="${Number(h.id)}">Save</button>
        </div>
      </details>` : '';
    el('plateDetail').innerHTML = `
      <button class="link-btn back-link" type="button" data-close-plate>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
        Your plates
      </button>
      <div class="detail-grid">
        <div class="detail-photo">${photo}</div>
        <div class="detail-body">
          <p class="results-title">${esc(when(h.ts))}${h.fixedFrom ? ` <span class="muted">· we first said ${esc(h.fixedFrom)}</span>` : ''}</p>
          <div class="predictions">${rows}</div>
          ${unsure ? '<div class="warn warning"><strong>Check</strong> We were not sure about this one. If the name is wrong, change it below.</div>' : ''}
          ${hits.length ? `<div class="guardrail-result danger"><b>Heads up.</b> This dish usually has ${hits.map(esc).join(', ')}.</div>` : ''}
          <section class="block nutri" data-plate-nutri></section>
          ${ings || (n.allergens || []).length ? `<section class="block"><h3 class="block-title">What's in it</h3>${ings ? `<div class="ing-list">${ings}</div>` : ''}${(n.allergens || []).length ? `<p class="allergen-line">${allergenText(n.allergens)}</p>` : ''}<p class="fine">Typical recipe. If you have an allergy, check with the restaurant.</p></section>` : ''}
          <div class="cta-row">
            <a class="btn btn-primary btn-lg" href="${maps}" target="_blank" rel="noopener noreferrer">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>
              <span>Find it nearby</span>
            </a>
            ${navigator.share ? `<button class="btn btn-secondary btn-lg" type="button" data-share-plate="${Number(h.id)}">Share</button>` : ''}
          </div>
          ${sel}
          <button class="link-btn danger-link" type="button" data-remove-plate="${Number(h.id)}">Remove this plate</button>
        </div>
      </div>`;
    fillNutrition(el('plateDetail').querySelector('[data-plate-nutri]'), n, 1);
    el('platesView').classList.add('hidden');
    el('plateDetail').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    if (!FOODS) foodsReady.then(() => { if (openId === id && !el('plateDetail').classList.contains('hidden')) openPlate(id); });
  }
  function closePlate(silent) {
    openId = null;
    el('plateDetail').classList.add('hidden');
    el('platesView').classList.remove('hidden');
    if (!silent) window.scrollTo({ top: 0 });
  }
  el('plateDetail').addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-plate]')) { closePlate(); return; }
    const rm = e.target.closest('[data-remove-plate]');
    if (rm) {
      history = history.filter((x) => x.id !== Number(rm.dataset.removePlate));
      persist();
      window.renderHistory();
      renderRecents();
      return;
    }
    const fix = e.target.closest('[data-fix-save]');
    if (fix) {
      const h = history.find((x) => x.id === Number(fix.dataset.fixSave));
      const cls = el('plateDetail').querySelector('[data-fix-select]').value;
      if (h && cls && cls !== keyOf(h.cls || h.food)) { relabel(h, cls); openPlate(h.id); }
      return;
    }
    const share = e.target.closest('[data-share-plate]');
    if (share) {
      const h = history.find((x) => x.id === Number(share.dataset.sharePlate));
      const n = (h && lookup(h.cls, h.food)) || {};
      const bits = [n.calories && `about ${n.calories} kcal`, n.protein_g != null && `${n.protein_g} g protein`].filter(Boolean).join(', ');
      try { await navigator.share({ title: h.food, text: `${h.food}${bits ? `: ${bits}` : ''}. Checked with FoodLens.`, url: location.origin + location.pathname }); } catch (_e) { /* cancelled */ }
    }
  });
  el('btnClearHist').addEventListener('click', () => setTimeout(renderRecents, 0));

  /* ---------- Recent plates on home ---------- */
  function renderRecents() {
    const wrap = el('recents');
    if (!history.length) { wrap.classList.add('hidden'); return; }
    el('recentsStrip').innerHTML = history.slice(0, 8).map(tile).join('');
    wrap.classList.remove('hidden');
  }

  /* ---------- Diet: custom avoids + auto-save ---------- */
  function addChoice(term, checked) {
    const v = term.trim().toLowerCase().slice(0, 30);
    if (!v) return null;
    const grid = el('allergyChoices');
    const existing = [...grid.querySelectorAll('input[name="allergy"]')].find((i) => i.value === v);
    if (existing) { existing.checked = true; return existing; }
    const label = document.createElement('label');
    label.className = 'custom';
    label.innerHTML = `<input type="checkbox" name="allergy" value="${esc(v)}"${checked ? ' checked' : ''}/> ${esc(pretty(v))}`;
    grid.appendChild(label);
    return label.querySelector('input');
  }
  customAvoids().forEach((t) => addChoice(t, true));
  const baseProfile = window.renderFoodProfile;
  window.renderFoodProfile = function () {
    baseProfile();
    const n = (foodProfile.allergies || []).length + (foodProfile.diets || []).length;
    el('profileStatus').textContent = n ? `Watching for ${n} thing${n > 1 ? 's' : ''}. Changes save on their own.` : 'Changes save on their own.';
  };
  function save() { el('btnSaveProfile').click(); window.renderFoodProfile(); }
  el('page-profile').addEventListener('change', (e) => { if (e.target.matches('input[type="checkbox"]')) save(); });
  el('avoidForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = el('avoidInput');
    if (addChoice(input.value, true)) { input.value = ''; save(); }
  });

  /* ---------- Navigation hooks ---------- */
  const baseNavigate = window.navigate;
  window.navigate = function (page) {
    baseNavigate(page);
    if (page === 'scan') renderRecents();
  };
  renderRecents();
  foodsReady.then(renderRecents);
})();
