// Рассылки из CRM («📣 Рассылки»): по одному сообщению с паузами, как живой человек, — иначе MAX блокирует номер.
// Кампания (riks:campaigns, поле = id) — её правит CRM: тексты и видео по группам, список получателей, свой текст отдельным людям.
// Статусы получателей пишет только этот модуль — в отдельный хэш riks:camp:st:<id> (поле = rid), чтобы не затирать правки из CRM.
// Порядок отправки: MAX по номеру телефона → если человека нет в MAX и с ним была переписка в ВК — в ВК → иначе «нет в MAX».

const C = require('./core.js');
const M = require('./manager.js');

const K = { camps: 'riks:campaigns', st: (id) => 'riks:camp:st:' + id, day: (d) => 'riks:camp:day:' + d, next: 'riks:camp:next', ctl: (id) => 'riks:camp:ctl:' + id };
const DEF_PACE = { gapMin: 70, gapMax: 140, perDay: 90, from: 10, to: 20 }; // сек между сообщениями, в день, часы МСК
const mskNow = () => new Date(Date.now() + 3 * 3600e3);
const today = () => mskNow().toISOString().slice(0, 10);
const J = C.J;

async function listCamps() {
  const raw = (await C.cmd(['HGETALL', K.camps])) || [];
  const out = [];
  for (let i = 0; i < raw.length; i += 2) { const c = J(raw[i + 1], null); if (c && c.id) out.push(c); }
  return out;
}
async function statuses(id) {
  const raw = (await C.cmd(['HGETALL', K.st(id)])) || [];
  const o = {};
  for (let i = 0; i < raw.length; i += 2) o[raw[i]] = J(raw[i + 1], {});
  return o;
}
async function setSt(id, rid, v) { await C.cmd(['HSET', K.st(id), rid, JSON.stringify(Object.assign({ at: C.now() }, v))]); }

// «{hi}» → «Ольга, добрый день!» / «Добрый день!»; «{имя}» → «Ольга»
const firstName = (r) => {
  if (r.first) return r.first;
  const w = String(r.name || '').trim().split(/\s+/)[0] || '';
  return /^[А-ЯЁ][а-яё]{1,20}$/.test(w) && !/^(ООО|ИП|МБУ|МБОУ|ДС|СОШ)$/.test(w) ? w : '';
};
function render(text, r) {
  const n = firstName(r);
  return String(text || '').replace(/\{hi\}/g, n ? n + ', добрый день!' : 'Добрый день!').replace(/\{имя\}/g, n || '').replace(/ ,/g, ',').trim();
}
function partOf(camp, r) {
  const seg = r.seg || 'other';
  const g = (camp.texts || {})[seg] || {};
  const text = (r.text || '').trim() ? r.text : g.text;
  const att = r.noAtt ? [] : (r.att && r.att.length ? r.att : (g.att || []));
  return { text: render(text, r), att: (att || []).filter((a) => a && a.path) };
}

// отправить одному получателю; вернуть статус
async function sendOne(camp, r) {
  const { text, att } = partOf(camp, r);
  if (!text && !att.length) return { st: 'err', err: 'нет текста для группы' };
  const who = '📣 ' + (camp.name || 'Рассылка');
  const mx = M.workers && M.workers.maxu;
  if (r.phone && !(mx && mx.api && mx.api.findByPhone)) throw new Error('канал «MAX · номер» не подключён');
  if (r.phone) {
    const u = await mx.api.findByPhone(r.phone);
    if (u) {
      const res = await mx.api.sendToUser(u.uid, text, { att });
      const add = await C.addMessage({ ch: 'maxu', peer: res.chatId, name: r.name || u.name, phone: r.phone, text, att, dir: 'out', who, extId: res.extId, noLead: true, meta: { uid: u.uid } });
      const tid = 'maxu:' + res.chatId;
      const t = await C.getThread(tid);
      if (t && r.cid && !t.clientId) { t.clientId = r.cid; await C.putThread(t); }
      return { st: 'sent', ch: 'maxu', tid, added: !!add };
    }
  }
  if (r.vkTid) { // запасной путь: ВК, если клиент уже писал сообществу
    const small = [];
    for (const a of att) { try { const f = await C.fileStat(a.path); if (f.size <= 45 * 1048576) small.push(a); } catch (e) {} }
    await M.send(r.vkTid, text, who, { att: small });
    return { st: 'vk', ch: 'vk', tid: r.vkTid, note: small.length < att.length ? 'без видео — большое для ВК' : '' };
  }
  return { st: 'nomax', err: r.phone ? 'нет в MAX и нет переписки в ВК' : 'нет телефона' };
}

let busy = false;
async function tick() {
  if (busy) return; busy = true;
  try {
    const camps = (await listCamps()).filter((c) => c.state === 'run');
    if (!camps.length) return;
    const nowMs = Date.now();
    const next = Number(await C.cmd(['GET', K.next])) || 0;
    if (nowMs < next) return;
    const camp = camps.sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')))[0];
    const pace = Object.assign({}, DEF_PACE, camp.pace || {});
    const h = mskNow().getUTCHours();
    if (h < pace.from || h >= pace.to) return; // ночью и вечером не пишем
    const sentToday = Number(await C.cmd(['GET', K.day(today())])) || 0;
    if (sentToday >= pace.perDay) return;
    const st = await statuses(camp.id);
    const r = (camp.recips || []).find((x) => x.on !== false && x.rid && !st[x.rid]);
    if (!r) { // все обработаны
      const fresh = J(await C.cmd(['HGET', K.camps, camp.id]), null);
      if (fresh && fresh.state === 'run') { fresh.state = 'done'; fresh.doneAt = C.now(); await C.cmd(['HSET', K.camps, camp.id, JSON.stringify(fresh)]); }
      return;
    }
    await setSt(camp.id, r.rid, { st: 'sending' });
    let res;
    try { res = await sendOne(camp, r); }
    catch (e) { res = { st: 'err', err: String((e && e.message) || e).slice(0, 200) }; }
    await setSt(camp.id, r.rid, res);
    if (res.st === 'sent' || res.st === 'vk') { await C.cmd(['INCR', K.day(today())]); await C.cmd(['EXPIRE', K.day(today()), '172800']); }
    // три ошибки подряд — пауза, чтобы не долбить MAX (например, разлогинился)
    if (res.st === 'err') {
      const n = Number(await C.cmd(['INCR', K.ctl(camp.id) + ':errs'])) || 0;
      if (n >= 3) {
        const fresh = J(await C.cmd(['HGET', K.camps, camp.id]), null);
        if (fresh) { fresh.state = 'pause'; fresh.pauseWhy = 'авто-пауза: 3 ошибки подряд — ' + res.err; await C.cmd(['HSET', K.camps, camp.id, JSON.stringify(fresh)]); }
        await C.cmd(['DEL', K.ctl(camp.id) + ':errs']);
      }
    } else await C.cmd(['DEL', K.ctl(camp.id) + ':errs']);
    // пауза до следующего: случайная, как у человека; если человека просто нет в MAX — короткая
    const gap = res.st === 'nomax' ? 8 : pace.gapMin + Math.random() * (pace.gapMax - pace.gapMin);
    await C.cmd(['SET', K.next, String(Date.now() + Math.round(gap * 1000))]);
  } catch (e) { console.error('campaign', e && e.message); }
  finally { busy = false; }
}

let started = false;
function boot() { if (started) return; started = true; setInterval(() => { tick(); }, 5000); }

// для CRM: статусы, отправить одному сразу, тест на номер
async function status(id) {
  const st = await statuses(id);
  return { st, today: Number(await C.cmd(['GET', K.day(today())])) || 0, next: Number(await C.cmd(['GET', K.next])) || 0, pace: DEF_PACE };
}
async function sendNow(id, rid) {
  const camp = J(await C.cmd(['HGET', K.camps, id]), null);
  if (!camp) throw new Error('рассылка не найдена');
  const r = (camp.recips || []).find((x) => x.rid === rid);
  if (!r) throw new Error('получатель не найден');
  await setSt(id, rid, { st: 'sending' });
  let res;
  try { res = await sendOne(camp, r); } catch (e) { res = { st: 'err', err: String((e && e.message) || e).slice(0, 200) }; }
  await setSt(id, rid, res);
  if (res.st === 'sent' || res.st === 'vk') { await C.cmd(['INCR', K.day(today())]); await C.cmd(['EXPIRE', K.day(today()), '172800']); }
  return res;
}
async function resetSt(id, rid) { await C.cmd(['HDEL', K.st(id), rid]); }
async function test(phone, text, att) {
  const r = { rid: 'test', name: '', phone, seg: 'test' };
  return sendOne({ name: 'Тест рассылки', texts: { test: { text, att } } }, r);
}

module.exports = { boot, status, sendNow, resetSt, test, render };
