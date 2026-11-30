// Запуск и перезапуск каналов «Сообщений» по настройкам из CRM (riks:channels).
// Раз в 15 секунд сверяет настройки; при ошибке канал перезапускается с паузой (до 5 минут).

const C = require('./core.js');
const { DEF, sleep } = require('./channels.js');

const workers = {}; // ch → { sig, ctrl, api }

function cfgReady(ch, cfg) { return cfg && cfg.enabled !== false && DEF[ch].need.every((k) => cfg[k]); }

function start(ch, cfg) {
  const ctrl = new AbortController();
  const api = DEF[ch].make(Object.assign({}, cfg));
  const w = { sig: JSON.stringify(cfg), ctrl, api };
  workers[ch] = w;
  (async () => {
    let pause = 5000;
    while (!ctrl.signal.aborted) {
      const t0 = Date.now();
      try { await api.run(ctrl.signal); pause = 5000; }
      catch (e) {
        if (ctrl.signal.aborted) break;
        if (Date.now() - t0 > 60000) pause = 5000; // работал и оборвался (MAX сам иногда закрывает соединение) — переподключаемся сразу, без накопленной паузы
        const msg = String((e && e.message) || e).slice(0, 300);
        console.error(new Date().toISOString(), 'inbox', ch, msg);
        await C.setStatus(ch, { ok: false, err: msg });
        await sleep(pause, ctrl.signal);
        pause = Math.min(pause * 2, 300000);
      }
    }
  })();
}
function stop(ch) { const w = workers[ch]; if (w) { w.ctrl.abort(); delete workers[ch]; } }

async function sync() {
  try {
    const all = await C.getChannels();
    for (const ch of Object.keys(DEF)) {
      const cfg = all[ch];
      if (!cfgReady(ch, cfg)) { if (workers[ch]) { stop(ch); await C.setStatus(ch, { ok: false, off: true }); } continue; }
      if (!workers[ch] || workers[ch].sig !== JSON.stringify(cfg)) { stop(ch); start(ch, cfg); }
    }
  } catch (e) { console.error('inbox sync', e && e.message); }
}

let started = false;
function boot() { if (started) return; started = true; sync(); setInterval(sync, 15000); }

// канал диалога: внутренние группы «Между собой» и демо-диалоги — всё остаётся в CRM, наружу не уходит
const LOCAL = { api: { send: async () => ({}), edit: async () => {}, del: async () => {}, react: async () => {} } };
async function workerOf(t) {
  if (t.mock || t.ch === 'team') return LOCAL;
  let w = workers[t.ch];
  if (!w) { await sync(); w = workers[t.ch]; }
  if (!w) throw new Error('канал «' + ((C.CH[t.ch] || {}).t || t.ch) + '» не подключён');
  return w;
}
const brief = (m) => C.clip(m.text || ((m.att || []).length ? '📎 ' + (m.att[0].name || 'вложение') : ''), 200);
// вложения из CRM: только файлы своего хранилища; ссылки (фото ВК и т.п.) сначала скачиваем к себе
async function prepAtt(list) {
  const out = [];
  for (const a of (Array.isArray(list) ? list : []).slice(0, 10)) {
    if (!a) continue;
    if (a.path && /^riks\/[A-Za-z0-9._\-\/]{1,400}$/.test(a.path) && !a.path.includes('..')) {
      out.push({ name: C.clip(a.name || a.path.split('/').pop(), 120), path: a.path, size: Number(a.size) || 0, type: C.clip(a.type || '', 80) });
    } else if (a.link && /^https?:\/\//i.test(a.link) && !/web\.max\.ru\/?$|vk\.com\/gim/.test(a.link)) {
      const s = await C.saveRemote('out', a.link, a.name || 'file', a.type || '');
      if (s) out.push(s);
    }
  }
  return out;
}

// отправить сообщение из CRM. opt: { att: [{name,path,size,type}], replyTo: id сообщения в CRM }
async function send(tid, text, who, opt) {
  opt = opt || {};
  const t = await C.getThread(tid);
  if (!t) throw new Error('диалог не найден');
  const att = await prepAtt(opt.att);
  text = String(text || '');
  if (!text.trim() && !att.length) throw new Error('пустое сообщение');
  let reply = null;
  if (opt.replyTo) reply = (await C.listMessages(tid, 3000)).find((m) => m.id === String(opt.replyTo)) || null;
  if (reply) reply = Object.assign({}, reply, { who: reply.dir === 'in' ? (reply.who || t.name || 'Клиент') : (reply.who || 'Вы') }, opt.quote ? { text: opt.quote, att: [] } : {}); // ответ на выделенный кусок текста
  const w = await workerOf(t);
  const r = await w.api.send(t, text, { att, reply });
  // эхо этого сообщения из канала не дублируем. ВК бывает быстрее: эхо («из ВК») уже записано —
  // тогда не добавляем второе, а подписываем записанное именем отправителя из CRM.
  const echoed = r && r.extId ? await C.seen(t.ch, r.extId) : false;
  let msg = null;
  if (echoed) {
    const list = await C.cmd(['LRANGE', C.K.msgs(tid), '-30', '-1']) || [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = C.J(list[i], null);
      if (m && m.extId === String(r.extId)) {
        m.who = who || m.who; msg = m;
        await C.cmd(['LSET', C.K.msgs(tid), String(i - list.length), JSON.stringify(m)]);
        break;
      }
    }
  }
  if (!msg) {
    msg = { id: C.genId(), dir: 'out', text: C.clip(text, 4000), att, ts: C.now(), who: who || '', extId: r && r.extId ? String(r.extId) : '' };
    if (reply) msg.reply = { id: reply.id, extId: reply.extId || '', text: brief(reply), who: reply.who };
    if (r && r.cmid) msg.cmid = String(r.cmid);
    await C.cmd(['RPUSH', C.K.msgs(tid), JSON.stringify(msg)]);
  }
  const t2 = await C.getThread(tid);
  const line = brief(msg);
  if (t2.ch === 'team') {
    t2.seq = (t2.seq || 0) + 1; t2.lastWho = msg.who; t2.readBy = Object.assign({}, t2.readBy, msg.who ? { [msg.who]: t2.seq } : {});
    t2.last = (msg.who ? msg.who + ': ' : '') + line.slice(0, 140);
  } else t2.last = 'Вы: ' + line.slice(0, 140);
  t2.ts = msg.ts; t2.lastDir = 'out'; t2.unread = 0;
  // новое письмо, начатое из CRM: тема уходит как есть, дальше переписка идёт с «Re:»
  if (t2.meta && t2.meta.newSubject) { t2.meta.subject = t2.meta.newSubject; delete t2.meta.newSubject; }
  await C.putThread(t2);
  return msg;
}

async function msgOf(tid, mid) {
  const t = await C.getThread(tid);
  if (!t) throw new Error('диалог не найден');
  const m = (await C.listMessages(tid, 3000)).find((x) => x.id === String(mid));
  if (!m) throw new Error('сообщение не найдено');
  return { t, m };
}
// реакция сотрудника: у каждого одна; повторное нажатие — снять. В мессенджер уходит последняя выбранная (или снимается)
async function react(tid, mid, emoji, who) {
  const { t, m } = await msgOf(tid, mid);
  who = who || 'Сотрудник';
  const rs = Object.assign({}, m.reacts || {});
  const had = (rs[emoji] || []).includes(who);
  for (const k of Object.keys(rs)) { rs[k] = rs[k].filter((x) => x !== who); if (!rs[k].length) delete rs[k]; }
  if (!had) rs[emoji] = (rs[emoji] || []).concat(who);
  let warn = '';
  if (m.extId && !t.mock && t.ch !== 'team') {
    const w = await workerOf(t).catch(() => null);
    if (w && w.api.react) {
      const keep = had ? Object.keys(rs).pop() || null : emoji; // что останется от компании
      try { await w.api.react(t, m, keep); } catch (e) { warn = 'В мессенджер реакция не ушла: ' + e.message; }
    } else warn = 'Этот мессенджер не принимает реакции — видна только в CRM';
  }
  const r = await C.updateMsg(tid, m.id, (x) => { x.reacts = rs; return x; });
  return { item: r, warn };
}
async function edit(tid, mid, text) {
  const { t, m } = await msgOf(tid, mid);
  text = String(text || '').trim();
  if (!text) throw new Error('пустое сообщение');
  if (m.dir !== 'out') throw new Error('изменить можно только своё сообщение');
  if (!t.mock && t.ch !== 'team') {
    const w = await workerOf(t);
    if (!w.api.edit) throw new Error('этот мессенджер не даёт исправлять отправленное');
    if (!m.extId) throw new Error('сообщение не найдено в мессенджере');
    await w.api.edit(t, m, text);
  }
  return C.updateMsg(tid, m.id, (x) => { x.text = C.clip(text, 4000); x.edited = true; return x; });
}
async function remove(tid, mid) {
  const { t, m } = await msgOf(tid, mid);
  if (m.dir !== 'out') throw new Error('удалить можно только своё сообщение');
  if (!t.mock && t.ch !== 'team') {
    const w = await workerOf(t);
    if (!w.api.del) throw new Error('этот мессенджер не даёт удалять отправленное');
    if (m.extId) await w.api.del(t, m);
  }
  await C.updateMsg(tid, m.id, () => null);
  // если удалили последнее — обновить строку в списке диалогов
  const rest = await C.listMessages(tid, 1);
  const last = rest[rest.length - 1];
  const t2 = await C.getThread(tid);
  if (t2) {
    t2.last = last ? (last.dir === 'out' ? (t2.ch === 'team' ? (last.who ? last.who + ': ' : '') : 'Вы: ') : '') + brief(last).slice(0, 140) : '';
    t2.lastDir = last ? last.dir : t2.lastDir;
    await C.putThread(t2);
  }
  return { ok: true };
}
// переслать сообщение в другой диалог (копией: текст и вложения уходят от нас)
async function forward(tid, mid, to, who) {
  const { t, m } = await msgOf(tid, mid);
  const dst = await C.getThread(to);
  if (!dst) throw new Error('куда пересылать — диалог не найден');
  const inner = dst.ch === 'team' || dst.kind === 'team';
  const from = m.dir === 'in' ? (m.who || t.name || 'клиент') : (m.who || 'Рикс+С');
  const text = (inner ? '↪ ' + from + (t.name && t.name !== from ? ' (' + t.name + ')' : '') + ':\n' : '') + (m.text || '');
  return send(to, text, who, { att: m.att || [] });
}

// диалог прочитан в CRM → отметить прочитанным и в самом мессенджере (где канал это умеет)
async function markRead(t) {
  const w = workers[t.ch];
  if (!w || !w.api.read || t.mock) return;
  try { await w.api.read(t); }
  catch (e) { console.error(new Date().toISOString(), 'inbox read', t.ch, e.message); await C.setState(t.ch + '.lastRead', JSON.stringify({ at: C.now(), tid: t.id, err: String(e.message || e).slice(0, 300) })).catch(() => {}); }
}

module.exports = { boot, sync, send, react, edit, remove, forward, markRead, workers };
