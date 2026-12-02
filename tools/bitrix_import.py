# -*- coding: utf-8 -*-
"""Перевод выгрузки сделок Битрикс24 (⚙ → «Экспорт сделок в CSV», все поля + товары)
в записи нашей CRM: leads / orders / clients. Ничего никуда не пишет — только готовит JSON.

  py tools/bitrix_import.py _private/bitrix/deals_open.csv _private/bitrix/deals_closed.csv -o _private/bitrix/import.json

Номера стабильные (bx-<ID>, bxl-<ID>, c-<телефон> / c-bx…): повторный прогон даёт те же id.
"""
import csv, json, re, sys, argparse, collections
from datetime import datetime, timezone, timedelta

MSK = timezone(timedelta(hours=3))

# стадии Битрикса → лиды
LEAD_ST = {}  # с 02.12 всё из Битрикса — сделки (лиды в CRM — только новые входящие)
# стадии Битрикса → сделки (воронка «Продажи»)
DEAL_ST = {  # колонки как в Битриксе (ключи — из admin.html DEFAULT_SETTINGS.funnels.sales)
    'Потенциальные клиенты': 'new', 'Отдел продаж': 'sales',
    'Отдел дизайна': 'ddept', 'Дизайн сегодня': 'design', 'Отправлено в просчет СубП': 'calc',
    'На согласовании': 'agree', 'Отправить в СП': 'spsend', 'Получено СП': 'spgot',
    'Свое производство': 'prod', 'Уведомили': 'mount', 'Полная оплата/Все доки': 'docs',
    'Отзывы/рекомендации': 'review', 'Сделка успешна': 'done',
    'Сделка провалена': 'lost', 'Анализ причины провала': 'lostwhy',
}
ST_T = {'new': 'Потенциальные клиенты', 'sales': 'Отдел продаж', 'ddept': 'Отдел дизайна', 'design': 'Дизайн сегодня', 'calc': 'Отправлено в просчёт СубП', 'agree': 'На согласовании',
        'spsend': 'Отправить в СП', 'spgot': 'Получено СП', 'prod': 'Своё производство', 'mount': 'Уведомили',
        'docs': 'Полная оплата / Все доки', 'review': 'Отзывы / рекомендации', 'done': 'Сделка успешна',
        'lost': 'Сделка провалена', 'lostwhy': 'Анализ причины провала'}
WON = ('done', 'review')
LOST = ('lost', 'lostwhy')
WHO = {'Екатерина Устюгова': 'Катя', 'Мария Устюгова': 'Маша', 'Ксения Клюкина': 'Ксюша'}
SRC = {'Рекомендации': 'Рекомендация', 'Яндекс': 'Яндекс Карты', '2GIS': '2ГИС', 'ВК': 'ВКонтакте',
       'TГ канал': 'Telegram', 'Мероприятие': 'Мероприятие', 'Мой бизнес': 'Мой бизнес',
       'Собственник': 'Собственник', 'Вывеска': 'Увидели вывеску'}
PAY = {'Расчетный счет': 'Безнал', 'Карта': 'Карта', 'Касса 1': 'Нал', 'Касса 2': 'Нал', 'Документы не нужны': 'Нал'}
DOCF = {'СБИС': 'СБИС', 'Оригиналы': 'Живьём'}
KIND = [  # первое совпадение по названию сделки и товарам
    (r'неон', 'Неоновые вывески'),
    (r'авто|брендир|трал|троллейб|транспорт|машин|газел|автобус', 'Реклама на транспорте'),
    (r'вывеск|букв|короб|лайтбокс|кронштейн|световой|фасад|крышн|стел|панел', 'Наружная реклама'),
    (r'стойк|ролл|штендер|пресс|ролап|roll', 'Мобильные стойки'),
    (r'стенд|уголок|информацион', 'Стенды'),
    (r'табличк|режимк|навигац|указател|интерьер|оформлен|фотозон|стекл', 'Интерьер / оформление'),
    (r'визитк|листовк|буклет|флаер|календар|купон|бланк|печать|паук|блокнот|открытк|грамот|диплом|сертиф|меню|конверт|папк|бейдж|ценник|этикет|бирк|евро', 'Полиграфия'),
    (r'наклейк|плёнк|пленк|стикер|оракал|фиг накл', 'Различные наклейки'),
    (r'баннер|широкоформ|холст|постер|плакат|сетк|печать на', 'Широкоформатная печать'),
    (r'сувенир|кружк|футболк|значк|ручк|магнит|брелок|шар', 'Добрая сувенирка'),
    (r'дизайн|логотип|макет|айдентик', 'Дизайн / логотип'),
    # их сокращения из названий сделок
    (r'полиграф|карты|тейблтент|билет|прайс|пропуск|серт|откр|тетрад|органайзер|палитр|конфет|карман|лифлет', 'Полиграфия'),
    (r'обклейк|номер|аппликац|трафарет|полоск', 'Различные наклейки'),
    (r'бэклит|полотно|заплатк', 'Широкоформатная печать'),
    (r'паспорт|замер|вывыеск|кругляк|табло|монтаж', 'Наружная реклама'),
]


def num(s):
    try: return float(str(s or '0').replace(' ', '').replace(',', '.'))
    except ValueError: return 0.0


def iso(s):
    s = (s or '').strip()
    for f in ('%d.%m.%Y %H:%M:%S', '%d.%m.%Y'):
        try: return datetime.strptime(s, f).replace(tzinfo=MSK).astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
        except ValueError: pass
    return ''


def norm_phone(p):
    x = re.sub(r'\D', '', p or '')
    if len(x) == 11 and x[0] == '8': x = '7' + x[1:]
    if len(x) == 10: x = '7' + x
    return x if len(x) >= 10 else ''


def first_phone(s):
    for part in re.split(r'[,;]', s or ''):
        n = norm_phone(part)
        if n: return n
    return ''


def kind_of(text):
    t = (text or '').lower()
    for rx, k in KIND:
        if re.search(rx, t): return k
    return ''


def clean_title(t):
    return re.sub(r'^[\s+\-–—]+', '', t or '').strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv', nargs='+')
    ap.add_argument('-o', '--out', required=True)
    a = ap.parse_args()

    rows = []
    for f in a.csv:
        with open(f, encoding='utf-8-sig', newline='') as fh:
            rows += list(csv.DictReader(fh, delimiter=';'))
    deals = collections.OrderedDict()
    for r in rows: deals.setdefault(r['ID'], []).append(r)

    clients, leads, orders = {}, [], []
    rep = collections.Counter(); unknown = collections.Counter()

    def client_for(r, ts):
        ph = first_phone(r.get('Контакт: Рабочий телефон')) or first_phone(r.get('Контакт: Мобильный телефон')) \
            or first_phone(r.get('Компания: Рабочий телефон'))
        name = ' '.join(x for x in [r.get('Контакт: Имя', '').strip(), r.get('Контакт: Фамилия', '').strip()] if x) or r.get('Контакт', '').strip()
        comp = (r.get('Компания: Название компании') or r.get('Компания') or '').strip()
        if not (ph or name or comp): return None
        cid = 'c-' + ph if ph else ('c-bx' + r['Контакт: ID'] if r.get('Контакт: ID') else ('c-bxco' + r['Компания: ID'] if r.get('Компания: ID') else None))
        if not cid: return None
        c = clients.get(cid)
        if not c:
            c = clients[cid] = {'id': cid, 'src': 'bitrix', 'reg': ts[:10], 'ts': ts, 'upd': ts, 'name': name, 'phone': ph and ('+' + ph), 'bx': {}}
        else:
            rep['client merged'] += 1
        if ts and ts < c['ts']: c['ts'] = ts; c['reg'] = ts[:10]
        if ts and ts > c['upd']: c['upd'] = ts
        c['name'] = c['name'] or name
        if comp and not c.get('company'): c['company'] = comp
        if comp: c['ctype'] = 'Юрлицо / ИП'
        mail = (r.get('Контакт: Рабочий e-mail') or r.get('Компания: Рабочий e-mail') or '').strip()
        if mail and not c.get('email'): c['email'] = mail
        sph = (r.get('Компания: Сфера деятельности') or '').strip()
        if sph and not c.get('note'): c['note'] = sph
        src = SRC.get((r.get('Компания: Откуда узнали о нас') or '').strip())
        if src and not c.get('from'): c['from'] = src
        if r.get('Контакт: ID'): c['bx'].setdefault('contact', r['Контакт: ID'])
        if r.get('Компания: ID'): c['bx'].setdefault('company', r['Компания: ID'])
        return c

    for did, rs in deals.items():
        r = rs[0]
        st = r['Стадия сделки'].strip()
        title = r['Название сделки'].strip()
        ts = iso(r['Дата создания']); upd = iso(r['Дата изменения']) or ts; stTs = iso(r.get('Дата изменения стадии')) or upd
        resp = r['Ответственный'].strip(); who = WHO.get(resp, resp)
        prods = [x for x in rs if (x.get('Товар') or '').strip()]
        total = sum(num(x['Сумма']) for x in rs)
        text = title + ' ' + ' '.join(x['Товар'] for x in prods)
        kind = kind_of(text)
        rep['kind:' + (kind or '—')] += 1
        src = SRC.get((r.get('Компания: Откуда узнали о нас') or '').strip()) or ('Повторный' if r.get('Повторная сделка') == 'Y' else '')
        c = client_for(r, ts)
        cname = (c or {}).get('name') or r.get('Контакт', '').strip()
        comp = (c or {}).get('company', '') or (r.get('Компания') or '').strip()
        phone = (c or {}).get('phone', '')
        comment = (r.get('Комментарий') or '').strip()
        note = 'Из Битрикса: сделка №' + did + ' «' + title + '», ответственный ' + resp + '.' + (' ' + comment if comment else '')

        if st in LEAD_ST:
            det = '\n'.join(['Из Битрикса: «' + title + '»'] + ['· ' + x['Товар'] + ' — ' + x['Количество'] + ' × ' + x['Цена'] + ' ₽' for x in prods]
                            + (['Ожидаемая сумма: ' + format(int(total), ',').replace(',', ' ') + ' ₽'] if total else []) + ([comment] if comment else []))
            leads.append({'id': 'bxl-' + did, 'name': cname or comp, 'phone': phone, 'company': comp, 'service': kind or clean_title(title),
                          'detail': det, 'source': src, 'stage': LEAD_ST[st], 'note': 'Битрикс №' + did + ' · ответственный ' + who,
                          'clientId': (c or {}).get('id', ''), 'resp': who, 'ts': ts, 'upd': upd,
                          'bx': {'id': did, 'stage': st, 'sum': total}})
            rep['lead ' + st] += 1
            continue

        status = DEAL_ST.get(st)
        if not status:
            unknown[st] += 1; status = 'ddept'
        if prods:
            items = [{'name': x['Товар'].strip(), 'spec': '', 'qty': num(x['Количество']), 'price': num(x['Цена']), 'cat': kind} for x in prods]
        else:
            items = [{'name': clean_title(title) or 'Заказ', 'spec': '', 'qty': 1, 'price': total, 'cat': kind}]
        log = [{'ts': ts, 'who': who, 't': 'создал(а) сделку (Битрикс)'}]
        if status in WON + LOST:
            log.insert(0, {'ts': stTs, 'who': who, 't': '→ ' + ST_T[status]})
        comp_pay = (r.get('Компания: Способ оплаты') or '').strip(); comp_doc = (r.get('Компания: Где подписываем документы') or '').strip()
        d = {'id': 'bx-' + did, 'funnel': 'sales', 'status': status, 'docs': {}, 'log': log,
             'client': cname or comp, 'phone': phone, 'source': src, 'kind': kind,
             'ctype': 'Юрлицо / ИП' if comp else '', 'company': comp, 'inn': '', 'email': (c or {}).get('email', ''),
             'items': items, 'total': total, 'payType': PAY.get(comp_pay, ''), 'docFlow': DOCF.get(comp_doc, ''),
             'prepaid': 0, 'paidMore': 0, 'paidFull': status in WON, 'note': note, 'resp': who,
             'files': [], 'flow': {}, 'flowNote': {}, 'costs': [], 'ts': ts, 'upd': upd,
             'clientId': (c or {}).get('id', ''), 'bx': {'id': did, 'stage': st, 'title': title}}
        if status in WON: d['issueDate'] = stTs[:10]
        orders.append(d)
        rep['deal ' + status] += 1

    for c in clients.values():
        if not c['bx']: del c['bx']
        for k in [k for k, v in c.items() if v in ('', None)]: del c[k]

    out = {'leads': leads, 'orders': orders, 'clients': list(clients.values())}
    with open(a.out, 'w', encoding='utf-8') as fh: json.dump(out, fh, ensure_ascii=False)
    print('сделок в файле:', len(deals), '| лидов:', len(leads), '| сделок:', len(orders), '| клиентов:', len(clients))
    for k, v in sorted(rep.items()): print('  ', k, v)
    if unknown: print('НЕИЗВЕСТНЫЕ СТАДИИ (→ Отдел дизайна):', dict(unknown))
    print('выручка (закрыто·оплачено):', int(sum(d['total'] for d in orders if d['status'] in WON)))


if __name__ == '__main__':
    main()
