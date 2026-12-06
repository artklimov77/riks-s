// Канал «MAX (номер)» — рабочий аккаунт MAX целиком: личные диалоги с клиентами приходят в CRM,
// ответы из CRM уходят от имени аккаунта. Неофициально (протокол веб-версии) — см. maxweb.js.
// Вход — по QR-коду из CRM (qrStart/qrView/qrPassword); ключ сессии и deviceId хранятся в настройках канала.
// Диалоги один на один — все. Беседы (группы) — только выбранные в CRM: «Поставщики» или «Между собой»
// (state maxu.groups = { chatId: 'supplier'|'team' }); список бесед для выбора — state maxu.chats. Каналы MAX не берём.

const crypto = require('crypto');
const C = require('./core.js');
const W = require('./maxweb.js');
const { OP } = W;

const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
const idOut = (v) => { const s = String(v); const n = Number(s); return Number.isSafeInteger(n) ? n : BigInt(s); }; // id → для запроса
const tokKey = (tok) => 'maxu.tok.' + crypto.createHash('sha1').update(String(tok)).digest('hex').slice(0, 12);
const AUTH_ERR = /login|token|auth|session/i;

function nameFrom(c) {
  if (!c) return '';
  const n = c.names || [];
  const full = n.find((x) => x.type === 'FULL_NAME') || n[0] || {};
  return (full.name || [full.firstName, full.lastName].filter(Boolean).join(' ') || '').trim();
}
const phoneFrom = (c) => { const p = (c && (c.phones || [])[0]) || {}; return p.number || (c && c.phone ? String(c.phone) : ''); };

function channel(cfg) {
  let conn = null, me = null;
  const chats = {};   // chatId → { type, peer, title, count, lastTs, last }
  const people = {};  // userId → { name, phone }
  let queue = Promise.resolve();
  let groups = {};    // chatId → 'supplier' | 'team' (выбрано в CRM)
  let chatsDirty = false;
  const attachWait = new Map(); // fileId → resolve (MAX сообщает, что загруженный файл обработан)

  const J64 = (v) => JSON.stringify(v, (k, x) => typeof x === 'bigint' ? String(x) : x);
  const log = (k, v) => C.cmd(['LPUSH', 'riks:inbox:log:maxu', C.now() + ' ' + k + ' ' + (typeof v === 'string' ? v : J64(v)).slice(0, 400)])
    .then(() => C.cmd(['LTRIM', 'riks:inbox:log:maxu', '0', '60'])).catch(() => {});
  async function ready() { // идёт переподключение — ждём, а не отказываем сразу
    for (let i = 0; i < 25 && (!conn || conn.closed); i++) await sleep(1000);
    if (!conn || conn.closed) throw new Error('MAX: нет соединения, попробуйте через минуту');
  }

  async function person(uid) {
    if (people[uid]) return people[uid];
    try {
      const r = await conn.request(OP.CONTACT_INFO, { contactIds: [idOut(uid)] });
      const c = (r.contacts || [])[0];
      people[uid] = { name: nameFrom(c) || ('MAX ' + uid), phone: phoneFrom(c) };
    } catch (e) { people[uid] = { name: 'MAX ' + uid, phone: '' }; }
    return people[uid];
  }
  function remember(ch) {
    if (!ch || ch.id == null) return;
    const ids = Object.keys(ch.participants || {}).filter((x) => String(x) !== String(me));
    const old = chats[String(ch.id)] || {}, lm = ch.lastMessage || {};
    chats[String(ch.id)] = {
      type: ch.type || '', peer: ids.length === 1 ? ids[0] : old.peer,
      title: ch.title || old.title || '', count: ch.participantsCount || Object.keys(ch.participants || {}).length || old.count || 0,
      lastTs: Number(lm.time || ch.lastEventTime || old.lastTs || 0), last: String(lm.text || old.last || '').slice(0, 80)
    };
    if (ch.type === 'CHAT') chatsDirty = true;
  }
  // список бесед — для выбора в CRM (Настройки → Каналы связи → MAX · номер → Беседы)
  async function publishChats() {
    if (!chatsDirty) return;
    chatsDirty = false;
    const list = Object.entries(chats).filter(([, c]) => c.type === 'CHAT')
      .map(([id, c]) => ({ id, title: c.title, count: c.count, lastTs: c.lastTs, last: c.last }))
      .sort((a, b) => b.lastTs - a.lastTs).slice(0, 200);
    await C.setState('maxu.chats', JSON.stringify(list));
  }
  // выбор бесед из CRM: новые — подтягиваем последние сообщения, сменили раздел — переносим диалог
  async function loadGroups() {
    const g = C.J(await C.getState('maxu.groups'), {}) || {};
    for (const [id, kind] of Object.entries(g)) {
      if (!kind) continue;
      if (groups[id] && groups[id] !== kind) { const t = await C.getThread('maxu:' + id); if (t) { t.kind = kind; await C.putThread(t); } }
      if (!(await C.getState('maxu.gimp.' + id))) {
        await C.setState('maxu.gimp.' + id, C.now());
        groups[id] = kind;
        queue = queue.then(() => importChat(id, 50)).catch(() => {});
      }
    }
    groups = g;
  }
  async function chatOf(chatId) {
    const k = String(chatId);
    if (!chats[k]) {
      try { const r = await conn.request(OP.CHAT_INFO, { chatIds: [idOut(chatId)] }); (r.chats || []).forEach(remember); } catch (e) {}
      if (!chats[k]) chats[k] = { type: '?' };
    }
    return chats[k];
  }
  async function fileUrl(chatId, mid, a) {
    try {
      const r = await conn.request(OP.FILE_DOWNLOAD, { requestId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)), fileId: BigInt(String(a.fileId)), fileName: a.name || '', messageId: BigInt(String(mid)), chatId: BigInt(String(chatId)) });
      return r.url || '';
    } catch (e) { return ''; }
  }
  async function atts(chatId, m, save) {
    const out = [];
    for (const a of m.attaches || []) {
      const t = a._type || a.type;
      try {
        if (t === 'PHOTO' && a.baseUrl) {
          const s = save ? await C.saveRemote('maxu', a.baseUrl, 'foto-max.jpg', 'image/jpeg') : null;
          out.push(s || { name: 'Фото MAX', link: a.baseUrl, type: 'image/jpeg' });
        } else if (t === 'AUDIO') { // голосовое
          const dur = Number(a.duration) || 0;
          const s = save && a.url ? await C.saveRemote('maxu', a.url, 'golosovoe.ogg', '') : null;
          if (s) { s.name = 'Голосовое'; if (!/^audio\//.test(s.type || '')) s.type = 'audio/ogg'; }
          out.push(Object.assign(s || (a.url ? { name: 'Голосовое', link: a.url, type: 'audio/ogg' } : { name: 'Голосовое — откройте в MAX', link: 'https://web.max.ru/' }), { dur, voice: true }));
          if (!a.url) log('audio-no-url', Object.keys(a));
        } else if (t === 'FILE' && a.fileId != null) {
          const url = save ? await fileUrl(chatId, m.id, a) : '';
          const s = url ? await C.saveRemote('maxu', url, a.name || 'fail', '') : null;
          out.push(s || { name: (a.name || 'файл') + ' — откройте в MAX', link: 'https://web.max.ru/' });
        } else if (t === 'STICKER') out.push(null);
        else if (t === 'CONTROL' || t === 'CALL' || t === 'INLINE_KEYBOARD') out.push(null);
        else if (t) out.push({ name: '[' + String(t).toLowerCase() + '] — откройте в MAX', link: 'https://web.max.ru/' });
      } catch (e) {}
    }
    return out.filter(Boolean);
  }
  // ответ на сообщение / пересланное: link { type: 'REPLY' | 'FORWARD', message }
  async function linkOf(m) {
    const l = m.link;
    if (!l || !l.message) return {};
    const lm = l.message;
    const who = String(lm.sender) === String(me) ? 'Вы' : (await person(String(lm.sender))).name;
    const brief = lm.text || ((lm.attaches || []).length ? '📎 вложение' : '');
    if (String(l.type).toUpperCase() === 'REPLY') return { reply: { extId: lm.id != null ? String(lm.id) : '', text: C.clip(brief, 200), who } };
    if (String(l.type).toUpperCase() === 'FORWARD') return { fwd: who, text: lm.text || '', attaches: lm.attaches || [] };
    return {};
  }
  // одно сообщение → CRM. opt: { history } — загрузка истории при первом входе (без лидов и непрочитанных)
  async function take(chatId, m, opt) {
    if (!m || m.id == null) return;
    if (m.type && m.type !== 'USER') return;
    const ch = await chatOf(chatId);
    const mine = String(m.sender) === String(me);
    const kind = ch.type === 'CHAT' ? groups[String(chatId)] : null;
    if (!kind && ch.type !== 'DIALOG') return; // остальные группы, каналы, «Избранное» — мимо
    const hist = !!(opt && opt.history);
    const L = await linkOf(m);
    let text = m.text || '';
    let att = await atts(chatId, m, !hist);
    if (L.fwd) { // пересланное: берём текст и вложения исходного сообщения
      if (!text) text = L.text;
      att = att.concat(await atts(chatId, { id: m.id, attaches: L.attaches }, !hist));
      text = '↪ Переслано от ' + L.fwd + (text ? ':\n' + text : '');
    }
    if (!text && !att.length) return;
    const ts = m.time ? new Date(Number(m.time)).toISOString() : undefined;
    const edit = String(m.status || '').toUpperCase() === 'EDITED';
    if (kind) { // беседа, выбранная в CRM: подпись автора у каждого сообщения, лидов нет
      const who = mine ? 'с телефона' : (await person(String(m.sender))).name;
      await C.addMessage({
        ch: 'maxu', peer: String(chatId), name: ch.title || 'Беседа MAX', text, att, kind, reply: L.reply, edit,
        dir: mine ? 'out' : 'in', who, extId: String(m.id), ts,
        meta: { group: true, count: ch.count || 0 }, noLead: true, silent: hist
      });
      return;
    }
    const peer = ch.peer || (!mine ? String(m.sender) : null);
    if (!peer) return;
    const p = await person(peer);
    await C.addMessage({
      ch: 'maxu', peer: String(chatId), name: p.name, phone: p.phone, text, att, reply: L.reply, edit,
      dir: mine ? 'out' : 'in', who: mine ? 'с телефона' : '', extId: String(m.id), ts,
      meta: { uid: String(peer) }, noLead: hist, silent: hist
    });
  }
  // отметки «прочитано»: наши (прочитали в MAX на телефоне) → снимаем «непрочитано» в CRM;
  // собеседника (клиент прочитал наш ответ) → в CRM галочки ✓✓
  let markLogged = false;
  async function marked(p) {
    if (!markLogged) { markLogged = true; C.setState('maxu.lastMark', J64(p).slice(0, 300)).catch(() => {}); }
    const uid = p.userId != null ? p.userId : p.contactId;
    if (p.chatId == null || uid == null) return;
    const t = await C.getThread('maxu:' + String(p.chatId));
    if (!t) return;
    if (String(uid) === String(me)) { if (t.unread) { t.unread = 0; await C.putThread(t); } return; }
    if (t.meta && t.meta.group) return;
    const at = Number(p.mark) ? new Date(Number(p.mark)).toISOString() : C.now();
    if (!t.peerRead || at > t.peerRead) await C.bump(t.id, { peerRead: at });
  }
  // клиент удалил сообщение в MAX → в CRM помечаем «удалено»
  async function removed(p) {
    const chatId = p.chatId != null ? p.chatId : (p.chat && p.chat.id);
    const ids = p.messageIds || (p.messageId != null ? [p.messageId] : []);
    if (chatId == null) return;
    for (const id of ids) await C.updateMsg('maxu:' + String(chatId), String(id), (m) => { m.gone = true; return m; });
  }
  // реакции на сообщения изменились (поставил клиент или кто-то в беседе)
  let reactLogged = false;
  async function reactions(p) {
    if (!reactLogged) { reactLogged = true; log('reactions', p); }
    const chatId = p.chatId != null ? p.chatId : (p.chat && p.chat.id);
    const mid = p.messageId != null ? p.messageId : (p.message && p.message.id);
    if (chatId == null || mid == null) return;
    const info = p.reactionInfo || p;
    const list = info.counters || info.reactions || [];
    const x = {};
    for (const c of list) { const e = c.reaction || c.id || (c.reaction && c.reaction.id); const n = Number(c.count) || 0; if (typeof e === 'string' && n) x[e] = n; }
    await C.updateMsg('maxu:' + String(chatId), String(mid), (m) => { m.xreacts = x; return m; });
  }
  async function importChat(id, n) {
    try {
      const r = await conn.request(OP.CHAT_HISTORY, { chatId: idOut(id), from: Date.now(), forward: 0, backward: n || 30, getMessages: true });
      const ms = (r.messages || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
      for (const m of ms) await take(id, m, { history: true });
    } catch (e) {}
  }
  async function importHistory(list) {
    const dialogs = list.filter((c) => c.type === 'DIALOG').slice(0, 30);
    for (const c of dialogs) { await importChat(c.id, 30); await sleep(400); }
  }

  // загрузка файла из CRM в MAX → вложение для сообщения
  async function postFile(url, buf, a) {
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: a.type || 'application/octet-stream' }), a.name || 'file');
    const r = await fetch(url, { method: 'POST', body: fd, headers: { Accept: '*/*', Origin: W.ORIGIN, Referer: W.ORIGIN + '/', 'User-Agent': W.UA } });
    if (!r.ok) throw new Error('MAX: файл не загрузился (' + r.status + ')');
    return r;
  }
  const videoCache = new Map(); // путь файла → { videoId, token, at } — одно видео рассылки грузим один раз
  async function uploadVideo(chatId, a, fresh) {
    const hit = videoCache.get(a.path);
    if (hit && !fresh && Date.now() - hit.at < 6 * 3600e3) return { _type: 'VIDEO', videoId: hit.videoId, token: hit.token, videoType: 0 };
    const f = await C.fileStat(a.path);
    if (f.size > 1024 * 1048576) throw new Error('видео больше 1 ГБ — сожмите его');
    const r = await conn.request(OP.VIDEO_UPLOAD, { count: 1, type: 0, uploaderType: 0, profile: false });
    const info = (r.info || [])[0];
    if (!info || !info.url || info.videoId == null) throw new Error('MAX: видео не загрузилось (нет адреса)');
    const done = new Promise((res) => { attachWait.set(String(info.videoId), res); setTimeout(res, 180000); });
    await conn.request(OP.TYPING, { chatId: idOut(chatId), type: 'VIDEO' }).catch(() => {});
    const { Readable } = require('stream');
    const body = Readable.toWeb(require('fs').createReadStream(f.abs));
    const resp = await fetch(info.url, { method: 'POST', body, duplex: 'half', headers: {
      'Content-Disposition': 'attachment; filename=' + encodeURIComponent(a.name || 'video.mp4'), 'Content-Range': 'bytes 0-' + (f.size - 1) + '/' + f.size,
      'Content-Length': String(f.size), 'Content-Type': 'application/octet-stream', Origin: W.ORIGIN, Referer: W.ORIGIN + '/', 'User-Agent': W.UA } });
    if (!resp.ok) throw new Error('MAX: видео не загрузилось (' + resp.status + ')');
    await done; attachWait.delete(String(info.videoId));
    videoCache.set(a.path, { videoId: info.videoId, token: info.token, at: Date.now() });
    log('video-up', { path: a.path, size: f.size, videoId: info.videoId });
    return { _type: 'VIDEO', videoId: info.videoId, token: info.token, videoType: 0 };
  }
  async function upload(chatId, a, fresh) {
    if (C.isVideo(a)) return uploadVideo(chatId, a, fresh);
    const buf = await C.readFile(a.path);
    if (C.isImg(a)) {
      const r1 = await conn.request(OP.PHOTO_UPLOAD, { count: 1 });
      await conn.request(OP.TYPING, { chatId: idOut(chatId), type: 'PHOTO' }).catch(() => {});
      const j = await (await postFile(r1.url, buf, a)).json();
      const ph = j.photos, first = Array.isArray(ph) ? ph[0] : (ph && Object.values(ph)[0]);
      if (!first || !first.token) throw new Error('MAX: фото не загрузилось');
      return { _type: 'PHOTO', photoToken: first.token };
    }
    const r = await conn.request(OP.FILE_UPLOAD, { count: 1 });
    const info = (r.info || [])[0];
    if (!info || !info.url || info.fileId == null) throw new Error('MAX: файл не загрузился');
    const done = new Promise((res) => { attachWait.set(String(info.fileId), res); setTimeout(res, 40000); });
    await conn.request(OP.TYPING, { chatId: idOut(chatId), type: 'FILE' }).catch(() => {});
    await postFile(info.url, buf, a);
    await done; attachWait.delete(String(info.fileId));
    return { _type: 'FILE', fileId: info.fileId };
  }

  return {
    async run(signal) {
      let token = (await C.getState(tokKey(cfg.token))) || cfg.token;
      let closed;
      const gone = new Promise((res) => { closed = res; });
      conn = await W.connect({
        deviceId: cfg.deviceId, signal,
        onClose: (why) => closed(why),
        onPush: (f, c) => {
          const p = f.payload;
          if (!p) return;
          if (f.opcode === OP.NOTIF_ATTACH) { const w = attachWait.get(String(p.fileId != null ? p.fileId : p.videoId)); if (w) w(); return; }
          if (f.opcode === OP.NOTIF_MARK) { queue = queue.then(() => marked(p)).catch(() => {}); return; }
          if (f.opcode === OP.NOTIF_MSG_DELETE) { queue = queue.then(() => removed(p)).catch(() => {}); return; }
          if (f.opcode === OP.NOTIF_REACTIONS) { queue = queue.then(() => reactions(p)).catch(() => {}); return; }
          if (f.opcode !== OP.NOTIF_MESSAGE) return;
          const m = p.message || p, chatId = p.chatId != null ? p.chatId : m.chatId;
          if (chatId != null && m.id != null) c.reply(f, { chatId, messageId: m.id }); // подтверждение доставки, как у веб-клиента
          queue = queue.then(() => take(chatId, m)).catch((e) => log('take', e.message));
        }
      });
      let login;
      try {
        login = await conn.request(OP.LOGIN, { interactive: true, token, chatsCount: 100, chatsSync: 0, contactsSync: 0, presenceSync: -1, draftsSync: 0 });
      } catch (e) {
        conn.close();
        if (e.code && AUTH_ERR.test(String(e.code))) {
          // сессию завершили (в приложении MAX → Устройства) или ключ устарел: ждём нового входа по QR, сервер не дёргаем
          await C.setStatus('maxu', { ok: false, err: 'Вход в MAX завершён — нажмите «Войти по QR-коду» ещё раз' });
          await sleep(7 * 24 * 3600e3, signal);
          return;
        }
        throw e;
      }
      const nt = W.tokenOf(login);
      if (nt && nt !== token) { token = nt; await C.setState(tokKey(cfg.token), nt); }
      const prof = (login.profile && login.profile.contact) || {};
      me = prof.id;
      people[String(me)] = { name: nameFrom(prof), phone: phoneFrom(prof) };
      for (const c of login.chats || []) remember(c);
      await publishChats();
      await loadGroups();
      const tick = setInterval(() => { publishChats().then(loadGroups).catch(() => {}); }, 10000);
      signal.addEventListener('abort', () => clearInterval(tick), { once: true });
      gone.then(() => clearInterval(tick));
      await C.setStatus('maxu', { ok: true, info: [nameFrom(prof), phoneFrom(prof)].filter(Boolean).join(' · ') || 'аккаунт MAX' });
      const flag = 'maxu.imported.' + me;
      if (!(await C.getState(flag))) {
        await C.setState(flag, new Date().toISOString());
        queue = queue.then(() => importHistory(login.chats || [])).catch(() => {});
      }
      const why = await Promise.race([gone, new Promise((res) => signal.addEventListener('abort', () => res(''), { once: true }))]);
      conn.close();
      if (!signal.aborted) throw new Error('MAX: ' + why);
    },
    // открыли диалог в CRM → в MAX он тоже становится прочитанным
    async read(t) {
      if (!conn || conn.closed) return;
      const list = await C.listMessages(t.id, 50);
      const last = list.filter((m) => m.dir === 'in' && m.extId).pop();
      if (!last || (t.meta && t.meta.readExt === last.extId)) return; // уже отмечали
      const ask = (mid) => conn.request(OP.CHAT_MARK, { type: 'READ_MESSAGE', chatId: idOut(t.peer), messageId: mid, mark: Date.now() });
      let r, how = 'str';
      try { r = await ask(String(last.extId)); }
      catch (e1) { how = 'num'; try { r = await ask(idOut(last.extId)); } catch (e2) { log('read-fail', e1.message + ' | ' + e2.message + ' ' + J64(e2.payload || {})); throw e2; } }
      const t2 = await C.getThread(t.id);
      if (t2) { t2.meta = Object.assign({}, t2.meta, { readExt: last.extId }); await C.putThread(t2); }
      log('read-ok', { tid: t.id, how, r });
    },
    async send(t, text, opt) {
      opt = opt || {};
      await ready();
      const attaches = [];
      for (const a of opt.att || []) attaches.push(await upload(t.peer, a));
      const body = { text: text || '', cid: Math.floor(Math.random() * 2e9), elements: [], attaches };
      if (opt.reply && opt.reply.extId) body.link = { type: 'REPLY', messageId: idOut(opt.reply.extId) };
      let r;
      try { r = await conn.request(OP.MSG_SEND, { chatId: idOut(t.peer), message: body, notify: true }); }
      catch (e) { if (!body.link) throw e; log('reply-fail', e.message); delete body.link; r = await conn.request(OP.MSG_SEND, { chatId: idOut(t.peer), message: body, notify: true }); }
      return { extId: r && r.message && r.message.id != null ? String(r.message.id) : '' };
    },
    // найти человека в MAX по номеру: { uid, name, phone } или null (нет в MAX)
    async findByPhone(phone) {
      await ready();
      const n = String(phone || '').replace(/\D/g, ''); if (n.length < 10) return null;
      let r;
      try { r = await conn.request(OP.CONTACT_INFO_BY_PHONE, { phone: '+' + (n.length === 10 ? '7' + n : n) }); }
      catch (e) { log('phone-miss', (e.code || '') + ' ' + e.message); if (/not.?found|no.?user|contact/i.test(String(e.code || e.message))) return null; throw e; }
      const c = r && (r.contact || (r.contacts || [])[0]);
      if (!c || c.id == null) return null;
      people[String(c.id)] = { name: nameFrom(c) || ('MAX ' + c.id), phone: phoneFrom(c) || ('+' + n) };
      return { uid: String(c.id), name: people[String(c.id)].name, phone: people[String(c.id)].phone };
    },
    // написать человеку первым (рассылка): номер диалога = id собеседника XOR наш id
    async sendToUser(uid, text, opt) {
      opt = opt || {};
      await ready();
      const chatId = (BigInt(String(uid)) ^ BigInt(String(me))).toString();
      chats[chatId] = Object.assign({ type: 'DIALOG', peer: String(uid) }, chats[chatId] || {}, { type: 'DIALOG', peer: String(uid) });
      const send = async (fresh) => {
        const attaches = [];
        for (const a of opt.att || []) attaches.push(await upload(chatId, a, fresh));
        const body = { text: text || '', cid: Math.floor(Math.random() * 2e9), elements: [], attaches };
        return conn.request(OP.MSG_SEND, { chatId: idOut(chatId), message: body, notify: true });
      };
      let r;
      try { r = await send(false); }
      catch (e) { if (!(opt.att || []).some(C.isVideo)) throw e; log('send-retry-video', e.message); r = await send(true); } // токен видео устарел — грузим заново
      return { chatId, extId: r && r.message && r.message.id != null ? String(r.message.id) : '' };
    },
    async edit(t, m, text) {
      await ready();
      await conn.request(OP.MSG_EDIT, { chatId: idOut(t.peer), messageId: idOut(m.extId), text, elements: [], attaches: [] });
    },
    async del(t, m) {
      await ready();
      await conn.request(OP.MSG_DELETE, { chatId: idOut(t.peer), messageIds: [idOut(m.extId)], forMe: false });
    },
    async react(t, m, emoji) {
      await ready();
      if (emoji) await conn.request(OP.MSG_REACTION, { chatId: idOut(t.peer), messageId: idOut(m.extId), reaction: { reactionType: 'EMOJI', id: String(emoji) } });
      else await conn.request(OP.MSG_CANCEL_REACTION, { chatId: idOut(t.peer), messageId: idOut(m.extId) });
    }
  };
}

/* ---------------- вход по QR-коду (из CRM) ---------------- */
let QR = null; // { deviceId, conn, trackId, qrLink, expiresAt, poll, state: wait|password|ok|expired|error, hint, err, challenge }

function qrView() {
  if (!QR) return { state: 'none' };
  return { state: QR.state, qrLink: QR.state === 'wait' ? QR.qrLink : '', expiresAt: QR.expiresAt, hint: QR.hint || '', err: QR.err || '' };
}
async function finish(S, r) {
  if (r && r.passwordChallenge) { S.state = 'password'; S.challenge = r.passwordChallenge; S.hint = r.passwordChallenge.hint || ''; return; }
  const token = W.tokenOf(r);
  if (!token) { S.state = 'error'; S.err = 'MAX не выдал ключ входа'; S.conn.close(); return; }
  const cur = (await C.getChannels()).maxu || {};
  const next = Object.assign({}, cur, { token, deviceId: S.deviceId, enabled: true });
  await C.cmd(['HSET', C.K.ch, 'maxu', JSON.stringify(next)]);
  await C.setStatus('maxu', { ok: false, pending: true });
  S.state = 'ok'; S.conn.close();
  require('./manager.js').sync();
}
async function loop(S) {
  while (QR === S && S.state === 'wait' && Date.now() < S.expiresAt) {
    await sleep(S.poll);
    if (QR !== S || S.state !== 'wait') return;
    try {
      const st = await S.conn.request(OP.QR_STATUS, { trackId: S.trackId });
      if (st.status && st.status.loginAvailable) { await finish(S, await S.conn.request(OP.LOGIN_BY_QR, { trackId: S.trackId })); return; }
    } catch (e) { S.state = 'error'; S.err = e.message; S.conn.close(); return; }
  }
  if (QR === S && S.state === 'wait') { S.state = 'expired'; S.conn.close(); }
}
async function qrStart() {
  if (QR && QR.conn) QR.conn.close();
  const deviceId = W.newDeviceId();
  const conn = await W.connect({ deviceId });
  const q = await conn.request(OP.GET_QR, undefined);
  if (!q.qrLink || !q.trackId) { conn.close(); throw new Error('MAX не выдал QR-код'); }
  QR = { deviceId, conn, trackId: q.trackId, qrLink: q.qrLink, expiresAt: Number(q.expiresAt) || Date.now() + 110000, poll: Number(q.pollingInterval) || 5000, state: 'wait' };
  loop(QR);
  return qrView();
}
async function qrPassword(pw) {
  const S = QR;
  if (!S || S.state !== 'password') throw new Error('Пароль сейчас не нужен');
  try { await finish(S, await S.conn.request(OP.PASSWORD, { trackId: S.challenge.trackId, password: String(pw || '') })); }
  catch (e) { S.err = /password|пароль/i.test(e.message) ? 'Неверный пароль' : e.message; }
  return qrView();
}
function qrCancel() { if (QR && QR.conn) QR.conn.close(); QR = null; return { state: 'none' }; }

module.exports = { channel, qrStart, qrView, qrPassword, qrCancel };
