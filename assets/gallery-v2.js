/* Рикс+С — галерея работ из альбомов ВК (data/vk-albums.json), версия 2: разделы в две ступени.
   #vkGallery                  — полная галерея: разделы → подразделы, описание, фото, лайтбокс
   [data-vid]                  — образцы вывесок по видам (страница «Вывески»)
   .vk-strip[data-albums="id,id"][data-limit=8] — полоска работ на страницах услуг
   Ссылки: raboty.html#g-vyveski/kontrazhur; старые #a-<id альбома> тоже открываются. */
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const full = $('#vkGallery'), strips = $$('.vk-strip'), vid = $('[data-vid]');
  if (!full && !strips.length && !vid) return;
  const WORKS = (vid && vid.dataset.works) || 'raboty.html';

  // альбом «Изготовление вывесок» разобран по видам (номера фото в альбоме); неон — отдельный альбом
  const VYV = '271519557', NEON = '306304007';
  const n = s => s.split(' ').map(x => x.padStart(3, '0'));
  const SIGN = [
    { id: 'bukvy', top: n('106 107 145 134 51 55 63 44 37 73 83 165 114 41 66 153'), t: 'Световые объёмные буквы', line: 'Буквы светятся лицом — читаются издалека и днём, и ночью. Самый частый выбор для фасада.', price: 'цена — после замера, расчёт по фото фасада за 1 день',
      f: n('8 16 20 34 36 37 39 40 41 44 45 50 52 53 55 56 57 58 62 63 66 67 68 73 78 80 81 82 83 85 100 101 102 104 106 107 110 112 114 115 116 117 118 120 126 127 128 134 135 140 145 148 151 152 153 154 155 165 166 170 173 176 177') },
    { id: 'kontrazhur', top: n('129 59 122 130 124'), t: 'Контражур', line: 'Свет уходит за буквы на стену — мягкое свечение, выглядит дорого. Салоны, рестораны, офисы.', price: 'цена — после замера',
      f: n('3 59 90 91 103 122 123 124 125 129 130') },
    { id: 'koroba', top: n('144 38 5 131 49 168 163 54 43 19 113 172'), t: 'Световые короба и фигуры', line: 'Короб со светящимся лицом любой формы: прямоугольник, круг, логотип. Заметно и недорого.', price: 'от 35 000 ₽ за м²',
      f: n('2 4 5 9 11 13 15 19 30 38 43 48 49 51 105 111 113 131 132 133 141 144 147 156 160 162 163 164 167 168 171 172') },
    { id: 'nesvetovye', top: n('77 158 58 154 92 146 89 20'), t: 'Несветовые буквы и логотипы', line: 'Объёмные буквы без подсветки — для зданий, банков, учреждений и там, где свет не нужен.', price: 'цена — после замера',
      f: n('12 23 26 28 54 65 72 74 77 88 89 92 146 158 169') },
    { id: 'ploskie', top: n('47 157 31 33 70 150 79 87'), t: 'Плоские вывески и фризы', line: 'Панель из композита или ПВХ с печатью или аппликацией. Быстро и бюджетно.', price: 'цена — после замера',
      f: n('10 17 18 24 25 27 29 31 33 35 42 47 70 75 79 87 108 109 143 150 157 174 175') },
    { id: 'kronshteyny', top: n('142 139 64 136 161 159'), t: 'Панель-кронштейны', line: 'Двусторонняя вывеска поперёк фасада — её видят пешеходы с тротуара.', price: 'от 40 000 ₽',
      f: n('64 121 136 137 138 139 142 159 161') },
    { id: 'interernye', top: n('60 61 69 86 6 71'), t: 'Интерьерные вывески', line: 'Логотипы и надписи внутри: ресепшен, торговый зал, офис, салон.', price: 'цена — после замера',
      f: n('6 14 46 60 61 69 71 86') },
    { id: 'neon', t: 'Неон', line: 'Гибкий неон: надписи и картинки для интерьера и витрин, 12 цветов свечения.', price: 'от 5 750 ₽', a: NEON }
  ];
  // разделы галереи: подраздел — либо альбом ВК (a), либо вид вывески (f — фото из альбома вывесок)
  const GROUPS = [
    { id: 'vyveski', t: 'Вывески', subs: SIGN },
    { id: 'transport', t: 'Транспорт', subs: [{ id: 'transport', t: 'Троллейбусы, авто, такси', a: '271537231' }] },
    { id: 'stendy', t: 'Стенды', subs: [{ id: 'informacionnye', t: 'Информационные', a: '271520901' }, { id: 'mobilnye', t: 'Выставочные и мобильные', a: '271522317' }] },
    { id: 'shkoly', t: 'Школы и детсады', subs: [{ id: 'shkoly', t: 'Школы', a: '279535823' }, { id: 'sady', t: 'Детские сады', a: '279535679' },
      { id: 'paket-1', t: 'Пакет «Обязательный»', a: '279608306' }, { id: 'paket-2', t: 'Пакет «Продвигающий»', a: '279690564' }, { id: 'paket-3', t: 'Пакет «Вовлекающий»', a: '279751084' }] },
    { id: 'tablichki', t: 'Таблички и навигация', subs: [{ id: 'tablichki', t: 'Таблички', a: '271521637' }, { id: 'rezhim', t: 'Режим работы', a: '281754520' },
      { id: 'znaki', t: 'Знаки и указатели', a: '271537912' }, { id: 'navigaciya', t: 'Навигация', a: '281754475' }, { id: 'anshlagi', t: 'Аншлаги', a: '281754524' }] },
    { id: 'pechat', t: 'Печать и наклейки', subs: [{ id: 'nakleyki', t: 'Наклейки', a: '271799266' }, { id: 'bannery', t: 'Баннеры', a: '271520251' }, { id: 'cvetnaya', t: 'Цветная печать', a: '271537574' }] },
    { id: 'interer', t: 'Интерьер и другое', subs: [{ id: 'interer', t: 'Реклама в интерьере', a: '288628424' }, { id: 'penoplast', t: 'Изделия из пенопласта', a: '271518787' }, { id: 'prochee', t: 'Подставки, сувениры, прочее', a: '173182999' }] }
  ];
  const short = t => { if (/^Фотографии со страницы/.test(t)) return 'Из ленты'; const s = t.split(/\s+-\s+|:\s/)[0].replace(/^Изготовление\s+/i, '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
  const descHtml = d => esc(d).replace(/\n{2,}/g, '\n').split('\n').map(l => l.trim()).filter(Boolean).map(l => `<li>${l.replace(/^[-–•♦️🔸🔹]+\s*/u, '')}</li>`).join('');

  // ---- лайтбокс ----
  let LB = null, list = [], idx = 0;
  function lightbox() {
    if (LB) return LB;
    LB = document.createElement('div'); LB.className = 'lbox';
    LB.innerHTML = '<button class="x" aria-label="Закрыть">✕</button><button class="nav prev" aria-label="Назад">‹</button><img alt=""><button class="nav next" aria-label="Вперёд">›</button><div class="cap"></div>';
    document.body.appendChild(LB);
    const show = i => { idx = (i + list.length) % list.length; const p = list[idx]; $('img', LB).src = p.src; $('.cap', LB).textContent = (p.desc ? p.desc.split('\n')[0].slice(0, 140) + ' · ' : '') + p.album + ' · ' + (idx + 1) + '/' + list.length; };
    LB.show = show;
    $('.next', LB).onclick = e => { e.stopPropagation(); show(idx + 1); };
    $('.prev', LB).onclick = e => { e.stopPropagation(); show(idx - 1); };
    $('.x', LB).onclick = () => LB.classList.remove('open');
    LB.addEventListener('click', e => { if (e.target === LB) LB.classList.remove('open'); });
    addEventListener('keydown', e => { if (!LB.classList.contains('open')) return; if (e.key === 'Escape') LB.classList.remove('open'); else if (e.key === 'ArrowRight') show(idx + 1); else if (e.key === 'ArrowLeft') show(idx - 1); });
    let x0 = null; LB.addEventListener('touchstart', e => x0 = e.touches[0].clientX, { passive: true });
    LB.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1)); x0 = null; });
    return LB;
  }
  const open = (photos, i) => { list = photos; const lb = lightbox(); lb.classList.add('open'); lb.show(i); };
  const fig = (p, i) => `<figure data-i="${i}"><img src="${p.th}" alt="${esc(p.album)}${p.desc ? ': ' + esc(p.desc.slice(0, 80)) : ''}" loading="lazy" width="${p.w}" height="${p.h}">${p.desc ? `<figcaption>${esc(p.desc.split('\n')[0].slice(0, 90))}</figcaption>` : ''}</figure>`;
  // сетка с «Показать ещё»
  function pager(grid, moreWrap, step) {
    let cur = [], shown = 0;
    const draw = () => { grid.insertAdjacentHTML('beforeend', cur.slice(shown, shown + step).map((p, k) => fig(p, shown + k)).join('')); shown = Math.min(shown + step, cur.length); moreWrap.hidden = shown >= cur.length; $$('figure:not([data-b])', grid).forEach(f => { f.dataset.b = 1; f.onclick = () => open(cur, +f.dataset.i); }); };
    $('button', moreWrap).onclick = draw;
    return photos => { cur = photos; shown = 0; grid.innerHTML = ''; draw(); };
  }

  fetch((full && full.dataset.src) || (vid && vid.dataset.src) || 'data/vk-albums.json').then(r => r.json()).then(data => {
    const byId = {};
    data.forEach(a => { a.short = short(a.title); a.photos.forEach(p => { p.album = a.short; p.no = (p.src.match(/(\d+)\.\w+$/) || [])[1]; }); byId[a.id] = a; });
    // фото подраздела
    const photosOf = s => {
      if (s.a) return (byId[s.a] || { photos: [] }).photos;
      const al = byId[VYV]; if (!al) return [];
      const want = new Set(s.f), top = s.top || [];
      const ps = al.photos.filter(p => want.has(p.no)).map(p => Object.assign({}, p, { album: s.t })).reverse(); // свежие — первыми
      return top.map(no => ps.find(p => p.no === no)).filter(Boolean).concat(ps.filter(p => !top.includes(p.no))); // лучшие — в начало
    };
    GROUPS.forEach(g => { g.subs.forEach(s => { s.photos = photosOf(s); s.count = s.photos.length; }); g.subs = g.subs.filter(s => s.count); g.count = g.subs.reduce((x, s) => x + s.count, 0); });
    const groups = GROUPS.filter(g => g.count);

    // ---- полоски на страницах услуг (как раньше) ----
    strips.forEach(el => {
      const ids = (el.dataset.albums || '').split(',').map(s => s.trim()).filter(id => byId[id]);
      const lim = +el.dataset.limit || 8;
      const photos = ids.flatMap(id => byId[id].photos); if (!photos.length) return;
      el.innerHTML = `<div class="gal vk-grid">${photos.slice(0, lim).map(fig).join('')}</div><a class="btn btn-line vk-more" href="raboty.html#a-${ids[0]}">Все ${photos.length} фото этого направления →</a>`;
      $$('figure', el).forEach(f => f.onclick = () => open(photos, +f.dataset.i));
    });

    // ---- образцы вывесок по видам (страница «Вывески») ----
    if (vid) {
      const signs = groups.find(g => g.id === 'vyveski'); if (!signs) return;
      vid.innerHTML = `<div class="vd-chips">${signs.subs.map((s, i) => `<button class="vd-chip${i ? '' : ' on'}" data-s="${s.id}">${esc(s.t)}<small>${s.count}</small></button>`).join('')}</div>
        <div class="vd-about"></div><div class="gal vk-grid vd-grid"></div><div class="vk-more-wrap" hidden><button class="btn btn-line">Показать ещё</button></div>`;
      const about = $('.vd-about', vid), show = pager($('.vd-grid', vid), $('.vk-more-wrap', vid), 8);
      const pick = id => {
        const s = signs.subs.find(x => x.id === id) || signs.subs[0];
        $$('.vd-chip', vid).forEach(b => b.classList.toggle('on', b.dataset.s === s.id));
        about.innerHTML = `<div class="vd-a-t"><h3>${esc(s.t)}</h3><p>${esc(s.line)}</p></div><div class="vd-a-r"><span class="vd-price">${esc(s.price)}</span><span class="vd-links"><a href="#builder">Примерить и посчитать</a><a href="${WORKS}#g-vyveski/${s.id}">Все ${s.count} фото →</a></span></div>`;
        show(s.photos);
      };
      $$('.vd-chip', vid).forEach(b => b.onclick = () => pick(b.dataset.s));
      pick(signs.subs[0].id);
    }

    // ---- полная галерея: разделы в две ступени ----
    if (!full) return;
    const total = groups.reduce((x, g) => x + g.count, 0);
    $$('[data-vk-total]').forEach(e => e.textContent = total);
    $$('[data-vk-albums]').forEach(e => e.textContent = groups.length);
    full.innerHTML = `<div class="gal-filter vk-chips vg-l1"><button class="fb" data-g="all">Все <small>${total}</small></button>${groups.map(g => `<button class="fb" data-g="${g.id}">${esc(g.t)} <small>${g.count}</small></button>`).join('')}</div>
      <div class="vg-l2" hidden></div><div class="vk-about" hidden></div><div class="gal vk-grid" id="vkGrid"></div><div class="vk-more-wrap" hidden><button class="btn btn-line" id="vkMore">Показать ещё</button></div>`;
    const l2 = $('.vg-l2', full), about = $('.vk-about', full), show = pager($('#vkGrid', full), $('.vk-more-wrap', full), 36);
    const pick = (gid, sid, scroll) => {
      const g = groups.find(x => x.id === gid);
      $$('.vg-l1 .fb', full).forEach(b => b.classList.toggle('on', b.dataset.g === (g ? g.id : 'all')));
      if (!g) { // все: по 12 из каждого раздела, потом остальное
        l2.hidden = true; about.hidden = true;
        const all = groups.flatMap(x => x.subs);
        show(all.flatMap(s => s.photos.slice(0, 6)).concat(all.flatMap(s => s.photos.slice(6))));
        history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      const s = g.subs.find(x => x.id === sid) || null;
      l2.hidden = g.subs.length < 2;
      l2.innerHTML = `<button class="vg-sub${s ? '' : ' on'}" data-s="">Все ${esc(g.t.toLowerCase())} <small>${g.count}</small></button>` + g.subs.map(x => `<button class="vg-sub${s === x ? ' on' : ''}" data-s="${x.id}">${esc(x.t)} <small>${x.count}</small></button>`).join('');
      $$('.vg-sub', l2).forEach(b => b.onclick = () => pick(g.id, b.dataset.s));
      const one = s || (g.subs.length === 1 ? g.subs[0] : null);
      about.hidden = false;
      if (one) {
        const al = one.a ? byId[one.a] : null;
        const chips = al && (al.desc || al.title.includes(' - ')) ? `<ul>${descHtml(al.desc || al.title.split(/\s+-\s+/).slice(1).join('\n'))}</ul>` : '';
        about.innerHTML = `<h3>${esc(one.t)}</h3>${one.line ? `<p class="vg-line">${esc(one.line)}</p>` : ''}${chips}<p class="vk-cnt">${one.count} фото${one.price ? ' · ' + esc(one.price) : ''} · <a href="#lead" data-quiz="">Хочу так же →</a></p>`;
      } else {
        about.innerHTML = `<h3>${esc(g.t)}</h3><p class="vg-line">${g.subs.map(x => esc(x.t)).join(' · ')}</p><p class="vk-cnt">${g.count} фото · <a href="#lead" data-quiz="">Хочу так же →</a></p>`;
      }
      show(one ? one.photos : g.subs.flatMap(x => x.photos.slice(0, 8)).concat(g.subs.flatMap(x => x.photos.slice(8))));
      history.replaceState(null, '', '#g-' + g.id + (s ? '/' + s.id : ''));
      if (scroll) setTimeout(() => full.scrollIntoView({ behavior: 'smooth' }), 300);
    };
    $$('.vg-l1 .fb', full).forEach(b => b.onclick = () => pick(b.dataset.g));
    // ссылка: #g-раздел/подраздел или старая #a-<альбом>
    const h = location.hash;
    let m = h.match(/^#g-([\w-]+)(?:\/([\w-]+))?/);
    if (!m) { const a = (h.match(/^#a-(\d+)/) || [])[1]; if (a) { const g = groups.find(x => x.subs.some(s => s.a === a)) || (a === VYV ? groups.find(x => x.id === 'vyveski') : null); if (g) m = [0, g.id, (g.subs.find(s => s.a === a) || {}).id]; } }
    if (m) pick(m[1], m[2], true); else pick('all');
  }).catch(() => { const el = full || vid; if (el) el.innerHTML = '<p class="lead">Галерея временно недоступна — смотрите альбомы в <a href="https://vk.com/albums-52849648">нашем ВКонтакте</a>.</p>'; });
})();
