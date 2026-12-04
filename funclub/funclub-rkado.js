/* =====================================================================
   VDJneshan Fun Clubs Global — FULL RKADO-app-style system (v2)
   ---------------------------------------------------------------------
   External layer, loaded AFTER the theme scripts. Additive only:
   - Builds a full app shell inside #vnChatRoom: header, tabs
     (Rooms | Chats | People | Games | Profile), RKADO-style room
     cards, create-your-own rooms, room chat with gifts + emoticons,
     PVT chats list, people + profile popups, games (quiz +
     leaderboard), own profile, and a posts (miniblog-lite) feed.
   - Moves existing live DOM nodes (messages/input/users/quiz/
     leaderboard) into the shell. All legacy renderers look nodes up
     by id, so quiz / leaderboard / staff / PVT keep working.
   - CALLING IS NEVER TOUCHED: no call DOM is moved or hidden, no call
     function is wrapped. Call buttons call the existing
     window.fcCallUser(name) entry point only.
   - Global room text = legacy flow byte-for-byte (public MQTT topic).
     Extra rooms + gifts + posts ride a dedicated MQTT connection
     (window.mqtt lib, same public brokers), because the legacy
     fcPublishMqttOnly() serializes a fixed field whitelist.
   - Scores are READ (never written) from the legacy quiz score
     localStorage keys for display only.
   - If anything expected is missing, this script no-ops silently.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__rkApp) return;
  window.__rkApp = 2;

  var OFFICIAL_ROOMS = [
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
  var GIFTS = [
    { e: '🌹', name: 'Rose' }, { e: '🎁', name: 'Gift Box' },
    { e: '🎂', name: 'Cake' }, { e: '⭐', name: 'Star' },
    { e: '🔥', name: 'Fire' }, { e: '💎', name: 'Diamond' },
    { e: '🍫', name: 'Chocolate' }, { e: '🏆', name: 'Trophy' }
  ];
  var EMOTICONS = ['😀','😂','🤣','😊','😍','😘','😎','🤔','😴','😭','😡','🥳','😜','🤗','🙏','👍','👎','👏','🔥','❤️','💯','🎉','🎵','🎮','⚽','🍺','☕','🌹','⭐','💎','👋','🙌','💪','🤝','😅','🫡'];
  var PROTECTED_IDS = [
    'vnCallBar','vnIncomingBanner','vnCallMiniPill','vnCallAds','vnCallAdSlot',
    'vnDcCallGrid','vnDcCallTimer','vnCallAccept','vnCallReject','vnCallHang',
    'vnCallStart','vnCallSpeaker','vnCallHear','vnCallMinimize','vnIncAccept',
    'vnIncReject','vnCallMiniOpen','vnCallMiniEnd','vnDcMute','vnDcVideo',
    'vnDcLeaveCall','waHangBtn','vnPvtSheet','vnClubMusic','vnChatGate'
  ];
  var LS_ROOMS = 'rkRooms2', LS_POSTS = 'rkPosts2', LS_PVT = 'rkPvt2';

  var state = {
    tab: 'rooms',        // rooms | chats | people | games | profile
    view: 'list',        // rooms tab: list | room
    room: 'global',
    rooms: OFFICIAL_ROOMS.slice(),
    client: null,
    clientReady: false,
    brokerIdx: 0,
    presence: {},        // name -> {room, ts, flag, bg}
    unread: {},          // slug -> count
    seen: {},            // msg id -> 1 (room msgs only)
    lastMsg: {},         // slug -> {n, t, ts}
    posts: [],           // [{id,n,t,ts,likes:[names]}]
    pvtRecent: [],       // [{n, ts}]
    started: false,
    joinedAt: Date.now()
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function lsGet(k, dflt) {
    try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : dflt; } catch (e) { return dflt; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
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
  function roomObj(slug) {
    for (var i = 0; i < state.rooms.length; i++) if (state.rooms[i].slug === slug) return state.rooms[i];
    return null;
  }
  function roomName(slug) { var r = roomObj(slug); return r ? r.name : slug; }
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
  function avatarHtml(name, bg, size) {
    var ch = esc(String(name || '?').charAt(0).toUpperCase());
    return '<span class="rk2-av" style="background:' + nameColor(name, bg) + (size ? ';width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.45) + 'px' : '') + '">' + ch + '</span>';
  }
  function slugify(name) {
    return String(name || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
  }
  /* Scores: read-only from legacy quiz localStorage (display only). */
  function readScores() {
    try {
      var day = 'vn_quiz_day_' + new Date().toISOString().slice(0, 10);
      var s = JSON.parse(localStorage.getItem(day) || localStorage.getItem('vn_quiz_scores') || '{}');
      return (s && typeof s === 'object') ? s : {};
    } catch (e) { return {}; }
  }
  function scoreOf(name) {
    if (!name) return null;
    var s = readScores();
    if (typeof s[name] === 'number') return s[name];
    var lk = String(name).toLowerCase();
    for (var k in s) if (String(k).toLowerCase() === lk && typeof s[k] === 'number') return s[k];
    return null;
  }
  function levelOf(score) {
    if (score == null || score < 0) return null;
    return Math.floor(Math.sqrt(score / 50)) + 1;
  }

  /* ---------------- layout / app shell ---------------- */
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
      '<style id="rkFilterStyle"></style>' +
      '<div class="rk2-head">' +
        '<div class="rk2-brand">💬 VDJneshan <span>Fun Clubs Global</span> <span class="rk2-live">● LIVE</span></div>' +
        '<div class="rk2-head-r">' +
          '<span class="rk2-online" id="rkOnline">👥 …</span>' +
          '<span class="rk2-mechip" id="rkMeChip"></span>' +
        '</div>' +
      '</div>' +
      '<div class="rk2-tabs" id="rkTabs">' +
        '<button type="button" class="rk2-tab" data-rk-tab="rooms">🏠 Rooms <span class="rk2-badge" id="rkBadgeRooms"></span></button>' +
        '<button type="button" class="rk2-tab" data-rk-tab="chats">💬 Chats</button>' +
        '<button type="button" class="rk2-tab" data-rk-tab="people">👥 People</button>' +
        '<button type="button" class="rk2-tab" data-rk-tab="games">🎮 Games</button>' +
        '<button type="button" class="rk2-tab" data-rk-tab="profile">🪪 Profile</button>' +
      '</div>' +
      '<div class="rk2-panes">' +
        /* ROOMS LIST */
        '<div class="rk2-pane" id="rkPaneRooms">' +
          '<div class="rk2-sec-head">🏠 Chatrooms <span class="rk2-sec-sub">tap a room to join</span></div>' +
          '<div class="rk2-roomcards" id="rkRoomCards"></div>' +
          '<div class="rk2-create">' +
            '<input id="rkNewRoomName" type="text" maxlength="24" placeholder="New room name…">' +
            '<button type="button" id="rkCreateRoomBtn">➕ Create Room</button>' +
          '</div>' +
          '<div class="rk2-sec-head">📝 Posts <span class="rk2-sec-sub">miniblog</span></div>' +
          '<div class="rk2-postbox">' +
            '<input id="rkPostInput" type="text" maxlength="280" placeholder="Share something with the club…">' +
            '<button type="button" id="rkPostBtn">Post</button>' +
          '</div>' +
          '<div class="rk2-posts" id="rkPosts"></div>' +
        '</div>' +
        /* ROOM VIEW */
        '<div class="rk2-pane" id="rkPaneRoom">' +
          '<div class="rk2-roombar">' +
            '<button type="button" class="rk2-back" id="rkBackBtn">⬅ Rooms</button>' +
            '<span class="rk2-roomtitle" id="rkRoomNow">🌐 Global room</span>' +
            '<span class="rk2-roomcount" id="rkRoomCount"></span>' +
          '</div>' +
          '<div class="rk2-strip" id="rkStrip"></div>' +
          '<div class="rk-msgs-slot" id="rkMsgsSlot"></div>' +
          '<div class="rk2-giftbar" id="rkGiftBar"></div>' +
          '<div class="rk2-emopanel" id="rkEmoPanel" style="display:none"></div>' +
          '<div class="rk-bottom" id="rkBottom"></div>' +
        '</div>' +
        /* CHATS */
        '<div class="rk2-pane" id="rkPaneChats">' +
          '<div class="rk2-sec-head">💬 Private chats</div>' +
          '<div class="rk2-pvtlist" id="rkPvtList"></div>' +
          '<div class="rk2-slot" id="rkDcPvtSlot"></div>' +
          '<div class="rk2-hint">Tap a chat to continue it in the room view (PVT mode). New PVT: People tab → tap a user → PVT.</div>' +
        '</div>' +
        /* PEOPLE */
        '<div class="rk2-pane" id="rkPanePeople">' +
          '<div class="rk2-sec-head">👥 People online</div>' +
          '<div class="rk2-people" id="rkPeople"></div>' +
          '<div class="rk2-sec-head">📋 Roster</div>' +
          '<div class="rk2-slot" id="rkRosterSlot"></div>' +
        '</div>' +
        /* GAMES */
        '<div class="rk2-pane" id="rkPaneGames">' +
          '<div class="rk2-sec-head">🎮 Games</div>' +
          '<div class="rk2-scorechip" id="rkScoreChip"></div>' +
          '<div class="rk2-hint">Type <b>.quiz</b> in any room to play the quiz · <b>.top</b> for leaderboard · <b>.score</b> for your score.</div>' +
          '<div class="rk2-slot" id="rkQuizSlot"></div>' +
          '<div class="rk2-slot" id="rkLbSlot"></div>' +
        '</div>' +
        /* PROFILE */
        '<div class="rk2-pane" id="rkPaneProfile">' +
          '<div class="rk2-sec-head">🪪 My profile</div>' +
          '<div class="rk2-profile" id="rkProfile"></div>' +
        '</div>' +
      '</div>' +
      '<div class="rk2-popup" id="rkPopup" style="display:none"></div>';
    roomEl.insertBefore(app, roomEl.firstChild);
    roomEl.classList.add('rk-on');

    // Move live nodes (by id; renderers look them up per call)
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
    row.innerHTML = '<button type="button" class="rk2-emo-btn" id="rkEmoBtn" title="Emoticons">😀</button>';
    bottom.appendChild(row);
    moveNode('vnChatInput', row);
    moveNode('vnChatSend', row);
    moveNode('vnQuizBox', $('rkQuizSlot'));
    moveNode('vnLeaderboard', $('rkLbSlot'));
    moveNode('vnDcPvtList', $('rkDcPvtSlot'));
    var roster = $('rkRosterSlot');
    moveNode('vnChatUsers', roster);
    moveNode('vnStaffList', roster);

    // Hide leftover old chrome ONLY where it holds no protected/call nodes
    // and none of the moved nodes.
    var kids = Array.prototype.slice.call(roomEl.children);
    kids.forEach(function (el) {
      if (el === app) return;
      if (containsProtected(el)) return;
      try { el.classList.add('rk-hidden'); } catch (e) {}
    });

    // Wire shell controls
    Array.prototype.forEach.call(app.querySelectorAll('[data-rk-tab]'), function (b) {
      b.onclick = function () { switchTab(b.getAttribute('data-rk-tab')); };
    });
    var back = $('rkBackBtn');
    if (back) back.onclick = function () { state.view = 'list'; showPanes(); renderRooms(); };
    var cr = $('rkCreateRoomBtn');
    if (cr) cr.onclick = function () { createRoomFromInput(); };
    var crIn = $('rkNewRoomName');
    if (crIn) crIn.onkeydown = function (ev) { if (ev && ev.key === 'Enter') createRoomFromInput(); };
    var pb = $('rkPostBtn');
    if (pb) pb.onclick = function () { publishPostFromInput(); };
    var pi = $('rkPostInput');
    if (pi) pi.onkeydown = function (ev) { if (ev && ev.key === 'Enter') publishPostFromInput(); };
    var eb = $('rkEmoBtn');
    if (eb) eb.onclick = function () { toggleEmoPanel(); };
    renderGiftBar();
    renderEmoPanel();

    msgs.classList.add('rk-room-global');
    applyFilter('global');
    showPanes();
    return true;
  }

  /* ---------------- tabs / panes ---------------- */
  function switchTab(tab) {
    state.tab = tab;
    if (tab !== 'rooms') state.view = state.view; // keep room view state
    showPanes();
    if (tab === 'rooms') renderRooms();
    if (tab === 'chats') renderPvtList();
    if (tab === 'people') renderPeople();
    if (tab === 'games') renderGames();
    if (tab === 'profile') renderProfile();
    renderHeader();
  }
  function showPanes() {
    var map = {
      rooms: state.view === 'room' ? 'rkPaneRoom' : 'rkPaneRooms',
      chats: 'rkPaneChats', people: 'rkPanePeople',
      games: 'rkPaneGames', profile: 'rkPaneProfile'
    };
    var active = map[state.tab] || 'rkPaneRooms';
    ['rkPaneRooms','rkPaneRoom','rkPaneChats','rkPanePeople','rkPaneGames','rkPaneProfile'].forEach(function (id) {
      var el = $(id);
      if (el) el.style.display = (id === active) ? 'block' : 'none';
    });
    Array.prototype.forEach.call(document.querySelectorAll('#rkApp [data-rk-tab]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-rk-tab') === state.tab);
    });
    var box = $('vnChatMsgs');
    if (box && active === 'rkPaneRoom') box.scrollTop = box.scrollHeight;
  }
  function renderHeader() {
    var on = $('rkOnline');
    if (on) {
      var n = freshPresence().length;
      if (!n) {
        var legacy = $('vnChatCount');
        on.textContent = '👥 ' + (legacy && legacy.textContent ? legacy.textContent.trim() : 'online');
      } else {
        on.textContent = '👥 ' + n + ' online';
      }
    }
    var chip = $('rkMeChip');
    if (chip) {
      var me = myName();
      chip.innerHTML = me ? avatarHtml(me, '', 24) + '<span class="rk2-mename">' + esc(me) + '</span>' : '';
    }
    var badge = $('rkBadgeRooms');
    if (badge) {
      var total = 0;
      for (var s in state.unread) total += state.unread[s] || 0;
      badge.textContent = total ? String(total) : '';
      badge.style.display = total ? 'inline-block' : 'none';
    }
  }
  function freshPresence() {
    var now = Date.now(), out = [];
    for (var n in state.presence) {
      var p = state.presence[n];
      if (p && now - p.ts <= 100000) out.push({ n: n, room: p.room || 'global', flag: p.flag || '💬', bg: p.bg || '', ts: p.ts });
    }
    return out;
  }

  /* ---------------- rooms ---------------- */
  function loadCustomRooms() {
    var saved = lsGet(LS_ROOMS, []);
    if (Array.isArray(saved)) {
      saved.forEach(function (r) {
        if (r && r.slug && /^[a-z0-9_]{2,24}$/.test(r.slug) && !roomObj(r.slug)) {
          state.rooms.push({ slug: r.slug, name: String(r.name || r.slug).slice(0, 24), icon: r.icon || '💬' });
        }
      });
    }
    state.rooms.forEach(function (r) { if (state.unread[r.slug] == null) state.unread[r.slug] = 0; });
  }
  function saveCustomRooms() {
    var custom = state.rooms.filter(function (r) {
      return !OFFICIAL_ROOMS.some(function (o) { return o.slug === r.slug; });
    });
    lsSet(LS_ROOMS, custom.slice(0, 50));
  }
  function roomCounts() {
    var counts = {};
    state.rooms.forEach(function (r) { counts[r.slug] = 0; });
    freshPresence().forEach(function (u) {
      var slug = counts.hasOwnProperty(u.room) ? u.room : 'global';
      counts[slug]++;
    });
    return counts;
  }
  function renderRooms() {
    var box = $('rkRoomCards');
    if (!box) return;
    var counts = roomCounts();
    var html = '';
    state.rooms.forEach(function (r) {
      var last = state.lastMsg[r.slug];
      var un = state.unread[r.slug] || 0;
      html += '<div class="rk2-roomcard' + (state.room === r.slug ? ' active' : '') + '" data-rkroom-card="' + r.slug + '">' +
        '<span class="rk2-roomico">' + r.icon + '</span>' +
        '<span class="rk2-roommeta">' +
          '<span class="rk2-roomname">' + esc(r.name) + (un ? ' <span class="rk2-badge">' + un + '</span>' : '') + '</span>' +
          '<span class="rk2-roomlast">' + (last ? esc(last.n) + ': ' + esc(String(last.t || '').slice(0, 42)) : 'Be the first to say hi 👋') + '</span>' +
        '</span>' +
        '<span class="rk2-roomside">' +
          '<span class="rk-room-count">' + (counts[r.slug] || 0) + ' online</span>' +
          (last ? '<span class="rk2-roomtime">' + fmtTime(last.ts) + '</span>' : '') +
          '<button type="button" class="rk2-joinbtn" data-rkroom-btn="' + r.slug + '">Join</button>' +
        '</span>' +
      '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rkroom-btn]'), function (b) {
      b.onclick = function () { switchRoom(b.getAttribute('data-rkroom-btn')); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-rkroom-card]'), function (c) {
      c.onclick = function (ev) {
        if (ev && ev.target && ev.target.getAttribute && ev.target.getAttribute('data-rkroom-btn')) return;
        switchRoom(c.getAttribute('data-rkroom-card'));
      };
    });
    renderHeader();
  }
  function addRoom(slug, name, icon) {
    if (!slug || roomObj(slug)) return false;
    state.rooms.push({ slug: slug, name: String(name || slug).slice(0, 24), icon: icon || '💬' });
    state.unread[slug] = 0;
    saveCustomRooms();
    return true;
  }
  function createRoomFromInput() {
    var inp = $('rkNewRoomName');
    if (!inp) return;
    var name = (inp.value || '').trim();
    var slug = slugify(name);
    if (slug.length < 2) return;
    if (!roomObj(slug)) {
      addRoom(slug, name, '💬');
      try {
        if (state.clientReady && state.client) {
          state.client.publish('neshanrai/funclub/rooms', JSON.stringify({
            type: 'room', slug: slug, name: name, icon: '💬', by: myName(), ts: Date.now()
          }), { qos: 0, retain: false });
        }
      } catch (e) {}
    }
    inp.value = '';
    switchRoom(slug);
  }
  function onRoomsAnnounce(data) {
    if (!data || data.type !== 'room') return;
    var slug = slugify(data.slug || '');
    if (slug.length < 2) return;
    if (addRoom(slug, data.name || slug, data.icon || '💬')) renderRooms();
  }
  function applyFilter(slug) {
    var st = $('rkFilterStyle');
    if (!st) return;
    if (slug === 'global') {
      st.textContent = '#vnChatMsgs .vn-msg[data-rkroom]:not([data-rkroom="global"]){display:none!important}';
    } else {
      st.textContent = '#vnChatMsgs .vn-msg:not([data-rkroom="' + slug + '"]){display:none!important}';
    }
  }
  function switchRoom(slug) {
    if (!slug) return;
    if (!roomObj(slug)) addRoom(slug, slug, '💬');
    var changed = slug !== state.room;
    state.room = slug;
    state.unread[slug] = 0;
    state.tab = 'rooms';
    state.view = 'room';
    var box = $('vnChatMsgs');
    if (box) {
      state.rooms.forEach(function (r) { box.classList.remove('rk-room-' + r.slug); });
      box.classList.add('rk-room-' + slug);
    }
    applyFilter(slug);
    var now = $('rkRoomNow');
    if (now) {
      var r = roomObj(slug);
      now.textContent = (r ? r.icon : '💬') + ' ' + roomName(slug) + ' room';
    }
    if (changed) sysLine(slug, '➡️ You joined the ' + roomName(slug) + ' room');
    publishPresence();
    showPanes();
    renderRooms();
    renderUsers();
    renderGiftBar();
    if (box) box.scrollTop = box.scrollHeight;
  }

  /* ---------------- room view: users strip, messages, gifts ---------------- */
  function renderUsers() {
    var strip = $('rkStrip');
    var cnt = $('rkRoomCount');
    var me = myName().toLowerCase();
    var list = freshPresence().filter(function (u) { return u.room === state.room; });
    list.sort(function (a, b) { return a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1; });
    if (cnt) cnt.textContent = list.length + ' here';
    if (!strip) return;
    if (!list.length) {
      strip.innerHTML = '<span class="rk-users-empty">No one here yet — say hi! 👋</span>';
      return;
    }
    var html = '';
    list.forEach(function (u) {
      var isMe = u.n.toLowerCase() === me;
      html += '<span class="rk2-chip" data-rk-user="' + esc(u.n) + '">' +
        avatarHtml(u.n, u.bg, 20) +
        '<span class="rk-user-name" style="color:' + nameColor(u.n, u.bg) + '">' + esc(u.n) + (isMe ? ' (you)' : '') + '</span>' +
        (isMe ? '' :
          '<button type="button" class="rk-mini-btn" data-rk-pvt="' + esc(u.n) + '" title="Private chat">💬</button>' +
          '<button type="button" class="rk-mini-btn rk-call-btn" data-rk-call="' + esc(u.n) + '" title="Voice call">📞</button>') +
        '</span>';
    });
    strip.innerHTML = html;
    wireUserButtons(strip);
  }
  function wireUserButtons(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-rk-pvt]'), function (b) {
      b.onclick = function (ev) {
        if (ev) ev.stopPropagation();
        startPvt(b.getAttribute('data-rk-pvt'));
      };
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-rk-call]'), function (b) {
      b.onclick = function (ev) {
        if (ev) ev.stopPropagation();
        var who = b.getAttribute('data-rk-call');
        // Existing calling entry point only — calling system itself untouched.
        try { if (window.fcCallUser) window.fcCallUser(who); } catch (e) {}
      };
    });
  }
  function startPvt(who) {
    if (!who) return;
    recordPvt(who);
    try { if (window.fcStartPvtChat) window.fcStartPvtChat(who); } catch (e) {}
    state.tab = 'rooms';
    state.view = 'room';
    showPanes();
    try { var i = $('vnChatInput'); if (i) i.focus(); } catch (e2) {}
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
  function renderGiftBanner(data, slug) {
    var box = $('vnChatMsgs');
    if (!box) return;
    var d = document.createElement('div');
    d.className = 'vn-msg rk-gift';
    d.setAttribute('data-rkroom', slug);
    var toTxt = data.to ? ' to <b>' + esc(data.to) + '</b>' : ' to the room';
    d.innerHTML = '<span class="rk-gift-ico">' + esc(data.gift || '🎁') + '</span> <b>' +
      esc(data.n || 'Someone') + '</b> sent ' + esc(data.gift || '🎁') + ' ' +
      esc(data.giftName || 'Gift') + toTxt + ' <span class="rk-time">' + fmtTime(data.ts) + '</span>';
    box.appendChild(d);
    while (box.children.length > 140) box.removeChild(box.firstChild);
    if (slug === state.room) box.scrollTop = box.scrollHeight;
  }
  function renderRoomMsg(data) {
    var box = $('vnChatMsgs');
    if (!box || !data) return;
    var slug = data.room || 'global';
    if (data.id) {
      if (state.seen[data.id]) return;
      state.seen[data.id] = 1;
    }
    if (data.type === 'gift') {
      renderGiftBanner(data, slug);
    } else {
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
      while (box.children.length > 140) box.removeChild(box.firstChild);
      if (slug === state.room) box.scrollTop = box.scrollHeight;
    }
    state.lastMsg[slug] = { n: data.n || 'User', t: data.type === 'gift' ? (data.gift || '🎁') + ' ' + (data.giftName || 'Gift') : (data.t || ''), ts: data.ts || Date.now() };
    if (slug !== state.room) {
      state.unread[slug] = (state.unread[slug] || 0) + 1;
    }
    renderRooms();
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
  function renderGiftBar() {
    var bar = $('rkGiftBar');
    if (!bar) return;
    var me = myName().toLowerCase();
    var users = freshPresence().filter(function (u) { return u.room === state.room && u.n.toLowerCase() !== me; });
    var opts = '<option value="">to the room</option>';
    users.forEach(function (u) { opts += '<option value="' + esc(u.n) + '">to ' + esc(u.n) + '</option>'; });
    var html = '<span class="rk2-giftlabel">🎁 Gifts</span>' +
      '<select id="rkGiftTo" class="rk2-giftsel">' + opts + '</select>';
    GIFTS.forEach(function (g, i) {
      html += '<button type="button" class="rk2-giftbtn" data-rk-gift="' + i + '" title="' + esc(g.name) + '">' + g.e + '</button>';
    });
    bar.innerHTML = html;
    Array.prototype.forEach.call(bar.querySelectorAll('[data-rk-gift]'), function (b) {
      b.onclick = function () { sendGift(GIFTS[+b.getAttribute('data-rk-gift')]); };
    });
  }
  function sendGift(g) {
    var name = myName();
    if (!name || !g) return;
    var sel = $('rkGiftTo');
    var to = sel ? (sel.value || '') : '';
    var payload = {
      type: 'gift', gift: g.e, giftName: g.name, to: to,
      n: name, flag: '🎁', ts: Date.now(),
      id: 'gift_' + name + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      room: state.room
    };
    renderRoomMsg(payload);
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/room/' + state.room, JSON.stringify(payload), { qos: 0, retain: false });
      }
    } catch (e) {}
  }
  function renderEmoPanel() {
    var p = $('rkEmoPanel');
    if (!p) return;
    var html = '';
    EMOTICONS.forEach(function (e) {
      html += '<button type="button" class="rk2-emobtn" data-rk-emo="' + e + '">' + e + '</button>';
    });
    p.innerHTML = html;
    Array.prototype.forEach.call(p.querySelectorAll('[data-rk-emo]'), function (b) {
      b.onclick = function () {
        var inp = $('vnChatInput');
        if (inp) { inp.value = (inp.value || '') + b.getAttribute('data-rk-emo'); inp.focus(); }
      };
    });
  }
  function toggleEmoPanel() {
    var p = $('rkEmoPanel');
    if (p) p.style.display = p.style.display === 'none' ? 'flex' : 'none';
  }

  /* ---------------- chats tab ---------------- */
  function recordPvt(name) {
    if (!name) return;
    state.pvtRecent = state.pvtRecent.filter(function (x) { return x.n.toLowerCase() !== String(name).toLowerCase(); });
    state.pvtRecent.unshift({ n: String(name), ts: Date.now() });
    state.pvtRecent = state.pvtRecent.slice(0, 30);
    lsSet(LS_PVT, state.pvtRecent);
  }
  function renderPvtList() {
    var box = $('rkPvtList');
    if (!box) return;
    if (!state.pvtRecent.length) {
      box.innerHTML = '<div class="rk-users-empty">No private chats yet — open People and tap 💬 on someone.</div>';
      return;
    }
    var html = '';
    state.pvtRecent.forEach(function (x) {
      var p = state.presence[x.n];
      var online = p && (Date.now() - p.ts <= 100000);
      html += '<div class="rk2-pvtrow" data-rk-pvtrow="' + esc(x.n) + '">' +
        avatarHtml(x.n, p ? p.bg : '', 34) +
        '<span class="rk2-pvtmeta"><span class="rk2-pvtname">' + esc(x.n) + '</span>' +
        '<span class="rk2-pvtsub">' + (online ? '🟢 online · ' + esc(roomName(p.room || 'global')) : '⚪ offline') + ' · ' + fmtTime(x.ts) + '</span></span>' +
        '<button type="button" class="rk-mini-btn rk-call-btn" data-rk-call="' + esc(x.n) + '" title="Voice call">📞</button>' +
      '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-pvtrow]'), function (r) {
      r.onclick = function (ev) {
        if (ev && ev.target && ev.target.getAttribute && ev.target.getAttribute('data-rk-call')) return;
        startPvt(r.getAttribute('data-rk-pvtrow'));
      };
    });
    wireUserButtons(box);
  }

  /* ---------------- people tab + profile popup ---------------- */
  function renderPeople() {
    var box = $('rkPeople');
    if (!box) return;
    var me = myName().toLowerCase();
    var list = freshPresence();
    list.sort(function (a, b) { return a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1; });
    if (!list.length) {
      box.innerHTML = '<div class="rk-users-empty">No one online right now.</div>';
      return;
    }
    var html = '';
    list.forEach(function (u) {
      var isMe = u.n.toLowerCase() === me;
      var sc = scoreOf(u.n);
      html += '<div class="rk2-person" data-rk-person="' + esc(u.n) + '">' +
        avatarHtml(u.n, u.bg, 36) +
        '<span class="rk2-pmeta">' +
          '<span class="rk2-pname" style="color:' + nameColor(u.n, u.bg) + '">' + esc(u.n) + (isMe ? ' (you)' : '') + '</span>' +
          '<span class="rk2-psub">🟢 ' + esc(roomName(u.room)) + (sc != null ? ' · ⭐ Lv ' + levelOf(sc) + ' · ' + sc + ' pts' : '') + '</span>' +
        '</span>' +
        (isMe ? '' :
          '<button type="button" class="rk-mini-btn" data-rk-pvt="' + esc(u.n) + '" title="Private chat">💬 PVT</button>' +
          '<button type="button" class="rk-mini-btn rk-call-btn" data-rk-call="' + esc(u.n) + '" title="Voice call">📞 Call</button>') +
      '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-person]'), function (r) {
      r.onclick = function (ev) {
        if (ev && ev.target && ev.target.getAttribute &&
            (ev.target.getAttribute('data-rk-pvt') || ev.target.getAttribute('data-rk-call'))) return;
        openProfile(r.getAttribute('data-rk-person'));
      };
    });
    wireUserButtons(box);
  }
  function openProfile(name) {
    var pop = $('rkPopup');
    if (!pop || !name) return;
    var p = state.presence[name] || {};
    var sc = scoreOf(name);
    var isMe = name.toLowerCase() === myName().toLowerCase();
    pop.innerHTML =
      '<div class="rk2-popcard">' +
        '<button type="button" class="rk2-popclose" id="rkPopClose">✖</button>' +
        avatarHtml(name, p.bg, 64) +
        '<div class="rk2-popname" style="color:' + nameColor(name, p.bg) + '">' + esc(name) + '</div>' +
        '<div class="rk2-popsub">🟢 In ' + esc(roomName(p.room || 'global')) + ' room</div>' +
        (sc != null ? '<div class="rk2-popsub">⭐ Level ' + levelOf(sc) + ' · ' + sc + ' pts</div>' : '') +
        (isMe ? '<div class="rk2-popsub">This is you 😊</div>' :
          '<div class="rk2-popbtns">' +
            '<button type="button" class="rk2-bigbtn" id="rkPopPvt">💬 PVT</button>' +
            '<button type="button" class="rk2-bigbtn rk2-callbig" id="rkPopCall">📞 Call</button>' +
          '</div>') +
      '</div>';
    pop.style.display = 'flex';
    var close = $('rkPopClose');
    if (close) close.onclick = function () { pop.style.display = 'none'; };
    pop.onclick = function (ev) { if (ev.target === pop) pop.style.display = 'none'; };
    var pv = $('rkPopPvt');
    if (pv) pv.onclick = function () { pop.style.display = 'none'; startPvt(name); };
    var ca = $('rkPopCall');
    if (ca) ca.onclick = function () {
      // Existing calling entry point only — calling system itself untouched.
      try { if (window.fcCallUser) window.fcCallUser(name); } catch (e) {}
    };
  }

  /* ---------------- games + profile tabs ---------------- */
  function renderGames() {
    var chip = $('rkScoreChip');
    if (!chip) return;
    var me = myName();
    var sc = scoreOf(me);
    chip.innerHTML = me
      ? '🪪 <b>' + esc(me) + '</b>' + (sc != null ? ' · ⭐ Level ' + levelOf(sc) + ' · <b>' + sc + ' pts</b>' : ' · play .quiz to earn points!')
      : 'Join the club to play 🎮';
  }
  function renderProfile() {
    var box = $('rkProfile');
    if (!box) return;
    var me = myName();
    var sc = scoreOf(me);
    box.innerHTML =
      '<div class="rk2-idcard">' +
        avatarHtml(me || '?', '', 72) +
        '<div class="rk2-idname">' + esc(me || 'Guest') + '</div>' +
        '<div class="rk2-idsub">VDJneshan Fun Clubs Global · ID</div>' +
        (sc != null ? '<div class="rk2-idsub">⭐ Level ' + levelOf(sc) + ' · ' + sc + ' pts</div>' : '<div class="rk2-idsub">⭐ Play .quiz to earn points</div>') +
        '<div class="rk2-idsub">🏠 Current room: ' + esc(roomName(state.room)) + '</div>' +
        '<div class="rk2-idsub">🕐 In club since ' + fmtTime(state.joinedAt) + '</div>' +
        '<div class="rk2-popbtns">' +
          '<button type="button" class="rk2-bigbtn" id="rkProfChats">💬 My chats</button>' +
          '<button type="button" class="rk2-bigbtn" id="rkProfGames">🎮 Games</button>' +
        '</div>' +
      '</div>';
    var c1 = $('rkProfChats');
    if (c1) c1.onclick = function () { switchTab('chats'); };
    var c2 = $('rkProfGames');
    if (c2) c2.onclick = function () { switchTab('games'); };
  }

  /* ---------------- posts (miniblog-lite) ---------------- */
  function loadPosts() {
    var saved = lsGet(LS_POSTS, []);
    if (Array.isArray(saved)) state.posts = saved.slice(0, 50);
  }
  function savePosts() { lsSet(LS_POSTS, state.posts.slice(0, 50)); }
  function renderPosts() {
    var box = $('rkPosts');
    if (!box) return;
    var me = myName();
    if (!state.posts.length) {
      box.innerHTML = '<div class="rk-users-empty">No posts yet — write the first one! 📝</div>';
      return;
    }
    var html = '';
    state.posts.forEach(function (p) {
      var likes = (p.likes || []).length;
      var liked = me && (p.likes || []).indexOf(me) >= 0;
      html += '<div class="rk2-post" data-rk-post="' + esc(p.id) + '">' +
        '<div class="rk2-posthead">' + avatarHtml(p.n, p.bg, 28) +
          '<span class="rk2-postname" style="color:' + nameColor(p.n, p.bg) + '">' + esc(p.n) + '</span>' +
          '<span class="rk2-posttime">' + fmtTime(p.ts) + '</span></div>' +
        '<div class="rk2-posttext">' + esc(p.t) + '</div>' +
        '<button type="button" class="rk2-likebtn' + (liked ? ' liked' : '') + '" data-rk-like="' + esc(p.id) + '">❤️ ' + likes + '</button>' +
      '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-like]'), function (b) {
      b.onclick = function () { likePost(b.getAttribute('data-rk-like')); };
    });
  }
  function addPost(data) {
    if (!data || !data.id || !data.n) return;
    for (var i = 0; i < state.posts.length; i++) if (state.posts[i].id === data.id) return;
    state.posts.unshift({ id: data.id, n: String(data.n), t: String(data.t || '').slice(0, 280), ts: data.ts || Date.now(), bg: data.bg || '', likes: [] });
    state.posts = state.posts.slice(0, 50);
    savePosts();
    renderPosts();
  }
  function onLike(data) {
    if (!data || !data.postId || !data.n) return;
    for (var i = 0; i < state.posts.length; i++) {
      if (state.posts[i].id === data.postId) {
        var likes = state.posts[i].likes || (state.posts[i].likes = []);
        if (likes.indexOf(data.n) < 0) likes.push(data.n);
        savePosts();
        renderPosts();
        return;
      }
    }
  }
  function publishPostFromInput() {
    var inp = $('rkPostInput');
    var name = myName();
    if (!inp || !name) return;
    var v = (inp.value || '').trim();
    if (!v) return;
    try {
      if (window.vdjModerateSend && window.vdjModerateSend(v)) { inp.value = ''; return; }
    } catch (e) {}
    var payload = {
      type: 'post', n: name, t: v.slice(0, 280), bg: '#00d4ff', ts: Date.now(),
      id: 'post_' + name + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
    };
    addPost(payload);
    inp.value = '';
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/posts', JSON.stringify(payload), { qos: 0, retain: false });
      }
    } catch (e) {}
  }
  function likePost(id) {
    var name = myName();
    if (!name || !id) return;
    onLike({ postId: id, n: name });
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/posts', JSON.stringify({
          type: 'like', postId: id, n: name, ts: Date.now()
        }), { qos: 0, retain: false });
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
    var me = myName().toLowerCase();
    var isMe = String(data.n).toLowerCase() === me;
    var prev = state.presence[data.n];
    var prevRoom = prev ? (prev.room || 'global') : null;
    if (data.online === 0) {
      delete state.presence[data.n];
      if (!isMe && prevRoom === state.room && state.started) {
        sysLine(state.room, '⬅️ ' + data.n + ' left the room');
      }
    } else {
      var newRoom = data.room || 'global';
      state.presence[data.n] = {
        room: newRoom, ts: Date.now(),
        flag: data.flag || '💬', bg: data.bg || ''
      };
      if (!isMe && state.started) {
        if (newRoom === state.room && prevRoom !== state.room) {
          sysLine(state.room, '➡️ ' + data.n + ' joined the room');
        } else if (prevRoom === state.room && newRoom !== state.room) {
          sysLine(state.room, '⬅️ ' + data.n + ' left the room');
        }
      }
    }
    renderRooms();
    renderUsers();
    renderPeople();
    renderGiftBar();
    renderHeader();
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
          client.subscribe('neshanrai/funclub/rooms', { qos: 0 });
          client.subscribe('neshanrai/funclub/posts', { qos: 0 });
        } catch (e) {}
        publishPresence();
      });
      client.on('message', function (topic, payload) {
        try {
          var data = JSON.parse(payload.toString());
          if (!data) return;
          if (topic === 'neshanrai/funclub/presence' && data.type === 'presence') {
            onPresence(data);
          } else if (topic === 'neshanrai/funclub/rooms') {
            onRoomsAnnounce(data);
          } else if (topic === 'neshanrai/funclub/posts') {
            if (data.type === 'post') addPost(data);
            else if (data.type === 'like') onLike(data);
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

  /* Track Global-room last message for the room card preview (read-only
     observer on legacy rendering; never modifies legacy nodes). */
  function watchGlobalPreview() {
    try {
      var box = $('vnChatMsgs');
      if (!box || typeof MutationObserver === 'undefined') return;
      var mo = new MutationObserver(function () {
        try {
          var kids = box.querySelectorAll('.vn-msg:not([data-rkroom])');
          if (!kids.length) return;
          var last = kids[kids.length - 1];
          var txt = (last.textContent || '').replace(/\s+/g, ' ').trim();
          if (!txt) return;
          var prev = state.lastMsg.global;
          if (prev && prev.t === txt.slice(0, 60)) return;
          state.lastMsg.global = { n: '', t: txt.slice(0, 60), ts: Date.now() };
          if (state.tab === 'rooms' && state.view === 'list') renderRooms();
        } catch (e) {}
      });
      mo.observe(box, { childList: true });
    } catch (e) {}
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
  /* v2.1: remove the duplicate "Fun Chat is closed" reopen bar (#vx5ChatOpen)
     and the chat ✕ close buttons — ONE Fun Clubs Global system only.
     The vx5 close only hid the panel (calls kept going); hiding its bar and
     buttons does not touch calling. */
  function killDupBar() {
    try {
      var fc = $('vnFunClub');
      if (fc && fc.classList.contains('vx5-closed')) fc.classList.remove('vx5-closed');
      var bar = $('vx5ChatOpen');
      if (bar) bar.style.display = 'none';
      var xs = document.querySelectorAll('.vx5-x[data-vx5-close="chat"]');
      for (var i = 0; i < xs.length; i++) xs[i].style.display = 'none';
    } catch (e) {}
  }
  function ready() {
    return !!($('vnChatRoom') && $('vnChatMsgs') && $('vnChatSend') && $('vnChatInput') && window.vx8Chat);
  }
  function init() {
    try {
      loadCustomRooms();
      loadPosts();
      state.pvtRecent = lsGet(LS_PVT, []) || [];
      if (!buildLayout()) return;
      killDupBar();
      setInterval(killDupBar, 3000);
      renderRooms();
      renderPosts();
      renderUsers();
      renderPeople();
      renderPvtList();
      renderGames();
      renderProfile();
      renderHeader();
      wrapSend();
      connectMqtt();
      watchGlobalPreview();
      setInterval(function () {
        try {
          publishPresence();
          renderRooms();
          renderUsers();
          renderPeople();
          renderHeader();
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
    switchTab: switchTab,
    renderRoomMsg: renderRoomMsg,
    onPresence: onPresence,
    roomSend: roomSend,
    sendGift: sendGift,
    createRoomFromInput: createRoomFromInput,
    onRoomsAnnounce: onRoomsAnnounce,
    addPost: addPost,
    onLike: onLike,
    publishPostFromInput: publishPostFromInput,
    likePost: likePost,
    openProfile: openProfile,
    startPvt: startPvt,
    scoreOf: scoreOf,
    inject: function (topic, obj) {
      if (topic === 'neshanrai/funclub/presence') onPresence(obj);
      else if (topic === 'neshanrai/funclub/rooms') onRoomsAnnounce(obj);
      else if (topic === 'neshanrai/funclub/posts') {
        if (obj && obj.type === 'like') onLike(obj); else addPost(obj);
      } else renderRoomMsg(obj);
    }
  };
})();
