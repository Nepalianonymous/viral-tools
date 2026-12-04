/* =====================================================================
   VDJneshan Fun Clubs Global — FULL RKADO-app-style system (v3)
   ---------------------------------------------------------------------
   External layer, loaded AFTER the theme scripts. Additive only:
   - Builds a full app shell inside #vnChatRoom: header, tabs
     (Rooms | Chats | People | Games | Profile), RKADO-style room
     cards, create-your-own rooms, room chat with gifts + emoticons,
     PVT chats list, people + profile popups, games (quiz +
     leaderboard), own profile, and a posts (miniblog-lite) feed.
   - v3 adds: roles (CEO > MD > Admin > Mod > VIP > User) synced on
     MQTT, role badges + colored names, VIP/MD/CEO entry banners,
     a Mod/Admin panel (kick/mute/ban/delete/topic/promote) with
     cooperative client-side enforcement, room topics, message
     replies, level badges, Daily Spin + Missions (local fun only),
     and CEO admin settings.
   - Moves existing live DOM nodes (messages/input/users/quiz/
     leaderboard) into the shell. All legacy renderers look nodes up
     by id, so quiz / leaderboard / staff / PVT keep working.
   - CALLING IS NEVER TOUCHED: no call DOM is moved or hidden, no call
     function is wrapped. Call buttons call the existing
     window.fcCallUser(name) entry point only.
   - Global room text = legacy flow byte-for-byte (public MQTT topic).
     Extra rooms + gifts + posts + roles + mod actions ride a
     dedicated MQTT connection (window.mqtt lib, same public
     brokers), because the legacy fcPublishMqttOnly() serializes a
     fixed field whitelist.
   - Scores are READ (never written) from the legacy quiz score
     localStorage keys for display only. Spin points are a separate
     local-only fun counter — no balances are invented.
   - Enforcement is cooperative/client-side (public MQTT, no server):
     honest clients apply kick/mute/ban/delete; a modified client can
     ignore them. Documented in V3-NOTES.md.
   - If anything expected is missing, this script no-ops silently.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__rkApp) return;
  window.__rkApp = 3;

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

  /* ---------------- v3: roles / mod / extras ---------------- */
  /* CEO names — EDITABLE. These names are ALWAYS CEO, whatever the
     synced role map says. More CEO/MD names can be added at runtime
     from Profile → Admin settings (stored in localStorage rkOwners3). */
  var OWNER_CEO = ['djneshan', 'vdjneshan', 'neo'];
  /* Legacy theme staff roster (script 78 FC_STAFF_ROSTER) — lowest
     priority fallback so legacy staff names badge correctly. */
  var LEGACY_STAFF = {
    'vdjneshan': 'ceo', 'neo': 'md', 'kriti': 'admin', 'zuzusmoke': 'admin',
    'mod_us': 'mod', 'mod_in': 'mod', 'mod_uk': 'mod',
    'mod_br': 'mod', 'mod_jp': 'mod', 'mod_ng': 'mod'
  };
  var ROLES = {
    ceo:   { rank: 5, icon: '👑', label: 'CEO',   color: '#ffd700' },
    md:    { rank: 4, icon: '💎', label: 'MD',    color: '#00d4ff' },
    admin: { rank: 3, icon: '🛡️', label: 'Admin', color: '#ff9ff3' },
    mod:   { rank: 2, icon: '🔨', label: 'Mod',   color: '#f9a826' },
    vip:   { rank: 1, icon: '⭐', label: 'VIP',   color: '#ffe66d' },
    user:  { rank: 0, icon: '',   label: 'User',  color: '' }
  };
  var LS_ROLES = 'rkRoles3', LS_BAN = 'rkBan3', LS_MODLOG = 'rkModLog3',
      LS_SPIN = 'rkSpin3', LS_MISSIONS = 'rkMissions3', LS_TOPICS = 'rkTopics3',
      LS_OWNERS = 'rkOwners3';
  var MUTE_MS = 5 * 60 * 1000;
  var SPIN_PRIZES = [10, 20, 30, 50, 75, 100, 150, 200];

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
    joinedAt: Date.now(),
    /* v3 */
    roles: {},           // nameLower -> {role, ts, by}
    owners: { ceo: [], md: [] }, // extra CEO/MD names from rkOwners3
    muted: {},           // nameLower -> until (ms epoch)
    banned: {},          // nameLower -> {by, ts}
    topics: {},          // slug -> topic string
    modLog: [],          // [{action,target,by,room,ts,...}] last 50
    entryQueue: [],      // [{n, role}] pending entry banners
    entryBusy: false,
    reply: null,         // {id, name, text} pending reply (my layer)
    spin: { date: '', total: 0, last: 0 },
    missions: { rooms: [], msgs: 0, gift: 0, post: 0, done: {} }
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

  /* ---------------- v3: role resolution ---------------- */
  function lowerName(n) { return String(n || '').toLowerCase(); }
  function validRole(r) { return ROLES.hasOwnProperty(r) ? r : 'user'; }
  function isOwnerCeo(name) {
    var ln = lowerName(name);
    if (OWNER_CEO.indexOf(ln) >= 0) return true;
    return (state.owners.ceo || []).indexOf(ln) >= 0;
  }
  function isOwnerMd(name) {
    return (state.owners.md || []).indexOf(lowerName(name)) >= 0;
  }
  /* Effective role of a user: OWNER CEO list always wins, then OWNER MD
     list, then the synced rkRoles3 map, then the legacy staff roster. */
  function roleOf(name) {
    if (!name) return 'user';
    if (isOwnerCeo(name)) return 'ceo';
    if (isOwnerMd(name)) return 'md';
    var e = state.roles[lowerName(name)];
    if (e && e.role) return validRole(e.role);
    var lg = LEGACY_STAFF[lowerName(name)];
    if (lg) return lg;
    return 'user';
  }
  /* Map a legacy message `role` field to a v3 role. */
  function mapLegacyRole(r) {
    var s = String(r || '').toLowerCase();
    if (!s) return null;
    if (s === 'gadmin') return 'md';       // legacy boss staff
    if (s === 'admin' || s === 'global admin') return 'admin';
    if (s === 'mod') return 'mod';
    if (s === 'ceo') return 'ceo';
    if (s === 'md' || s.indexOf('owner') >= 0) return 'md';
    if (s === 'vip') return 'vip';
    return null;
  }
  /* Role to display for a message: legacy msg role field wins (OWNER
     CEO list still overrides), else the synced role map. */
  function msgRoleOf(data) {
    if (!data) return 'user';
    if (isOwnerCeo(data.n)) return 'ceo';
    var mr = mapLegacyRole(data.role);
    if (mr) return mr;
    return roleOf(data.n);
  }
  function myRole() { return roleOf(myName()); }
  function rankOf(role) { return (ROLES[role] || ROLES.user).rank; }
  function canMod() { return rankOf(myRole()) >= 2; }
  /* Highest role rank I may assign: CEO any, MD up to Admin,
     Admin up to Mod, Mod/User none. */
  function maxPromoteRank() {
    var r = rankOf(myRole());
    if (r >= 5) return 5;
    if (r === 4) return 3;
    if (r === 3) return 2;
    return -1;
  }
  function canActOn(targetName) {
    if (!targetName || lowerName(targetName) === lowerName(myName())) return false;
    if (!canMod()) return false;
    var tr = rankOf(roleOf(targetName)), mr = rankOf(myRole());
    if (mr >= 5) return tr < 5;      // CEO can act on anyone except a CEO
    return tr < mr;
  }
  function roleBadgeHtml(role) {
    var R = ROLES[role] || ROLES.user;
    if (!R.icon) return '';
    return '<span class="rk3-badge rk3-role-' + role + '" title="' + R.label + '">' + R.icon + ' ' + R.label + '</span>';
  }
  function roleColor(role, fallbackName, bg) {
    var R = ROLES[role] || ROLES.user;
    return R.color || nameColor(fallbackName, bg);
  }
  function levelBadgeHtml(name) {
    var sc = scoreOf(name);
    if (sc == null) return '';
    return '<span class="rk3-lvbadge" title="' + sc + ' pts">Lv ' + levelOf(sc) + '</span>';
  }
  function safeMid(id) { return String(id == null ? '' : id).replace(/[^a-zA-Z0-9_]/g, '_'); }
  function isMuted(name) {
    var u = state.muted[lowerName(name)];
    return !!(u && u > Date.now());
  }
  function isBanned(name) { return !!state.banned[lowerName(name)]; }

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
          '<div class="rk3-roomtopic" id="rkRoomTopic" style="display:none"></div>' +
          '<div class="rk3-entrywrap" id="rkEntryWrap"></div>' +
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
          '<div id="rkModPanel"></div>' +
          '<div class="rk2-sec-head">📋 Roster</div>' +
          '<div class="rk2-slot" id="rkRosterSlot"></div>' +
        '</div>' +
        /* GAMES */
        '<div class="rk2-pane" id="rkPaneGames">' +
          '<div class="rk2-sec-head">🎮 Games</div>' +
          '<div class="rk2-scorechip" id="rkScoreChip"></div>' +
          '<div class="rk2-hint">Type <b>.quiz</b> in any room to play the quiz · <b>.top</b> for leaderboard · <b>.score</b> for your score.</div>' +
          '<div id="rkSpinBox"></div>' +
          '<div id="rkMissionsBox"></div>' +
          '<div class="rk2-slot" id="rkQuizSlot"></div>' +
          '<div class="rk2-slot" id="rkLbSlot"></div>' +
        '</div>' +
        /* PROFILE */
        '<div class="rk2-pane" id="rkPaneProfile">' +
          '<div class="rk2-sec-head">🪪 My profile</div>' +
          '<div class="rk2-profile" id="rkProfile"></div>' +
          '<div id="rkCeoSettings"></div>' +
        '</div>' +
      '</div>' +
      '<div class="rk2-popup" id="rkPopup" style="display:none"></div>' +
      '<div class="rk2-popup" id="rkSheet" style="display:none"></div>' +
      '<div class="rk3-blocked" id="rkBlocked" style="display:none"></div>';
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
    if (tab === 'people') { renderPeople(); renderModPanel(); }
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
      chip.innerHTML = me ? avatarHtml(me, '', 24) + '<span class="rk2-mename" style="color:' + roleColor(myRole(), me, '') + '">' + esc(me) + '</span>' + roleBadgeHtml(myRole()) : '';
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
    if (isBanned(myName())) { rkToast('🚫 You are banned from the club'); return; }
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
    renderRoomTopic();
    if (changed) {
      sysLine(slug, '➡️ You joined the ' + roomName(slug) + ' room');
      missionJoinRoom(slug);
    }
    publishPresence();
    showPanes();
    renderRooms();
    renderUsers();
    renderGiftBar();
    if (box) box.scrollTop = box.scrollHeight;
  }
  function renderRoomTopic() {
    var el = $('rkRoomTopic');
    if (!el) return;
    var t = state.topics[state.room] || '';
    el.textContent = t ? '📌 ' + t : '';
    el.style.display = t ? 'block' : 'none';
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
      var role = roleOf(u.n);
      html += '<span class="rk2-chip" data-rk-user="' + esc(u.n) + '">' +
        avatarHtml(u.n, u.bg, 20) +
        '<span class="rk-user-name" style="color:' + roleColor(role, u.n, u.bg) + '">' + esc(u.n) + (isMe ? ' (you)' : '') + '</span>' +
        roleBadgeHtml(role) + levelBadgeHtml(u.n) +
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
    if (data.id) d.setAttribute('data-mid', safeMid(data.id));
    if (data.n) d.setAttribute('data-rkname', data.n);
    var toTxt = data.to ? ' to <b>' + esc(data.to) + '</b>' : ' to the room';
    d.innerHTML = '<span class="rk-gift-ico">' + esc(data.gift || '🎁') + '</span> <b>' +
      esc(data.n || 'Someone') + '</b>' + roleBadgeHtml(msgRoleOf(data)) + ' sent ' + esc(data.gift || '🎁') + ' ' +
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
    /* v3 cooperative enforcement: drop messages from muted/banned users */
    var authorLc = lowerName(data.n || '');
    var isMine = authorLc && authorLc === lowerName(myName());
    if (!isMine && (isBanned(data.n) || isMuted(data.n))) return;
    if (data.type === 'gift') {
      renderGiftBanner(data, slug);
    } else {
      var me = myName();
      var isMe = me && String(data.n || '').toLowerCase() === me.toLowerCase();
      var role = msgRoleOf(data);
      var d = document.createElement('div');
      d.className = 'vn-msg rk-msg' + (isMe ? ' me' : '');
      d.setAttribute('data-rkroom', slug);
      if (data.id) d.setAttribute('data-mid', safeMid(data.id));
      if (data.n) d.setAttribute('data-rkname', data.n);
      var quote = data.replyTo
        ? '<div class="rk3-quote">↩️ ' + esc(String(data.replyTo).substring(0, 80)) + '</div>' : '';
      var acts = '<span class="rk3-msgacts">' +
        '<button type="button" class="rk3-actbtn" data-rkreply="' + esc(data.id || '') + '" data-rkreplyname="' + esc(data.n || '') + '" data-rkreplytext="' + esc(String(data.t || '').substring(0, 60)) + '" title="Reply">↩</button>' +
        (canMod() && !isMe ? '<button type="button" class="rk3-actbtn" data-rkmod="' + esc(data.n || '') + '" data-rkmodmid="' + esc(data.id || '') + '" title="Mod actions">🛡️</button>' : '') +
        '</span>';
      d.innerHTML =
        '<span class="rk-time">' + fmtTime(data.ts) + '</span> ' +
        '<span class="rk-name" style="color:' + roleColor(role, data.n, data.bg) + '">' + esc(data.n || 'User') + '</span>' +
        roleBadgeHtml(role) +
        (data.flag ? ' <span class="rk-flag">' + esc(data.flag) + '</span>' : '') +
        '<span class="rk-colon">:</span> ' + quote +
        '<span class="rk-text">' + esc(data.t || '') + '</span>' + acts;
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
      room: state.room, type: 'chat', role: myRole()
    };
    var rp = currentReply();
    if (rp) {
      payload.replyTo = rp.name + ': ' + rp.text;
      payload.replyId = rp.id || '';
      clearReply();
    }
    renderRoomMsg(payload);
    missionMsg();
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/room/' + state.room, JSON.stringify(payload), { qos: 0, retain: false });
      }
    } catch (e) {}
  }
  /* Pending reply: my layer's copy first, else parse the legacy reply
     bar (legacy Reply buttons call window.fcSetReply which shows it). */
  function currentReply() {
    var bar = $('vnReplyBar');
    var barOn = bar && bar.style.display !== 'none' && (bar.textContent || '').trim();
    if (state.reply && barOn) return state.reply;
    if (barOn) {
      try {
        var strong = bar.querySelector('strong');
        var nm = strong ? (strong.textContent || '').trim() : '';
        var txt = (bar.textContent || '').replace(/\s+/g, ' ').trim();
        var m = txt.match(/Reply to .+?: (.+)$/);
        var tx = m ? m[1].replace(/\s*✕\s*$/, '') : '';
        if (nm && tx) return { id: '', name: nm, text: tx };
      } catch (e) {}
    }
    return null;
  }
  function clearReply() {
    state.reply = null;
    try { if (window.fcClearReply) window.fcClearReply(); } catch (e) {}
  }
  function startReply(id, name, text) {
    state.reply = { id: id || '', name: String(name || ''), text: String(text || '').substring(0, 60) };
    try { if (window.fcSetReply) window.fcSetReply(id || '', state.reply.name, state.reply.text); } catch (e) {}
    try { var i = $('vnChatInput'); if (i) i.focus(); } catch (e2) {}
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
    if (isBanned(name)) { rkToast('🚫 You are banned from the club'); return; }
    var sel = $('rkGiftTo');
    var to = sel ? (sel.value || '') : '';
    var payload = {
      type: 'gift', gift: g.e, giftName: g.name, to: to,
      n: name, flag: '🎁', ts: Date.now(), role: myRole(),
      id: 'gift_' + name + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      room: state.room
    };
    renderRoomMsg(payload);
    missionGift();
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
      var role = roleOf(u.n);
      html += '<div class="rk2-person" data-rk-person="' + esc(u.n) + '">' +
        avatarHtml(u.n, u.bg, 36) +
        '<span class="rk2-pmeta">' +
          '<span class="rk2-pname" style="color:' + roleColor(role, u.n, u.bg) + '">' + esc(u.n) + (isMe ? ' (you)' : '') + '</span>' + roleBadgeHtml(role) + levelBadgeHtml(u.n) +
          '<span class="rk2-psub">🟢 ' + esc(roomName(u.room)) + (sc != null ? ' · ' + sc + ' pts' : '') + '</span>' +
        '</span>' +
        (isMe ? '' :
          '<button type="button" class="rk-mini-btn" data-rk-pvt="' + esc(u.n) + '" title="Private chat">💬 PVT</button>' +
          '<button type="button" class="rk-mini-btn rk-call-btn" data-rk-call="' + esc(u.n) + '" title="Voice call">📞 Call</button>' +
          (canMod() ? '<button type="button" class="rk-mini-btn rk3-modbtn" data-rk-moduser="' + esc(u.n) + '" title="Mod actions">🛡️</button>' : '')) +
      '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-person]'), function (r) {
      r.onclick = function (ev) {
        if (ev && ev.target && ev.target.getAttribute &&
            (ev.target.getAttribute('data-rk-pvt') || ev.target.getAttribute('data-rk-call') || ev.target.getAttribute('data-rk-moduser'))) return;
        openProfile(r.getAttribute('data-rk-person'));
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-rk-moduser]'), function (b) {
      b.onclick = function (ev) {
        if (ev) ev.stopPropagation();
        openModSheet(b.getAttribute('data-rk-moduser'), '');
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
    var role = roleOf(name);
    var showMod = !isMe && canMod();
    pop.innerHTML =
      '<div class="rk2-popcard">' +
        '<button type="button" class="rk2-popclose" id="rkPopClose">✖</button>' +
        avatarHtml(name, p.bg, 64) +
        '<div class="rk2-popname" style="color:' + roleColor(role, name, p.bg) + '">' + esc(name) + '</div>' +
        '<div>' + roleBadgeHtml(role) + levelBadgeHtml(name) + '</div>' +
        '<div class="rk2-popsub">🟢 In ' + esc(roomName(p.room || 'global')) + ' room</div>' +
        (sc != null ? '<div class="rk2-popsub">⭐ Level ' + levelOf(sc) + ' · ' + sc + ' pts</div>' : '') +
        (isBanned(name) ? '<div class="rk2-popsub">🚫 Banned</div>' : '') +
        (isMuted(name) ? '<div class="rk2-popsub">🔇 Muted</div>' : '') +
        (isMe ? '<div class="rk2-popsub">This is you 😊</div>' :
          '<div class="rk2-popbtns">' +
            '<button type="button" class="rk2-bigbtn" id="rkPopPvt">💬 PVT</button>' +
            '<button type="button" class="rk2-bigbtn rk2-callbig" id="rkPopCall">📞 Call</button>' +
          '</div>') +
        (showMod ? '<div class="rk3-popmod" id="rkPopMod"></div>' : '') +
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
    if (showMod) renderModActions($('rkPopMod'), name, '');
  }

  /* ---------------- games + profile tabs ---------------- */
  function renderGames() {
    var chip = $('rkScoreChip');
    if (chip) {
      var me = myName();
      var sc = scoreOf(me);
      chip.innerHTML = me
        ? '🪪 <b>' + esc(me) + '</b>' + roleBadgeHtml(myRole()) + (sc != null ? ' · ⭐ Level ' + levelOf(sc) + ' · <b>' + sc + ' pts</b>' : ' · play .quiz to earn points!')
        : 'Join the club to play 🎮';
    }
    renderSpin();
    renderMissions();
  }
  function renderProfile() {
    var box = $('rkProfile');
    if (!box) return;
    var me = myName();
    var sc = scoreOf(me);
    box.innerHTML =
      '<div class="rk2-idcard">' +
        avatarHtml(me || '?', '', 72) +
        '<div class="rk2-idname" style="color:' + roleColor(myRole(), me, '') + '">' + esc(me || 'Guest') + '</div>' +
        '<div>' + roleBadgeHtml(myRole()) + levelBadgeHtml(me) + '</div>' +
        '<div class="rk2-idsub">VDJneshan Fun Clubs Global · ID</div>' +
        (sc != null ? '<div class="rk2-idsub">⭐ Level ' + levelOf(sc) + ' · ' + sc + ' pts</div>' : '<div class="rk2-idsub">⭐ Play .quiz to earn points</div>') +
        '<div class="rk2-idsub">🎡 Spin points (local fun): ' + (state.spin.total || 0) + '</div>' +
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
    renderCeoSettings();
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
    if (isBanned(name)) { rkToast('🚫 You are banned from the club'); return; }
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
    missionPost();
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
          var jr = roleOf(data.n);
          if (rankOf(jr) >= 1) queueEntry(data.n, jr);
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
          client.subscribe('neshanrai/funclub/roles', { qos: 0 });
          client.subscribe('neshanrai/funclub/mod', { qos: 0 });
        } catch (e) {}
        publishPresence();
        /* Re-broadcast known role entries so fresh visitors learn them
           (merge is idempotent — newer ts wins). */
        try {
          var names = Object.keys(state.roles).slice(0, 100);
          names.forEach(function (ln) {
            var e = state.roles[ln];
            if (e && e.role) {
              client.publish('neshanrai/funclub/roles', JSON.stringify({
                type: 'role', name: ln, role: e.role, by: e.by || '', ts: e.ts || Date.now()
              }), { qos: 0, retain: false });
            }
          });
        } catch (e2) {}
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
          } else if (topic === 'neshanrai/funclub/roles') {
            onRoleSync(data);
          } else if (topic === 'neshanrai/funclub/mod') {
            onMod(data);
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

  /* Track Global-room last message for the room card preview, and
     decorate legacy-rendered messages (v3): role badges + colored
     names, hide muted/banned authors, add a mod button for mods.
     Decoration is additive and idempotent (data-rkbadge marker);
     legacy code itself is never modified. */
  function legacyAuthorOf(el) {
    try {
      var nm = el.querySelector('.vn-msg-name');
      if (!nm) return '';
      var t = '';
      for (var i = 0; i < nm.childNodes.length; i++) {
        if (nm.childNodes[i].nodeType === 3) { t = nm.childNodes[i].textContent; break; }
      }
      return (t || '').trim();
    } catch (e) { return ''; }
  }
  function decorateLegacy() {
    try {
      var box = $('vnChatMsgs');
      if (!box) return;
      var kids = box.querySelectorAll('.vn-msg:not([data-rkroom])');
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el.classList.contains('system')) continue;
        var author = legacyAuthorOf(el);
        if (!author) continue;
        /* hide muted/banned authors (never hide QuizBot or myself);
           un-hide when the mute expires / ban is lifted */
        var hideIt = lowerName(author) !== lowerName(myName()) && lowerName(author) !== 'quizbot' &&
            (isMuted(author) || isBanned(author));
        if (hideIt) {
          el.style.display = 'none';
          el.setAttribute('data-rkhidden', '1');
          continue;
        }
        if (el.getAttribute('data-rkhidden')) {
          el.style.display = '';
          el.removeAttribute('data-rkhidden');
        }
        if (el.getAttribute('data-rkbadge')) continue;
        el.setAttribute('data-rkbadge', '1');
        var role = isOwnerCeo(author) ? 'ceo'
          : el.classList.contains('gadmin') ? 'md'
          : el.classList.contains('admin') ? 'admin'
          : roleOf(author);
        var nmEl = el.querySelector('.vn-msg-name');
        if (nmEl && rankOf(role) > 0) {
          nmEl.style.color = roleColor(role, author, '');
          var b = document.createElement('span');
          b.innerHTML = roleBadgeHtml(role);
          nmEl.appendChild(b);
        }
        if (canMod() && lowerName(author) !== lowerName(myName())) {
          var acts = el.querySelector('.vn-msg-actions');
          if (acts && !acts.querySelector('[data-rkmod]')) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = '🛡️';
            btn.title = 'Mod actions';
            btn.setAttribute('data-rkmod', author);
            btn.setAttribute('data-rkmodmid', el.getAttribute('data-mid') || '');
            acts.appendChild(btn);
          }
        }
      }
    } catch (e) {}
  }
  function watchGlobalPreview() {
    try {
      var box = $('vnChatMsgs');
      if (!box || typeof MutationObserver === 'undefined') return;
      var mo = new MutationObserver(function () {
        try {
          decorateLegacy();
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
  /* v3 self-enforcement: banned = no sends at all; muted = no public
     sends (PVT still allowed). Returns true when the send is blocked. */
  function selfBlocked() {
    var me = myName();
    if (!me) return false;
    if (isBanned(me)) { rkToast('🚫 You are banned from the club'); return true; }
    if (isMuted(me) && !isPvtMode()) {
      var left = Math.ceil((state.muted[lowerName(me)] - Date.now()) / 1000);
      rkToast('🔇 You are muted (' + left + 's left)');
      return true;
    }
    return false;
  }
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
    function legacySend(ctx, ev) {
      var had = (input.value || '').trim();
      var r = origClick ? origClick.call(ctx, ev) : undefined;
      state.reply = null; // legacy consumed its own reply state
      if (had && !(input.value || '').trim()) missionMsg();
      return r;
    }
    sendBtn.onclick = function (ev) {
      if (selfBlocked()) return;
      if (tryRoomSend()) return;
      return legacySend(this, ev);
    };
    input.onkeydown = function (ev) {
      if (ev && ev.key === 'Enter') {
        if (selfBlocked()) { ev.preventDefault(); return; }
        if (tryRoomSend()) { ev.preventDefault(); return; }
      }
      if (origKey) return origKey.call(this, ev);
    };
  }

  /* =====================================================================
     v3 — roles sync, entry effects, mod/admin, spin, missions, settings
     ===================================================================== */

  /* ---- toast (reuse legacy #vnMsgToast when present) ---- */
  function rkToast(msg) {
    try {
      var t = $('vnMsgToast');
      if (t) {
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(window._rkToastT);
        window._rkToastT = setTimeout(function () { t.classList.remove('show'); }, 2600);
        return;
      }
    } catch (e) {}
    try { console.log('[rk]', msg); } catch (e2) {}
  }

  /* ---- role store + sync ---- */
  function loadV3() {
    var roles = lsGet(LS_ROLES, {});
    if (roles && typeof roles === 'object') state.roles = roles;
    var owners = lsGet(LS_OWNERS, {});
    if (owners && typeof owners === 'object') {
      state.owners = {
        ceo: Array.isArray(owners.ceo) ? owners.ceo.map(lowerName) : [],
        md: Array.isArray(owners.md) ? owners.md.map(lowerName) : []
      };
    }
    var banned = lsGet(LS_BAN, {});
    if (banned && typeof banned === 'object') state.banned = banned;
    var topics = lsGet(LS_TOPICS, {});
    if (topics && typeof topics === 'object') state.topics = topics;
    var log = lsGet(LS_MODLOG, []);
    if (Array.isArray(log)) state.modLog = log.slice(0, 50);
    var spin = lsGet(LS_SPIN, {});
    if (spin && typeof spin === 'object') {
      state.spin = { date: spin.date || '', total: spin.total || 0, last: spin.last || 0 };
    }
    var ms = lsGet(LS_MISSIONS, {});
    if (ms && typeof ms === 'object') {
      state.missions = {
        rooms: Array.isArray(ms.rooms) ? ms.rooms : [],
        msgs: ms.msgs || 0, gift: ms.gift || 0, post: ms.post || 0,
        done: (ms.done && typeof ms.done === 'object') ? ms.done : {}
      };
    }
  }
  function saveRoles() { lsSet(LS_ROLES, state.roles); }
  function applyRole(name, role, by, ts) {
    var ln = lowerName(name);
    if (!ln) return false;
    var cur = state.roles[ln];
    if (cur && cur.ts && ts && cur.ts >= ts) return false; // newer wins
    state.roles[ln] = { role: validRole(role), ts: ts || Date.now(), by: by || '' };
    saveRoles();
    return true;
  }
  function onRoleSync(data) {
    if (!data || data.type !== 'role' || !data.name) return;
    if (applyRole(data.name, data.role, data.by, data.ts)) {
      var me = myName();
      if (me && lowerName(data.name) === lowerName(me)) {
        rkToast('🎖️ Your role is now ' + (ROLES[validRole(data.role)] || ROLES.user).label + (data.by ? ' (by ' + data.by + ')' : ''));
      }
      renderHeader();
      renderUsers();
      renderPeople();
      renderModPanel();
      renderCeoSettings();
    }
  }
  function publishRole(name, role) {
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/roles', JSON.stringify({
          type: 'role', name: name, role: role, by: myName(), ts: Date.now()
        }), { qos: 0, retain: false });
      }
    } catch (e) {}
  }
  /* Promote/demote with permission rules. Returns true when applied. */
  function setUserRole(target, role) {
    role = validRole(role);
    if (!target) return false;
    if (isOwnerCeo(target)) { rkToast('👑 CEO owners cannot be changed'); return false; }
    var maxR = maxPromoteRank();
    if (maxR < 0) { rkToast('🚫 You cannot change roles'); return false; }
    if (rankOf(role) > maxR) { rkToast('🚫 You cannot assign ' + (ROLES[role] || ROLES.user).label); return false; }
    if (!canActOn(target) && rankOf(myRole()) < 5) { rkToast('🚫 Cannot change a higher/equal rank'); return false; }
    var ts = Date.now();
    applyRole(target, role, myName(), ts);
    publishRole(target, role);
    logMod({ action: 'role', target: target, by: myName(), room: state.room, ts: ts, role: role });
    rkToast('🎖️ ' + target + ' → ' + (ROLES[role] || ROLES.user).label);
    renderPeople();
    renderUsers();
    renderModPanel();
    return true;
  }

  /* ---- entry banners ---- */
  function queueEntry(name, role) {
    state.entryQueue.push({ n: name, role: role });
    processEntryQueue();
  }
  function processEntryQueue() {
    if (state.entryBusy) return;
    var item = state.entryQueue.shift();
    if (!item) return;
    state.entryBusy = true;
    showEntryBanner(item.n, item.role);
    setTimeout(function () {
      state.entryBusy = false;
      processEntryQueue();
    }, 5200);
  }
  function showEntryBanner(name, role) {
    var wrap = $('rkEntryWrap');
    if (!wrap) return;
    var R = ROLES[role] || ROLES.user;
    var d = document.createElement('div');
    d.className = 'rk3-entry rk3-entry-' + role;
    d.innerHTML = '<span class="rk3-entry-ico">' + R.icon + '</span> ' +
      '<b>' + R.label + ' ' + esc(name) + '</b> entered the room' +
      (role === 'ceo' ? ' 👑✨' : '');
    wrap.appendChild(d);
    setTimeout(function () { try { d.remove(); } catch (e) {} }, 5000);
    /* Entry sound: only if a future theme exposes these on window
       (current theme keeps them closure-private → silent no-op). */
    try {
      if (typeof window.fcPlayFerrariEntry === 'function') window.fcPlayFerrariEntry();
      else if (typeof window.fcBeep === 'function') window.fcBeep(880, 660, 200, 0.2);
    } catch (e) {}
  }

  /* ---- mod log ---- */
  function logMod(entry) {
    if (!entry || !entry.action) return;
    var key = [entry.ts, entry.action, lowerName(entry.target), lowerName(entry.by)].join('|');
    for (var i = 0; i < state.modLog.length; i++) {
      var e = state.modLog[i];
      if ([e.ts, e.action, lowerName(e.target), lowerName(e.by)].join('|') === key) return;
    }
    state.modLog.unshift({
      action: entry.action, target: entry.target || '', by: entry.by || '',
      room: entry.room || '', ts: entry.ts || Date.now(),
      until: entry.until || 0, msgId: entry.msgId || '',
      topic: entry.topic || '', role: entry.role || ''
    });
    state.modLog = state.modLog.slice(0, 50);
    lsSet(LS_MODLOG, state.modLog);
  }
  function modLogHtml() {
    if (!state.modLog.length) return '<div class="rk-users-empty">No mod actions yet.</div>';
    var html = '';
    state.modLog.forEach(function (e) {
      html += '<div class="rk3-logrow"><span class="rk3-logact">' + esc(e.action) + '</span> ' +
        '<b>' + esc(e.target || e.room || '') + '</b>' +
        (e.role ? ' → ' + esc(e.role) : '') +
        (e.topic ? ' “' + esc(String(e.topic).slice(0, 40)) + '”' : '') +
        ' <span class="rk3-logby">by ' + esc(e.by || '?') + ' · ' + fmtTime(e.ts) + '</span></div>';
    });
    return html;
  }

  /* ---- mod actions: publish + enforce ---- */
  function publishMod(msg) {
    try {
      if (state.clientReady && state.client) {
        state.client.publish('neshanrai/funclub/mod', JSON.stringify(msg), { qos: 0, retain: false });
      }
    } catch (e) {}
  }
  /* Issue a mod action (permission-checked). Returns true when issued. */
  function modAction(action, target, opts) {
    opts = opts || {};
    var me = myName();
    if (!me || !canMod()) { rkToast('🚫 Mods only'); return false; }
    var ts = Date.now();
    var msg = {
      type: 'mod', action: action, target: target || '', by: me,
      room: opts.room || state.room, ts: ts
    };
    if (action === 'topic') {
      if (rankOf(myRole()) < 3) { rkToast('🚫 Admins only can set the topic'); return false; }
      msg.topic = String(opts.topic || '').slice(0, 120);
    } else if (action === 'delmsg') {
      msg.msgId = String(opts.msgId || '');
      if (!msg.msgId) return false;
    } else {
      if (!target) return false;
      if (!canActOn(target)) { rkToast('🚫 Cannot act on ' + target); return false; }
      if (action === 'mute') msg.until = ts + MUTE_MS;
    }
    logMod(msg);
    publishMod(msg);
    applyModLocal(msg); // apply on my own client immediately
    renderModPanel();
    return true;
  }
  function onMod(data) {
    if (!data || data.type !== 'mod' || !data.action) return;
    logMod(data);
    applyModLocal(data);
    renderModPanel();
  }
  function applyModLocal(data) {
    var me = myName();
    var meLc = lowerName(me);
    var tgtLc = lowerName(data.target);
    var isTarget = tgtLc && tgtLc === meLc;
    switch (data.action) {
      case 'kick':
        if (isTarget && (!data.room || data.room === state.room)) {
          rkToast('👢 You were kicked by ' + (data.by || 'a mod'));
          state.view = 'list';
          state.tab = 'rooms';
          showPanes();
          renderRooms();
        } else if (!isTarget && data.room === state.room) {
          sysLine(state.room, '👢 ' + data.target + ' was kicked by ' + (data.by || 'a mod'));
        }
        break;
      case 'mute':
        if (tgtLc) state.muted[tgtLc] = data.until || (Date.now() + MUTE_MS);
        if (isTarget) rkToast('🔇 You were muted by ' + (data.by || 'a mod') + ' (5 min)');
        applyMuteVisibility();
        break;
      case 'ban':
        if (tgtLc) {
          state.banned[tgtLc] = { by: data.by || '', ts: data.ts || Date.now() };
          lsSet(LS_BAN, state.banned);
        }
        if (isTarget) {
          rkToast('🚫 You were banned by ' + (data.by || 'a mod'));
          renderBlocked();
        }
        applyMuteVisibility();
        break;
      case 'unban':
        if (tgtLc) {
          delete state.banned[tgtLc];
          lsSet(LS_BAN, state.banned);
        }
        if (isTarget) {
          rkToast('✅ You were unbanned by ' + (data.by || 'a mod'));
          renderBlocked();
        }
        applyMuteVisibility();
        break;
      case 'delmsg':
        deleteMsgDom(data.msgId);
        break;
      case 'topic':
        if (data.room) {
          state.topics[data.room] = String(data.topic || '');
          lsSet(LS_TOPICS, state.topics);
          if (data.room === state.room) renderRoomTopic();
        }
        break;
    }
  }
  function deleteMsgDom(msgId) {
    if (!msgId) return;
    var box = $('vnChatMsgs');
    if (!box) return;
    var el = box.querySelector('[data-mid="' + safeMid(msgId) + '"]');
    if (el) { try { el.remove(); } catch (e) { el.style.display = 'none'; } }
  }
  /* Hide existing messages from muted/banned authors (both my room
     messages and legacy-rendered ones). */
  function applyMuteVisibility() {
    try {
      var box = $('vnChatMsgs');
      if (!box) return;
      var meLc = lowerName(myName());
      Array.prototype.forEach.call(box.querySelectorAll('.vn-msg[data-rkname]'), function (el) {
        var n = el.getAttribute('data-rkname');
        if (lowerName(n) !== meLc && (isMuted(n) || isBanned(n))) {
          el.style.display = 'none';
          el.setAttribute('data-rkhidden', '1');
        } else if (el.getAttribute('data-rkhidden')) {
          el.style.display = '';
          el.removeAttribute('data-rkhidden');
        }
      });
      decorateLegacy(); // re-runs the legacy-side hide pass
    } catch (e) {}
  }
  function renderBlocked() {
    var el = $('rkBlocked');
    if (!el) return;
    var me = myName();
    var b = me ? state.banned[lowerName(me)] : null;
    if (b) {
      el.innerHTML = '<div class="rk3-blocked-card">🚫 <b>You are banned</b> from VDJneshan Fun Clubs Global' +
        (b.by ? ' by ' + esc(b.by) : '') + '.<br><span>Please contact an admin.</span></div>';
      el.style.display = 'flex';
    } else {
      el.style.display = 'none';
      el.innerHTML = '';
    }
  }

  /* ---- mod UI: action sheet + panel ---- */
  function modButtonsHtml(target, msgId) {
    var html = '<div class="rk3-modbtns">';
    if (msgId) html += '<button type="button" class="rk-mini-btn" data-rkmodact="delmsg" data-rkmodtarget="' + esc(target) + '" data-rkmodmid="' + esc(msgId) + '">🗑️ Delete msg</button>';
    html += '<button type="button" class="rk-mini-btn" data-rkmodact="kick" data-rkmodtarget="' + esc(target) + '">👢 Kick</button>' +
      '<button type="button" class="rk-mini-btn" data-rkmodact="mute" data-rkmodtarget="' + esc(target) + '">🔇 Mute 5m</button>';
    if (isBanned(target)) {
      html += '<button type="button" class="rk-mini-btn" data-rkmodact="unban" data-rkmodtarget="' + esc(target) + '">✅ Unban</button>';
    } else {
      html += '<button type="button" class="rk-mini-btn rk3-danger" data-rkmodact="ban" data-rkmodtarget="' + esc(target) + '">🚫 Ban</button>';
    }
    html += '</div>';
    if (maxPromoteRank() >= 0) {
      var cur = roleOf(target);
      var opts = '';
      ['user', 'vip', 'mod', 'admin', 'md', 'ceo'].forEach(function (r) {
        if (rankOf(r) <= maxPromoteRank()) {
          opts += '<option value="' + r + '"' + (r === cur ? ' selected' : '') + '>' + (ROLES[r].icon ? ROLES[r].icon + ' ' : '') + ROLES[r].label + '</option>';
        }
      });
      html += '<div class="rk3-promote"><span>🎖️ Role:</span>' +
        '<select class="rk2-giftsel" data-rkrolesel="' + esc(target) + '">' + opts + '</select>' +
        '<button type="button" class="rk-mini-btn" data-rkroleapply="' + esc(target) + '">Apply</button></div>';
    }
    return html;
  }
  function renderModActions(container, target, msgId) {
    if (!container) return;
    container.innerHTML = '<div class="rk3-modhead">🛡️ Mod actions — ' + esc(target) + '</div>' + modButtonsHtml(target, msgId);
    wireModButtons(container);
  }
  function wireModButtons(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-rkmodact]'), function (b) {
      b.onclick = function (ev) {
        if (ev) ev.stopPropagation();
        var act = b.getAttribute('data-rkmodact');
        var tgt = b.getAttribute('data-rkmodtarget');
        var mid = b.getAttribute('data-rkmodmid') || '';
        if (act === 'delmsg') modAction('delmsg', tgt, { msgId: mid });
        else modAction(act, tgt, {});
        closeSheet();
        var pop = $('rkPopup');
        if (pop) pop.style.display = 'none';
      };
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-rkroleapply]'), function (b) {
      b.onclick = function (ev) {
        if (ev) ev.stopPropagation();
        var tgt = b.getAttribute('data-rkroleapply');
        var sel = null;
        try { sel = root.querySelector('[data-rkrolesel="' + tgt + '"]'); } catch (e) {}
        if (sel) setUserRole(tgt, sel.value);
        closeSheet();
        var pop = $('rkPopup');
        if (pop) pop.style.display = 'none';
      };
    });
  }
  function openModSheet(target, msgId) {
    var sh = $('rkSheet');
    if (!sh || !target) return;
    sh.innerHTML = '<div class="rk2-popcard">' +
      '<button type="button" class="rk2-popclose" id="rkSheetClose">✖</button>' +
      '<div class="rk2-popname">' + esc(target) + '</div>' +
      '<div>' + roleBadgeHtml(roleOf(target)) + levelBadgeHtml(target) + '</div>' +
      '<div id="rkSheetMod"></div></div>';
    sh.style.display = 'flex';
    var c = $('rkSheetClose');
    if (c) c.onclick = closeSheet;
    sh.onclick = function (ev) { if (ev.target === sh) closeSheet(); };
    renderModActions($('rkSheetMod'), target, msgId || '');
  }
  function closeSheet() {
    var sh = $('rkSheet');
    if (sh) sh.style.display = 'none';
  }
  function renderModPanel() {
    var box = $('rkModPanel');
    if (!box) return;
    if (!canMod()) { box.innerHTML = ''; return; }
    var bannedNames = Object.keys(state.banned);
    var banHtml = bannedNames.length
      ? bannedNames.map(function (n) {
          return '<div class="rk3-logrow">🚫 <b>' + esc(n) + '</b> <button type="button" class="rk-mini-btn" data-rkunban="' + esc(n) + '">Unban</button></div>';
        }).join('')
      : '<div class="rk-users-empty">No bans.</div>';
    box.innerHTML =
      '<div class="rk2-sec-head">🛡️ Mod panel <span class="rk2-sec-sub">' + (ROLES[myRole()] || ROLES.user).label + '</span></div>' +
      (rankOf(myRole()) >= 3
        ? '<div class="rk2-create"><input id="rkTopicInput" type="text" maxlength="120" placeholder="Room topic for ' + esc(roomName(state.room)) + '…">' +
          '<button type="button" id="rkTopicBtn">📌 Set topic</button></div>'
        : '') +
      '<div class="rk3-modbtns"><button type="button" class="rk-mini-btn" id="rkClearChatBtn">🧹 Clear chat (my view)</button></div>' +
      '<div class="rk2-sec-head">🚫 Banned</div><div class="rk3-modlist">' + banHtml + '</div>' +
      '<div class="rk2-sec-head">📜 Mod log</div><div class="rk3-modlist">' + modLogHtml() + '</div>';
    var tb = $('rkTopicBtn');
    if (tb) tb.onclick = function () {
      var inp = $('rkTopicInput');
      modAction('topic', '', { topic: inp ? inp.value : '' });
      if (inp) inp.value = '';
    };
    var cc = $('rkClearChatBtn');
    if (cc) cc.onclick = function () {
      var msgs = $('vnChatMsgs');
      if (msgs) msgs.innerHTML = '';
      rkToast('🧹 Chat cleared (your view only)');
    };
    Array.prototype.forEach.call(box.querySelectorAll('[data-rkunban]'), function (b) {
      b.onclick = function () { modAction('unban', b.getAttribute('data-rkunban'), {}); };
    });
  }

  /* ---- daily spin (local fun only) ---- */
  function todayKey() {
    try { return new Date().toISOString().slice(0, 10); } catch (e) { return ''; }
  }
  function canSpin() { return state.spin.date !== todayKey(); }
  function doSpin() {
    if (!myName()) { rkToast('Join the club first 🎡'); return 0; }
    if (!canSpin()) { rkToast('🎡 Already spun today — come back tomorrow!'); return 0; }
    /* weighted: small prizes more likely */
    var weights = [30, 24, 18, 12, 7, 5, 3, 1];
    var sum = 0, i;
    for (i = 0; i < weights.length; i++) sum += weights[i];
    var roll = Math.random() * sum, idx = 0;
    for (i = 0; i < weights.length; i++) { roll -= weights[i]; if (roll <= 0) { idx = i; break; } }
    var prize = SPIN_PRIZES[idx];
    state.spin.date = todayKey();
    state.spin.last = prize;
    state.spin.total = (state.spin.total || 0) + prize;
    lsSet(LS_SPIN, state.spin);
    renderSpin(); // rebuild first so the wheel we animate is the live one
    var wheel = $('rkWheel');
    if (wheel) {
      wheel.style.transition = 'transform 3s cubic-bezier(.15,.9,.25,1)';
      wheel.style.transform = 'rotate(' + (1440 + idx * 45 + Math.floor(Math.random() * 30)) + 'deg)';
    }
    setTimeout(function () {
      rkToast('🎡 You won ' + prize + ' spin points!');
      renderSpin();
      renderProfile();
    }, 3100);
    return prize;
  }
  function renderSpin() {
    var box = $('rkSpinBox');
    if (!box) return;
    var done = !canSpin();
    box.innerHTML =
      '<div class="rk2-sec-head">🎡 Daily Spin <span class="rk2-sec-sub">local fun points</span></div>' +
      '<div class="rk3-spinwrap">' +
        '<div class="rk3-wheel" id="rkWheel"><span>🎡</span></div>' +
        '<div class="rk3-spinmeta">' +
          '<div>Spin points: <b>' + (state.spin.total || 0) + '</b></div>' +
          (done ? '<div class="rk3-spindone">✅ Spun today' + (state.spin.last ? ' (+' + state.spin.last + ')' : '') + ' — back tomorrow!</div>'
                : '<button type="button" class="rk2-bigbtn" id="rkSpinBtn">🎡 SPIN</button>') +
        '</div>' +
      '</div>';
    var b = $('rkSpinBtn');
    if (b) b.onclick = function () { doSpin(); };
  }

  /* ---- missions (local checklist) ---- */
  var MISSION_DEFS = [
    { key: 'rooms', label: 'Join 2 different rooms', target: 2, get: function () { return state.missions.rooms.length; } },
    { key: 'msgs', label: 'Send 5 messages', target: 5, get: function () { return state.missions.msgs; } },
    { key: 'gift', label: 'Send 1 gift', target: 1, get: function () { return state.missions.gift; } },
    { key: 'post', label: 'Write 1 post', target: 1, get: function () { return state.missions.post; } }
  ];
  function saveMissions() { lsSet(LS_MISSIONS, state.missions); }
  function missionCheck() {
    MISSION_DEFS.forEach(function (m) {
      if (!state.missions.done[m.key] && m.get() >= m.target) {
        state.missions.done[m.key] = 1;
        rkToast('🎯 Mission complete: ' + m.label + ' ✅');
      }
    });
    saveMissions();
    renderMissions();
  }
  function missionJoinRoom(slug) {
    if (state.missions.rooms.indexOf(slug) < 0) state.missions.rooms.push(slug);
    missionCheck();
  }
  function missionMsg() { state.missions.msgs++; missionCheck(); }
  function missionGift() { state.missions.gift++; missionCheck(); }
  function missionPost() { state.missions.post++; missionCheck(); }
  function renderMissions() {
    var box = $('rkMissionsBox');
    if (!box) return;
    var html = '<div class="rk2-sec-head">🎯 Missions</div>';
    MISSION_DEFS.forEach(function (m) {
      var cur = Math.min(m.get(), m.target);
      var pct = Math.round((cur / m.target) * 100);
      html += '<div class="rk3-mission' + (state.missions.done[m.key] ? ' done' : '') + '">' +
        '<span class="rk3-mission-label">' + (state.missions.done[m.key] ? '✅ ' : '') + esc(m.label) + '</span>' +
        '<span class="rk3-mission-bar"><span style="width:' + pct + '%"></span></span>' +
        '<span class="rk3-mission-num">' + cur + '/' + m.target + '</span></div>';
    });
    box.innerHTML = html;
  }

  /* ---- CEO admin settings (Profile tab) ---- */
  function renderCeoSettings() {
    var box = $('rkCeoSettings');
    if (!box) return;
    if (myRole() !== 'ceo') { box.innerHTML = ''; return; }
    box.innerHTML =
      '<div class="rk2-sec-head">👑 Admin settings <span class="rk2-sec-sub">CEO only</span></div>' +
      '<div class="rk3-settings">' +
        '<label>CEO names (comma separated)<input id="rkCeoNames" type="text" value="' + esc((state.owners.ceo || []).join(', ')) + '" placeholder="extra CEO names…"></label>' +
        '<label>MD names (comma separated)<input id="rkMdNames" type="text" value="' + esc((state.owners.md || []).join(', ')) + '" placeholder="MD names…"></label>' +
        '<div class="rk3-modbtns">' +
          '<button type="button" class="rk-mini-btn" id="rkOwnersSave">💾 Save owners</button>' +
          '<button type="button" class="rk-mini-btn rk3-danger" id="rkRolesReset">↺ Reset roles</button>' +
        '</div>' +
        '<div class="rk2-hint">Built-in CEOs (always): ' + esc(OWNER_CEO.join(', ')) + '</div>' +
        '<div class="rk2-sec-head">📜 Mod log</div><div class="rk3-modlist">' + modLogHtml() + '</div>' +
      '</div>';
    var sv = $('rkOwnersSave');
    if (sv) sv.onclick = function () {
      var parse = function (id) {
        var el = $(id);
        return (el ? el.value : '').split(',').map(function (s) { return lowerName(s.trim()); }).filter(Boolean);
      };
      state.owners = { ceo: parse('rkCeoNames'), md: parse('rkMdNames') };
      lsSet(LS_OWNERS, state.owners);
      rkToast('👑 Owners saved');
      renderHeader(); renderUsers(); renderPeople(); renderProfile();
    };
    var rs = $('rkRolesReset');
    if (rs) rs.onclick = function () {
      state.roles = {};
      saveRoles();
      rkToast('↺ Roles reset (this browser)');
      renderHeader(); renderUsers(); renderPeople(); renderProfile();
    };
  }

  /* ---- message-box click delegation (reply + mod buttons) ---- */
  function wireMsgBoxActions() {
    var box = $('vnChatMsgs');
    if (!box || box.__rkDelegated) return;
    box.__rkDelegated = 1;
    box.addEventListener('click', function (ev) {
      try {
        var t = ev.target;
        if (!t || !t.closest) return;
        var rb = t.closest('[data-rkreply]');
        if (rb) {
          ev.stopPropagation();
          startReply(rb.getAttribute('data-rkreply'), rb.getAttribute('data-rkreplyname'), rb.getAttribute('data-rkreplytext'));
          return;
        }
        var mb = t.closest('[data-rkmod]');
        if (mb) {
          ev.stopPropagation();
          openModSheet(mb.getAttribute('data-rkmod'), mb.getAttribute('data-rkmodmid') || '');
        }
      } catch (e) {}
    });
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
      loadV3();
      state.pvtRecent = lsGet(LS_PVT, []) || [];
      if (!buildLayout()) return;
      killDupBar();
      setInterval(killDupBar, 3000);
      wireMsgBoxActions();
      renderRooms();
      renderPosts();
      renderUsers();
      renderPeople();
      renderPvtList();
      renderGames();
      renderProfile();
      renderHeader();
      renderRoomTopic();
      renderModPanel();
      renderBlocked();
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
          renderBlocked();
          applyMuteVisibility(); // un-hide when a mute expires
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
    /* v3 */
    roleOf: roleOf,
    myRole: myRole,
    msgRoleOf: msgRoleOf,
    setUserRole: setUserRole,
    onRoleSync: onRoleSync,
    applyRole: applyRole,
    modAction: modAction,
    onMod: onMod,
    openModSheet: openModSheet,
    renderModPanel: renderModPanel,
    queueEntry: queueEntry,
    showEntryBanner: showEntryBanner,
    doSpin: doSpin,
    canSpin: canSpin,
    renderMissions: renderMissions,
    startReply: startReply,
    currentReply: currentReply,
    isMuted: isMuted,
    isBanned: isBanned,
    renderBlocked: renderBlocked,
    inject: function (topic, obj) {
      if (topic === 'neshanrai/funclub/presence') onPresence(obj);
      else if (topic === 'neshanrai/funclub/rooms') onRoomsAnnounce(obj);
      else if (topic === 'neshanrai/funclub/posts') {
        if (obj && obj.type === 'like') onLike(obj); else addPost(obj);
      } else if (topic === 'neshanrai/funclub/roles') onRoleSync(obj);
      else if (topic === 'neshanrai/funclub/mod') onMod(obj);
      else renderRoomMsg(obj);
    }
  };
})();
