/* Демо-режим магазина: все запросы обрабатываются в браузере, на сервер ничего не пишется.
   Каталог берётся из живого магазина (/demo/services), заказы и расписание — локальные. */
(function () {
  var WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  var MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var ST = {'new': '🆕 Новый', 'in_work': '🔧 В работе', 'done': '✅ Выполнен', 'canceled': '❌ Отменён'};
  var MSK = 3 * 3600;
  var USER_ID = 1;

  function now() { return Math.floor(Date.now() / 1000); }
  function msk(ts) { return new Date((ts + MSK) * 1000); }                // getUTC* даёт время по Москве
  function iso(d) { return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2); }
  function todayIso() { return iso(msk(now())); }
  function addDays(isoDate, n) { var p = isoDate.split('-'); return iso(new Date(Date.UTC(+p[0], p[1] - 1, +p[2] + n))); }
  function weekday(isoDate) { var p = isoDate.split('-'); return (new Date(Date.UTC(+p[0], p[1] - 1, +p[2])).getUTCDay() + 6) % 7; }
  function at(isoDate, hm) { var p = isoDate.split('-'), t = hm.split(':'); return Date.UTC(+p[0], p[1] - 1, +p[2], +t[0], +t[1]) / 1000 - MSK; }
  function hm(ts) { var d = msk(ts); return ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2); }
  function fmt(ts) { var d = msk(ts); return WD[(d.getUTCDay() + 6) % 7] + ', ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + hm(ts) + ' МСК'; }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function err(msg) { var e = new Error(msg); throw e; }

  window.createDemoApi = function (services) {
    var S = {
      services: clone(services), nextSvc: 1000, nextOrder: 101,
      schedule: {slot_min: 60, days_ahead: 21, min_lead_hours: 2,
        week: {'0': ['10:00', '19:00'], '1': ['10:00', '19:00'], '2': ['10:00', '19:00'], '3': ['10:00', '19:00'],
               '4': ['10:00', '19:00'], '5': ['11:00', '16:00'], '6': null}},
      daysOff: {}, blocked: {}, orders: []
    };
    var svcById = function (id) { for (var i = 0; i < S.services.length; i++) if (S.services[i].id == id) return S.services[i]; return null; };
    var need = function (dur) { var sl = +S.schedule.slot_min; return Math.max(1, Math.ceil(dur / sl)) * sl * 60; };

    function daySlots(isoDate, dur, exclude) {
      var hours = S.schedule.week[String(weekday(isoDate))];
      if (!hours || S.daysOff[isoDate]) return [];
      var a = at(isoDate, hours[0]), b = at(isoDate, hours[1]), slot = S.schedule.slot_min * 60, nd = need(dur);
      var edge = now() + S.schedule.min_lead_hours * 3600;
      var orders = S.orders.filter(function (o) { return o.status !== 'canceled' && o.id != exclude && o.start_ts < b && o.end_ts > a; });
      var out = [];
      for (var t = a; t + slot <= b; t += slot) {
        var booked = null, i;
        for (i = 0; i < orders.length; i++) if (orders[i].start_ts < t + slot && orders[i].end_ts > t) { booked = orders[i]; break; }
        var state;
        if (S.blocked[t]) state = 'blocked';
        else if (booked) state = 'booked';
        else if (t < edge) state = 'past';
        else {
          var clash = t + nd > b;
          for (i = 0; i < orders.length && !clash; i++) if (orders[i].start_ts < t + nd && orders[i].end_ts > t) clash = true;
          for (var x in S.blocked) if (+x >= t && +x < t + nd) clash = true;
          state = clash ? 'short' : 'free';
        }
        out.push({ts: t, time: hm(t), state: state, order_id: booked ? booked.id : null});
      }
      return out;
    }
    function days(dur, exclude) {
      var res = [], d0 = todayIso();
      for (var i = 0; i <= S.schedule.days_ahead; i++) {
        var d = addDays(d0, i);
        res.push({date: d, free: daySlots(d, dur, exclude).filter(function (s) { return s.state === 'free'; }).length});
      }
      return res;
    }
    function canChange(o) { return (o.status === 'new' || o.status === 'in_work') && o.start_ts - now() > 2 * 3600; }
    function pub(o) { var r = clone(o); r.when = fmt(o.start_ts); r.status_title = ST[o.status]; r.can_change = canChange(o); return r; }
    function findOrder(id) { for (var i = 0; i < S.orders.length; i++) if (S.orders[i].id == id) return S.orders[i]; err('Заказ не найден'); }
    function makeOrder(items, ts, extra) {
      var dur = Math.max(15, items.reduce(function (a, s) { return a + s.duration_min; }, 0));
      var o = {id: S.nextOrder++, user_id: USER_ID, items: items, total: items.reduce(function (a, s) { return a + s.price; }, 0),
        duration_min: dur, start_ts: ts, end_ts: ts + need(dur), comment: '', phone: '', status: 'new', paid: 0,
        username: 'demo_client', full_name: 'Демо-клиент', created_at: now()};
      for (var k in extra) o[k] = extra[k];
      S.orders.push(o);
      return o;
    }
    function item(s) { return {id: s.id, title: s.title, price: s.price, duration_min: s.duration_min, is_addon: !!s.is_addon}; }
    function freeTs(fromDay, dur) {
      for (var i = fromDay; i < 21; i++) { var sl = daySlots(addDays(todayIso(), i), dur).filter(function (s) { return s.state === 'free'; }); if (sl.length) return sl[Math.min(1, sl.length - 1)].ts; }
      return now() + 86400 * 3;
    }

    // Примеры заказов, чтобы админка не была пустой
    (function seed() {
      var mains = S.services.filter(function (s) { return !s.is_addon; }), adds = S.services.filter(function (s) { return s.is_addon; });
      if (!mains.length) return;
      var m = function (i) { return item(mains[i % mains.length]); };
      makeOrder([m(1)], freeTs(2, 90), {username: 'irina_design', full_name: 'Ирина Волкова', phone: '+7 911 200-40-60', user_id: 2});
      makeOrder([m(0)].concat(adds.length ? [item(adds[0])] : []), freeTs(4, 120), {status: 'in_work', username: 'alex_cad', full_name: 'Алексей Смирнов', phone: '+7 921 555-12-34', comment: 'Ноутбук Lenovo, Windows 11', user_id: 3});
      var past = at(addDays(todayIso(), -6), '15:00');
      makeOrder([m(4)], past, {status: 'done', full_name: 'Демо-клиент', username: 'demo_client'});
    })();

    function q(path) { var i = path.indexOf('?'), o = {}; if (i < 0) return o; path.slice(i + 1).split('&').forEach(function (kv) { var p = kv.split('='); o[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); }); return o; }
    function svcPayload(b) {
      if (!String(b.title || '').trim()) err('Укажите название услуги');
      return {title: String(b.title).trim(), description: String(b.description || ''), price: +b.price || 0, duration_min: +b.duration_min || 0,
        is_addon: b.is_addon ? 1 : 0, emoji: b.emoji || '💻', image: b.image || '', active: b.active === false ? 0 : 1, sort: +b.sort || 0};
    }

    return function (path, method, body) {
      method = method || 'GET'; body = body || {};
      var p = path.split('?')[0], a = q(path), m;
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try { resolve(route()); } catch (e) { reject(e); }
        }, 120);
      });
      function route() {
        if (p === '/api/me') return {user: {phone: ''}, is_admin: true, shop_name: 'Мамкин программист — установка ПО', payment_mode: 'off', cancel_hours: 2, demo: true};
        if (p === '/api/services') return clone(S.services.filter(function (s) { return a.all === '1' || s.active; }));
        if (p === '/api/days') return days(+a.duration || 60, a.exclude);
        if (p === '/api/slots') return daySlots(a.date, +a.duration || 60, a.exclude).map(function (s) { return {ts: s.ts, time: s.time, state: s.state}; });
        if (p === '/api/orders' && method === 'POST') {
          var items = (body.services || []).concat(body.addons || []).map(svcById).filter(Boolean).map(item);
          if (!items.some(function (i) { return !i.is_addon; })) err('Выберите хотя бы одну основную услугу');
          var dur = Math.max(15, items.reduce(function (x, s) { return x + s.duration_min; }, 0));
          var d = iso(msk(body.ts));
          if (!daySlots(d, dur).some(function (s) { return s.ts === body.ts && s.state === 'free'; })) err('Это время уже занято — выберите другое');
          var o = makeOrder(items, body.ts, {comment: body.comment || '', phone: body.phone || ''});
          return {order: pub(o)};
        }
        if (p === '/api/orders/my') return S.orders.filter(function (o) { return o.user_id === USER_ID; }).sort(function (x, y) { return y.start_ts - x.start_ts; }).map(pub);
        if ((m = p.match(/^\/api\/orders\/(\d+)\/cancel$/))) {
          var oc = findOrder(m[1]); if (!canChange(oc)) err('Отменить можно не позднее чем за 2 ч до записи');
          oc.status = 'canceled'; return pub(oc);
        }
        if ((m = p.match(/^\/api\/orders\/(\d+)\/reschedule$/))) {
          var orr = findOrder(m[1]);
          if (!daySlots(iso(msk(body.ts)), orr.duration_min, orr.id).some(function (s) { return s.ts === body.ts && s.state === 'free'; })) err('Это время уже занято — выберите другое');
          orr.start_ts = body.ts; orr.end_ts = body.ts + need(orr.duration_min); return pub(orr);
        }
        if (/^\/api\/orders\/\d+\/pay$/.test(p)) err('В демо онлайн-оплата не подключена');
        if (p === '/api/admin/orders') {
          var counts = {}; S.orders.forEach(function (o) { counts[o.status] = (counts[o.status] || 0) + 1; });
          var list = S.orders.filter(function (o) { return !a.status || o.status === a.status; })
            .sort(function (x, y) { var ax = (x.status === 'new' || x.status === 'in_work'), ay = (y.status === 'new' || y.status === 'in_work'); return ax && ay ? x.start_ts - y.start_ts : y.start_ts - x.start_ts; });
          return {orders: list.map(pub), counts: counts};
        }
        if ((m = p.match(/^\/api\/admin\/orders\/(\d+)\/status$/))) { var os = findOrder(m[1]); os.status = body.status; return pub(os); }
        if (p === '/api/admin/upload') return {url: body.data};
        if (p === '/api/admin/services' && method === 'POST') { var ns = svcPayload(body); ns.id = S.nextSvc++; S.services.push(ns); return {id: ns.id}; }
        if ((m = p.match(/^\/api\/admin\/services\/(\d+)$/))) {
          if (method === 'DELETE') { S.services = S.services.filter(function (s) { return s.id != m[1]; }); return {ok: true}; }
          var sv = svcById(m[1]); var np = svcPayload(body); for (var k in np) sv[k] = np[k]; return {ok: true};
        }
        if (p === '/api/admin/schedule') { if (method === 'PUT') S.schedule = clone(body); return clone(S.schedule); }
        if (p === '/api/admin/days') {
          var res = [], d0 = todayIso();
          for (var i = 0; i <= S.schedule.days_ahead; i++) {
            var dd = addDays(d0, i), sl = daySlots(dd, S.schedule.slot_min);
            res.push({date: dd, off: !!S.daysOff[dd], weekend: !S.schedule.week[String(weekday(dd))],
              booked: sl.filter(function (s) { return s.state === 'booked'; }).length, free: sl.filter(function (s) { return s.state === 'free'; }).length});
          }
          return res;
        }
        if (p === '/api/admin/days/toggle') { var dt = body.date; if (S.daysOff[dt]) delete S.daysOff[dt]; else S.daysOff[dt] = 1; return {off: !!S.daysOff[dt]}; }
        if (p === '/api/admin/slots') return daySlots(a.date, S.schedule.slot_min);
        if (p === '/api/admin/slots/toggle') { if (S.blocked[body.ts]) delete S.blocked[body.ts]; else S.blocked[body.ts] = 1; return {blocked: !!S.blocked[body.ts]}; }
        err('Недоступно в демо');
      }
    };
  };
})();
