/* =====================================================================
   VDJneshan Fun Clubs Global — RKADO-style chatroom layer (external)
   ---------------------------------------------------------------------
   Loaded AFTER the theme scripts. Additive only:
   - Moves existing live DOM nodes (messages/input/users) into a new
     RKADO-style layout. All legacy renderers look nodes up by id, so
     quiz / leaderboard / staff / PVT keep working unchanged.
   - CALLING IS NEVER TOUCHED: no call DOM is moved or hidden, no call
     function is wrapped. Call buttons call the existing
     window.fcCallUser(name) entry point only.
   - Global room = legacy flow byte-for-byte (public MQTT topic).
   - Extra rooms ride a dedicated MQTT connection (window.mqtt lib,
     same public brokers) on neshanrai/funclub/room/<slug>, because the
     legacy fcPublishMqttOnly() serializes a fixed field whitelist and
     would drop a "room" field.
   - If anything expected is missing, this script no-ops silently.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__rkApp) return;
  window.__rkApp = 1;

  var ROOMS = [
    { slug: 'global', name: 'Global', icon: '🌐' },
    { slug: 'nepal',  name: 'Nepal',  icon: '🇳🇵' },
    { slug: 'world',  name: 'World',  icon: '🌍' },
    { slug: 'music',  name: 'Music',  icon: '🎵' },
    { slug: 'games',  name: 'Games',  icon: '🎮' },
    { slug: 'tech',   name: 'Tech',   icon: '💻' },
    { slug: 'fun',    name: 'Fun',    icon: '😄' }
  ];
  var BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
    'wss://broker.emqx.io:8083/mqtt'
  ];
  var PROTECTED_IDS = [
    'vnCallBar','vnIncomingBanner','vnCallMiniPill','vnCallAds','vnCallAdSlot',
    'vnDcCallGrid','vnDcCallTimer','vnCallAccept','vnCallReject','vnCallHang',
    'vnCallStart','vnCallSpeaker','vnCallHear','vnCallMinimize','vnIncAccept',
    'vnIncReject','vnCallMiniOpen','vnCallMiniEnd','vnDcMute','vnDcVideo',
    'vnDcLeaveCall','waHangBtn','vnPvtSheet','vnClubMusic','vnChatGate'
  ];

  var state = {
    room: 'global',
    client: null,
    clientReady: false,
    brokerIdx: 0,
    presence: {},   // name -> {room, ts, flag, bg}
    unread: {},     // slug -> count
    seen: {},       // msg id -> 1 (room msgs only)
    started: false
  };
  ROOMS.forEach(function (r) { state.unread[r.slug] = 0; });

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function myName() {
    try {
      if (window.vx8Chat && typeof window.vx8Chat.me === 'function') {
        var n = window.vx8Chat.me();
        if (n) return String(n);
      }
    } catch (e) {}
    try { if (window.fcMyName) return String(window.fcMyName); } catch (e2) {}
    return '';
  }
  function isPvtMode() {
    try {
      var l = $('vnPvtLabel');
      if (l && l.style.display === 'block') return true;
      var i = $('vnChatInput');
      if (i && /^PVT/.test(i.placeholder || '')) return true;
    } catch (e) {}
    return false;
  }
  function roomName(slug) {
    for (var i = 0; i < ROOMS.length; i++) if (ROOMS[i].slug === slug) return ROOMS[i].name;
    return slug;
  }
  function fmtTime(ts) {
    try {
      var d = new Date(ts || Date.now());
      var h = d.getHours(), m = d.getMinutes();
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    } catch (e) { return ''; }
  }
  function nameColor(name, bg) {
    if (bg && /^#[0-9a-fA-F]{3,8}$/.test(bg)) return bg;
    var cols = ['#2ed573','#00d4ff','#ff9ff3','#ffd700','#a78bfa','#f9a826','#4ecdc4','#ff6b81'];
    var h = 0, s = String(name || 'u');
    for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return cols[Math.abs(h) % cols.length];
  }

  /* ---------------- layout ---------------- */
  function moveNode(id, parent) {
    var el = $(id);
    if (el && parent) { try { parent.appendChild(el); } catch (e) {} }
    return el;
  }
  function containsProtected(el) {
    for (var i = 0; i < PROTECTED_IDS.length; i++) {
      if (el.id === PROTECTED_IDS[i]) return true;
      try { if (el.querySelector && el.querySelector('#' + PROTECTED_IDS[i])) return true; } catch (e) {}
    }
    return false;
  }
  function buildLayout() {
    var roomEl = $('vnChatRoom');
    var msgs = $('vnChatMsgs');
    if (!roomEl || !msgs) return false;

    var app = document.createElement('div');
    app.id = 'rkApp';
    app.innerHTML =
      '<div class="rk-head">' +
        '<div class="rk-title">💬 VDJneshan Fun Clubs <span>Global</span></div>' +
        '<div class="rk-room-now" id="rkRoomNow">🌐 Global room</div>' +
      '</div>' +
      '<div class="rk-body">' +
        '<aside class="rk-rooms" id="rkRooms"></aside>' +
        '<section class="rk-center">' +
          '<div class="rk-quiz-slot" id="rkQuizSlot"></div>' +
          '<div class="rk-msgs-slot" id="rkMsgsSlot"></div>' +
          '<div class="rk-bottom" id="rkBottom"></div>' +
        '</section>' +
        '<aside class="rk-side">' +
          '<div class="rk-users-head">👥 In this room</div>' +
          '<div class="rk-users" id="rkUsers"></div>' +
          '<div class="rk-side-slot" id="rkSideSlot"></div>' +
        '</aside>' +
      '</div>';
    roomEl.insertBefore(app, roomEl.firstChild);
    roomEl.classList.add('rk-on');

    // Move live nodes (by id; renderers look them up per call)
    moveNode('vnQuizBox', $('rkQuizSlot'));
    moveNode('vnChatMsgs', $('rkMsgsSlot'));
    var bottom = $('rkBottom');
    moveNode('vnPvtLabel', bottom);
    moveNode('vnReplyBar', bottom);
    moveNode('vnTyping', bottom);
    moveNode('vnMediaBar', bottom);
    moveNode('vnEmojiPanel', bottom);
    moveNode('vnMsgToast', bottom);
    var row = document.createElement('div');
    row.className = 'rk-inputrow';
    bottom.appendChild(row);
    moveNode('vnChatInput', row);
    moveNode('vnChatSend', row);
    var side = $('rkSideSlot');
    moveNode('vnChatUsers', side);
    moveNode('vnLeaderboard', side);
    moveNode('vnStaffList', side);

    // Hide leftover old chrome ONLY where it holds no protected/call nodes
    // and none of the moved nodes.
    var kids = Array.prototype.slice.call(roomEl.children);
    kids.forEach(function (el) {
      if (el === app) return;
      if (containsProtected(el)) return;
      try { el.classList.add('rk-hidden'); } catch (e) {}
    });

    msgs.classList.add('rk-room-global');
    return true;
  }

  /* ---------------- rooms UI ---------------- */
  function roomCounts() {
    var counts = {};
    ROOMS.forEach(function (r) { counts[r.slug] = 0; });
    var now = Date.now();
    for (var n in state.presence) {
      var p = state.presence[n];
      if (!p || now - p.ts > 100000) continue;
      var slug = counts.hasOwnProperty(p.room) ? p.room : 'global';
      counts[slug]++;
    }
    return counts;
  }
  function renderRooms() {
    var box = $('rkRooms');
    if (!box) return;
    var counts = roomCounts();
    var html = '<div class="rk-rooms-head">🏠 Chatrooms</div>';
    ROOMS.forEach(function (r) {
      var active = state.room === r.slug ? ' active' : '';
      var un = state.unread[r.slug] || 0;
      html += '<button type="button" class="rk-room-btn' + active + '" data-rkroom-btn="' + r.slug + '">' +
        '<span class="rk-room-ico">' + r.icon + '</span>' +
        '<span class="rk-room-name">' + esc(r.name) + '</span>' +
        '<span class="rk-room-count">' + (counts[r.slug] || 0) + '</span>' +
        (un ? '<span class="rk-room-unread">' + un + '</span>' : '') +
        '</button>';
    });
    box.innerHTML = html;
    var btns = box.querySelectorAll('[data-rkroom-btn]');
    Array.prototype.forEach.call(btns, function (b) {
      b.onclick = function () { switchRoom(b.getAttribute('data-rkroom-btn')); };
    });
  }
  function renderUsers() {
    var box = $('rkUsers');
    if (!box) return;
    var now = Date.now();
    var me = myName().toLowerCase();
    var list = [];
    for (var n in state.presence) {
      var p = state.presence[n];
      if (!p || now - p.ts > 100000) continue;
      if ((p.room || 'global') !== state.room) continue;
      list.push({ n: n, flag: p.flag || '💬', bg: p.bg || '' });
    }
    list.sort(function (a, b) { return a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1; });
    if (!list.length) {
      box.innerHTML = '<div class="rk-users-empty">No one here yet — say hi! 👋</div>';
      return;
    }
    var html = '';
    list.forEach(function (u) {
      var isMe = u.n.toLowerCase() === me;
      html += '<div class="rk-user">' +
        '<span class="rk-user-dot"></span>' +
        '<span class="rk-user-name" style="color:' + nameColor(u.n, u.bg) + '">' + esc(u.n) + (isMe ? ' (you)' : '') + '</span>' +
        '<span class="rk-user-flag">' + esc(u.flag) + '</span>' +
        (isMe ? '' :
          '<button type="button" class="rk-mini-btn" data-rk-pvt="' + esc(u.n) + '" title="Private chat">💬</button>' +
          '<button type="button" class="rk-mini-btn rk-call-btn" data-rk-call="' + esc(u.n) + '" title="Voice call">📞</button>') +
        '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-pvt]'), function (b) {
      b.onclick = function () {
        var who = b.getAttribute('data-rk-pvt');
        try { if (window.fcStartPvtChat) window.fcStartPvtChat(who); } catch (e) {}
        try { var i = $('vnChatInput'); if (i) i.focus(); } catch (e2) {}
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-call]'), function (b) {
      b.onclick = function () {
        var who = b.getAttribute('data-rk-call');
        // Existing calling entry point only — calling system itself untouched.
        try { if (window.fcCallUser) window.fcCallUser(who); } catch (e) {}
      };
    });
  }
  function sysLine(slug, text) {
    var box = $('vnChatMsgs');
    if (!box) return;
    var d = document.createElement('div');
    d.className = 'vn-msg system rk-sys';
    d.setAttribute('data-rkroom', slug);
    d.innerHTML = '<div class="vn-msg-body"><div class="vn-msg-text">' + esc(text) + '</div></div>';
    box.appendChild(d);
    box.scrollTop = box.scrollHeight;
  }
  function switchRoom(slug) {
    if (!slug || slug === state.room) { renderRooms(); return; }
    state.room = slug;
    state.unread[slug] = 0;
    var box = $('vnChatMsgs');
    if (box) {
      ROOMS.forEach(function (r) { box.classList.remove('rk-room-' + r.slug); });
      box.classList.add('rk-room-' + slug);
      box.scrollTop = box.scrollHeight;
    }
    var now = $('rkRoomNow');
    if (now) {
      var icon = '';
      ROOMS.forEach(function (r) { if (r.slug === slug) icon = r.icon; });
      now.textContent = icon + ' ' + roomName(slug) + ' room';
    }
    sysLine(slug, '➡️ You joined the ' + roomName(slug) + ' room');
    publishPresence();
    renderRooms();
    renderUsers();
  }

  /* ---------------- room messages ---------------- */
  function renderRoomMsg(data) {
    var box = $('vnChatMsgs');
    if (!box || !data) return;
    var slug = data.room || 'global';
    if (data.id) {
      if (state.seen[data.id]) return;
      state.seen[data.id] = 1;
    }
    var me = myName();
    var isMe = me && String(data.n || '').toLowerCase() === me.toLowerCase();
    var d = document.createElement('div');
    d.className = 'vn-msg rk-msg' + (isMe ? ' me' : '');
    d.setAttribute('data-rkroom', slug);
    d.innerHTML =
      '<span class="rk-time">' + fmtTime(data.ts) + '</span> ' +
      '<span class="rk-name" style="color:' + nameColor(data.n, data.bg) + '">' + esc(data.n || 'User') + '</span>' +
      (data.flag ? ' <span class="rk-flag">' + esc(data.flag) + '</span>' : '') +
      '<span class="rk-colon">:</span> ' +
      '<span class="rk-text">' + esc(data.t || '') + '</span>';
    box.appendChild(d);
    while (box.children.length > 120) box.removeChild(box.firstChild);
    if (slug === state.room) {
      box.scrollTop = box.scrollHeight;
    } else {
      state.unread[slug] = (state.unread[slug] || 0) + 1;
      renderRooms();
    }
    if (data.n) {
      state.presence[data.n] = { room: slug, ts: Date.now(), flag: data.flag || '💬', bg: data.bg || '' };
    }
  }
  function roomSend(text) {
    var name = myName();
    if (!name) return;
    var payload = {
      n: name, t: String(text).substring(0, 300), flag: '💬', bg: '#00d4ff',
      ts: Date.now(),
      id: name + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      room: state.room, type: 'chat'
    };
    renderRoomMsg(payload);
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/room/' + state.room, JSON.stringify(payload), { qos: 0, retain: false });
      }
    } catch (e) {}
  }

  /* ---------------- presence ---------------- */
  function publishPresence() {
    var name = myName();
    if (!name || !state.clientReady || !state.client) return;
    try {
      state.client.publish('neshanrai/funclub/presence', JSON.stringify({
        type: 'presence', n: name, flag: '💬', bg: '#00d4ff',
        ts: Date.now(), online: 1, room: state.room
      }), { qos: 0, retain: false });
    } catch (e) {}
  }
  function onPresence(data) {
    if (!data || !data.n) return;
    if (data.online === 0) {
      delete state.presence[data.n];
    } else {
      state.presence[data.n] = {
        room: data.room || 'global', ts: Date.now(),
        flag: data.flag || '💬', bg: data.bg || ''
      };
    }
    renderRooms();
    renderUsers();
  }

  /* ---------------- own MQTT connection ---------------- */
  function connectMqtt() {
    if (typeof window.mqtt === 'undefined' || !window.mqtt.connect) {
      setTimeout(connectMqtt, 2500);
      return;
    }
    if (state.client) return;
    var url = BROKERS[state.brokerIdx % BROKERS.length];
    state.brokerIdx++;
    try {
      var client = window.mqtt.connect(url, {
        clientId: 'rk_' + Math.random().toString(16).slice(2, 12),
        clean: true, connectTimeout: 10000, reconnectPeriod: 5000, protocolVersion: 4
      });
      state.client = client;
      client.on('connect', function () {
        state.clientReady = true;
        try {
          client.subscribe('neshanrai/funclub/room/+', { qos: 0 });
          client.subscribe('neshanrai/funclub/presence', { qos: 0 });
        } catch (e) {}
        publishPresence();
      });
      client.on('message', function (topic, payload) {
        try {
          var data = JSON.parse(payload.toString());
          if (!data) return;
          if (topic === 'neshanrai/funclub/presence' && data.type === 'presence') {
            onPresence(data);
          } else if (topic.indexOf('neshanrai/funclub/room/') === 0) {
            if (!data.room) data.room = topic.split('/').pop();
            renderRoomMsg(data);
          }
        } catch (e) {}
      });
      client.on('close', function () {
        state.clientReady = false;
        state.client = null;
        setTimeout(connectMqtt, 4000);
      });
      client.on('error', function () { try { client.end(true); } catch (e) {} });
    } catch (e) {
      state.client = null;
      setTimeout(connectMqtt, 4000);
    }
  }

  /* ---------------- send wrapping ---------------- */
  function wrapSend() {
    var sendBtn = $('vnChatSend');
    var input = $('vnChatInput');
    if (!sendBtn || !input || sendBtn.__rkWrapped) return;
    sendBtn.__rkWrapped = 1;
    var origClick = sendBtn.onclick;
    var origKey = input.onkeydown;
    function tryRoomSend() {
      if (state.room === 'global' || isPvtMode()) return false;
      var v = (input.value || '').trim();
      if (!v) return false;
      if (v.charAt(0) === '.') return false;      // .help/.quiz/.top/.score → legacy
      if (!myName()) return false;                 // legacy shows "join first"
      try {
        if (window.vdjModerateSend && window.vdjModerateSend(v)) { input.value = ''; return true; }
      } catch (e) {}
      roomSend(v);
      input.value = '';
      return true;
    }
    sendBtn.onclick = function (ev) {
      if (tryRoomSend()) return;
      if (origClick) return origClick.call(this, ev);
    };
    input.onkeydown = function (ev) {
      if (ev && ev.key === 'Enter' && tryRoomSend()) { ev.preventDefault(); return; }
      if (origKey) return origKey.call(this, ev);
    };
  }

  /* ---------------- init ---------------- */
  function ready() {
    return !!($('vnChatRoom') && $('vnChatMsgs') && $('vnChatSend') && $('vnChatInput') && window.vx8Chat);
  }
  function init() {
    try {
      if (!buildLayout()) return;
      renderRooms();
      renderUsers();
      wrapSend();
      connectMqtt();
      setInterval(function () {
        try {
          publishPresence();
          renderRooms();
          renderUsers();
        } catch (e) {}
      }, 45000);
      state.started = true;
    } catch (e) {
      try { console.warn('rkApp init', e); } catch (e2) {}
    }
  }
  var tries = 0;
  (function waitReady() {
    if (ready()) { init(); return; }
    if (++tries > 40) return; // ~20s then no-op silently
    setTimeout(waitReady, 500);
  })();

  // Test hooks (harmless in production)
  window.__rkAppTest = {
    state: state,
    switchRoom: switchRoom,
    renderRoomMsg: renderRoomMsg,
    onPresence: onPresence,
    roomSend: roomSend,
    inject: function (topic, obj) {
      if (topic === 'neshanrai/funclub/presence') onPresence(obj);
      else renderRoomMsg(obj);
    }
  };
})();
