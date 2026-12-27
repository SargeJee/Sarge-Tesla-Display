/* Sarge Tesla Pro — Web Edition (GitHub Pages static app).
 * Plain ES2017 JavaScript, no build step, no external libraries: written for the
 * Tesla MCU2 browser (older Chromium on an Intel Atom) as well as phones/desktops.
 *
 * - LIVE  : polls the owner's telemetry_live row (pushed by the Sarge Tesla Pro
 *           Android app while "Share live to web" is ON) and sends safe app
 *           commands through app_commands.
 * - DATA  : mirrors every parameter the phone app has decoded (the relay's
 *           "extra" blob: metrics + cell-group voltages), grouped like the
 *           phone's dashboard tabs.
 * - DTC   : offline search of the bundled Tesla alert dataset.
 * - FORUM : the same Supabase forum the phone app uses (sign-in required).
 * - MORE  : news, service-manual links, about.
 */
(function () {
  'use strict';

  var STORE_CFG = 'sarge_web_cfg_v1';
  var STORE_SESSION = 'sarge_web_session_v1';
  var STORE_PROFILE = 'sarge_web_profile_v1';
  // Pre-filled with the Sarge Supabase project used by the phone app. If the
  // project ever changes, just type the new URL + publishable key on the LIVE tab.
  var DEFAULT_SUPABASE_URL = 'https://vtmgsorkgaxeucfzhcaz.supabase.co';
  var DEFAULT_SUPABASE_KEY = 'sb_publishable_0k-dMsORP4ynthP4gjXQsQ_JyynbLeG';
  var POLL_LIVE_MS = 3000;
  var STALE_MS = 12000;

  var MANUALS = [
    { name: 'Model X — Service Manual', sub: 'service.tesla.com', url: 'https://service.tesla.com/docs/ModelX/ServiceManual/en-us/GUID-0DC534D7-A4B8-417F-8E42-DF1560E970C2.html' },
    { name: 'Model S — Service Manual', sub: 'service.tesla.com', url: 'https://service.tesla.com/docs/ModelS/ServiceManual/en-us/GUID-0DC534D7-A4B8-417F-8E42-DF1560E970C2.html' },
    { name: 'Model 3 — Service Manual', sub: 'service.tesla.com', url: 'https://service.tesla.com/docs/Model3/ServiceManual/en-us/' },
    { name: 'Model Y — Service Manual', sub: 'service.tesla.com', url: 'https://service.tesla.com/docs/ModelY/ServiceManual/2025/en-us/index.html' },
    { name: 'Cybertruck — Service Manual', sub: 'service.tesla.com', url: 'https://service.tesla.com/docs/Cybertruck/ServiceManual/en-us/GUID-38E4BC40-E655-44D6-BFAB-76D87D60F3BD.html' }
  ];

  var COMMAND_GROUPS = [
    { title: 'RECORDING', items: [
      { action: 'csv_on', label: 'CSV REC ON', cls: 'btn-green' },
      { action: 'csv_off', label: 'CSV REC OFF', cls: 'btn-amber' },
      { action: 'raw_on', label: 'RAW LOG ON', cls: 'btn-green' },
      { action: 'raw_off', label: 'RAW LOG OFF', cls: 'btn-amber' },
      { action: 'can_on', label: 'CAN DUMP ON', cls: 'btn-green' },
      { action: 'can_off', label: 'CAN DUMP OFF', cls: 'btn-amber' }
    ] },
    { title: 'TRIP', items: [
      { action: 'trip_new', label: 'NEW TRIP', cls: 'btn-cyan' },
      { action: 'trip_reset', label: 'RESET TRIP', cls: 'btn-red', confirm: 'Reset trip totals?' }
    ] },
    { title: 'OBD LINK', items: [
      { action: 'obd_start', label: 'START LINK', cls: 'btn-green' },
      { action: 'obd_stop', label: 'STOP LINK', cls: 'btn-red', confirm: 'Stop the OBD link?' }
    ] },
    { title: 'APP', items: [
      { action: 'status', label: 'APP STATUS', cls: '' },
      { action: 'ping', label: 'PING', cls: '' }
    ] }
  ];

  // Mirrors the dashboard tab templates in the phone app (DashboardTabs.kt).
  // Short labels are matched case-insensitively against the relayed metrics.
  var DATA_CATS = [
    { name: 'ALL', keys: null },
    { name: 'EFF', keys: ['FR EFF', 'RR EFF', 'DCDC EFF', 'AVG CONS', 'CONSUMPTION', 'BATT KW', 'MECH TOT', 'F PWR', 'R PWR', 'HVAC DEM'] },
    { name: 'TEMPS', keys: ['TEMP MIN', 'TEMP MAX', 'TEMP AVG', 'TEMP MID', 'TEMP DIFF', 'BATT HEATER', 'HEATER T', 'BATT INLET', 'PT INLET', 'OUTSIDE T', 'INSIDE T', 'F INV T', 'R INV T', 'F STATOR', 'R STATOR', 'F PCB T', 'R PCB T', 'F SINK T', 'R SINK T', 'FR DC CAP', 'RR DC CAP', 'REFRIG T', 'A/C AIR', 'EVAP T', 'HEATER L', 'HEATER R', 'THERM CTRL', 'THERM 400V', '12V T'] },
    { name: 'BMS', keys: ['SOC', 'SOC MIN', 'SOC MAX', 'SOC AVG', 'VOLT MIN', 'VOLT MAX', 'CELL MIN', 'CELL MAX', 'CELL AVG', 'CELL MID', 'CELL DIFF', 'IMBAL', 'BRICK V MIN', 'BRICK V MAX', 'BRICK DELTA', 'BMS CHG', 'BMS DIS', 'MAX DISCH', 'MAX REGEN', 'BMS STATE', 'HV STATE', 'ISOLATION', 'CHG TOTAL', 'AC TOTAL', 'DC TOTAL', 'REGEN TOTAL', 'DIS TOTAL', 'CHG CYC', 'DIS CYC', 'NOM PACK', 'BOL CAPACITY', 'SOH', 'CAP LOSS', 'NOM REM', 'USABLE REM', 'EXPECTED', 'IDEAL REM', 'BUFFER'] },
    { name: 'DIAG', keys: ['AWD V', 'AWD A', 'AWD RAW A', 'AWD NEG T', 'RWD V', 'RWD A', 'RWD RAW A', 'DI RPM', 'DI PEDAL', 'DI TQ EST', 'DI GEAR', 'DI MPH', 'DI GEAR REQ', 'DI PED A', 'DI PED B', 'DI RR TQ', 'DI FR TQ', 'DI RR INV V', 'DI RR DISS', 'DI RR MECH', 'DI RR STA A', 'DI RR MAX', 'DI RR REGEN', 'DI FR INV V', 'DI FR DISS', 'DI FR MECH', 'DI FR STA A', 'DI FR MAX', 'DCDC IN T', 'DCDC IN W', 'DCDC OUT A', 'DCDC OUT V', 'BMS REGEN KW', 'BMS DISCH KW', 'DBG SOC MIN', 'DBG SOC UI', 'DRV INV ST', 'VEH HOLD', 'INV RDY', 'DBG REGEN', 'CRUISE ST', 'ANALOG MPH', 'SPD UNIT', 'CRUISE MPH', 'DIG SPD', 'DBG PACK KWH', 'DBG REM KWH', 'DBG EXP KWH', 'DBG IDEAL KWH', 'DBG TO FULL', 'DBG BUFFER', 'DBG DIS WH', 'DBG CHG WH', 'BATT ODO MI', 'BMS CHG RETRY', 'BMS LIMP', 'SHIP AIR', 'SHIP LAND', 'SM STATE', 'CHG CUR LIM', 'CHG L1 V', 'CHG L2 V', 'CHG L3 V', 'CHG PHASES', 'PILOT ST', 'CP AC PIN T', 'CP DC PIN T', 'CP DC MODEL T', 'CP DTD ACT', 'CP DTD EXP', 'PACK MASS', 'MAX BUS V', 'MODULE TYPE', 'RR HV ST V', 'FR HV ST V', 'RR DC CBL A', 'FR DC CBL A', 'RR SW KHZ', 'FR SW KHZ', 'CMPD HV A', 'CMPD HV W', 'CMPD HV V', 'CMPD RPM', 'CMPD STATE', 'BRK TMAX NUM', 'BRK TMIN NUM', 'BRK MODEL MAX', 'BRK MODEL MIN', 'BRK VMAX NUM', 'BRK VMIN NUM', 'BRK FRM FLG'] },
    { name: 'PERF', keys: ['SPEED', 'FR RPM', 'RR RPM', 'F RPM', 'R RPM', 'F TQ', 'R TQ', 'FR STA A', 'RR STA A', 'FR MECH', 'RR MECH', 'FR INPUT', 'RR INPUT', 'FR MAX', 'RR MAX', 'RR REGEN', 'F RATIO', 'R RATIO', 'BRAKE', 'PEDAL', 'REGEN %', 'STEER ANG', 'WRPM'] },
    { name: 'HVAC', keys: ['HVAC', 'HVAC ON', 'A/C', 'FAN SPD', 'FAN RPM', 'HVAC L', 'HVAC R', 'FLOOR', 'MID', 'WINDOW', 'INSIDE T', 'OUTSIDE T', 'REFRIG T', 'A/C AIR', 'EVAP T', 'HVAC DEM', 'HEATER L', 'HEATER R', 'PTC PWR', 'COOLANT HT'] },
    { name: 'BATTERY', keys: ['BATT V', 'BATT A', 'BATT KW', 'SOC', 'BATT TEMP', 'RANGE', 'TYPICAL', 'FULL RATED', 'FULL TYP', 'TO FULL', 'USABLE PACK', 'PACK CAPACITY', 'BOL CAPACITY', 'SOH', 'CAP LOSS', 'AC CHG', 'DC CHG', 'DRIVE TOTAL', 'REGEN TOTAL', 'BATT FLOW', 'BATT INLET', 'BATT MIN', 'HEATER T'] },
    { name: 'CHARGING', keys: ['AC CHARGED', 'DC CHARGED', 'AC CHG', 'DC CHG', 'AC TOTAL', 'DC TOTAL', 'CHG TOTAL', 'DIS TOTAL', 'REGEN', 'REGEN TOTAL', 'DRIVEN', 'DRIVE TOTAL', 'CHG CYC', 'DIS CYC', 'CHARGE TIME', 'TO FULL', 'CHG AVAIL', 'CHG LIMIT', 'BMS STATE', 'HV STATE'] },
    { name: 'TRIP', keys: ['TRIP', 'DISTANCE', 'ODO', 'TRIP USE', 'AVG CONS', 'CONSUMPTION', 'SPEED', 'RANGE', 'SOC', 'BATT KW'] }
  ];

  var state = {
    tab: 'live',
    cfg: loadJson(STORE_CFG) || { url: DEFAULT_SUPABASE_URL, key: DEFAULT_SUPABASE_KEY },
    session: loadJson(STORE_SESSION) || null,
    profile: loadJson(STORE_PROFILE) || null,
    live: { row: null, error: '', timer: null, polling: false, lastCmd: null, cmdBusy: false, authMsg: '' },
    data: { cat: 'ALL', q: '', built: false },
    dtc: { loaded: false, loading: false, entries: [], systems: [], error: '' },
    forum: { view: 'home', cats: null, threads: null, activeCat: 'all', thread: null, posts: null,
             profiles: {}, liked: {}, error: '', busy: false },
    news: { loaded: false, items: null },
    moreLoaded: false
  };

  // ---------- tiny helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function loadJson(key) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage full / private mode */ }
  }
  function isNum(v) { return v !== null && v !== undefined && v !== '' && !isNaN(Number(v)); }
  function fmt(v, digits) {
    if (!isNum(v)) return '—';
    return Number(v).toFixed(digits === undefined ? 1 : digits);
  }
  function signed(v, digits) {
    if (!isNum(v)) return '—';
    var n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 1 : digits);
  }
  function safeDate(s) { var d = new Date(s); return isNaN(d.getTime()) ? null : d; }
  function ago(s) {
    var d = safeDate(s);
    if (!d) return '';
    var sec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (sec < 5) return 'just now';
    if (sec < 60) return sec + ' s ago';
    if (sec < 3600) return Math.round(sec / 60) + ' min ago';
    if (sec < 86400) return Math.round(sec / 3600) + ' h ago';
    return Math.round(sec / 86400) + ' d ago';
  }
  function stamp(s) {
    var d = safeDate(s);
    if (!d) return '';
    return d.toLocaleString();
  }
  function cfgReady() {
    return !!(state.cfg && state.cfg.url && state.cfg.key && state.cfg.url.indexOf('https://') === 0);
  }
  function signedIn() {
    return !!(state.session && state.session.access_token && state.session.user_id);
  }

  // ---------- auth / REST ----------
  function setSession(data) {
    if (!data || !data.access_token) return;
    var prev = state.session || {};
    state.session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || prev.refresh_token || '',
      user_id: (data.user && data.user.id) || prev.user_id || '',
      email: (data.user && data.user.email) || prev.email || '',
      expires_at: Date.now() + ((data.expires_in || 3600) * 1000)
    };
    saveJson(STORE_SESSION, state.session);
  }
  function clearSession() {
    state.session = null;
    try { localStorage.removeItem(STORE_SESSION); } catch (e) {}
  }

  async function refreshSession() {
    if (!state.session || !state.session.refresh_token || !cfgReady()) return false;
    try {
      var res = await fetch(state.cfg.url + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { 'apikey': state.cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: state.session.refresh_token })
      });
      if (!res.ok) { if (res.status === 400 || res.status === 401) clearSession(); return false; }
      setSession(await res.json());
      return true;
    } catch (e) { return false; }
  }

  async function api(path, opts) {
    opts = opts || {};
    if (!cfgReady()) throw new Error('Supabase is not set up yet — sign in on the LIVE tab first.');
    if (state.session && state.session.expires_at && Date.now() > state.session.expires_at - 45000) {
      await refreshSession();
    }
    var attempt = 0;
    while (attempt < 3) {
      attempt++;
      var headers = { 'apikey': state.cfg.key, 'Accept': 'application/json' };
      headers['Authorization'] = 'Bearer ' + (state.session && state.session.access_token ? state.session.access_token : state.cfg.key);
      if (opts.prefer) headers['Prefer'] = opts.prefer;
      var init = { method: opts.method || 'GET', headers: headers };
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(opts.body);
      }
      var res;
      try { res = await fetch(state.cfg.url + path, init); }
      catch (e) { throw new Error('No connection (' + e.message + ')'); }
      if (res.status === 401 && attempt === 1 && state.session) {
        if (await refreshSession()) continue;
        clearSession();
        throw new Error('Session expired — sign in again on the LIVE tab.');
      }
      var text = await res.text();
      var data = null;
      if (text) { try { data = JSON.parse(text); } catch (e2) { data = text; } }
      if (!res.ok) {
        var msg = '';
        if (data && typeof data === 'object') msg = data.message || data.error_description || data.msg || data.error || '';
        if (typeof data === 'string' && data.length < 200) msg = data;
        if (!msg) msg = 'HTTP ' + res.status;
        if (data && typeof data === 'object' && data.hint) msg += ' — ' + data.hint;
        throw new Error(msg);
      }
      return data;
    }
    throw new Error('Request failed');
  }

  async function doSignIn() {
    var url = ($('su-url') ? $('su-url').value : '').trim();
    var key = ($('su-key') ? $('su-key').value : '').trim();
    var email = ($('su-email') ? $('su-email').value : '').trim();
    var password = ($('su-password') ? $('su-password').value : '');
    state.live.authMsg = '';
    if (url.indexOf('https://') !== 0 || !key) {
      state.live.authMsg = 'Enter your Supabase project URL (https://….supabase.co) and the publishable key.';
      renderLiveAuth(); return;
    }
    state.cfg = { url: url.replace(/\/+$/, ''), key: key };
    saveJson(STORE_CFG, state.cfg);
    if (!email || !password) {
      state.live.authMsg = 'Saved server + key. Now enter your forum email and password to sign in.';
      renderLiveAuth(); return;
    }
    state.live.authMsg = 'Signing in…';
    renderLiveAuth();
    try {
      var res = await fetch(state.cfg.url + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { 'apikey': state.cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        throw new Error(data.error_description || data.msg || data.error || ('Sign in failed (HTTP ' + res.status + ')'));
      }
      setSession(data);
      state.live.authMsg = '';
      state.forum.cats = null;
      state.forum.threads = null;
      if (state.tab !== 'live') setTab('live');
      onSignedIn();
    } catch (e) {
      state.live.authMsg = e.message || 'Sign in failed';
      renderLiveAuth();
    }
  }

  function onSignedIn() {
    renderAuthVisibility();
    refreshHeaderPill();
    startLivePolling();
    renderLive();
  }

  function doSignOut() {
    clearSession();
    stopLivePolling();
    state.live.row = null;
    state.live.lastCmd = null;
    state.forum = { view: 'home', cats: null, threads: null, activeCat: 'all', thread: null, posts: null,
                    profiles: {}, liked: {}, error: '', busy: false };
    renderAuthVisibility();
    refreshHeaderPill();
    renderLiveAuth();
    if (state.tab === 'forum') renderForum();
    if (state.tab === 'live') renderLive();
    if (state.tab === 'data') renderData();
  }

  // ---------- header + tabs ----------
  function setPill(cls, text) {
    var el = $('conn-pill');
    if (!el) return;
    el.className = 'pill ' + cls;
    el.textContent = text;
  }
  function refreshHeaderPill() {
    if (!signedIn()) { setPill('pill-idle', cfgReady() ? 'SIGNED OUT' : 'NOT SET UP'); return; }
    var row = state.live.row;
    if (row && row.fresh && row.connected && ageSeconds(row.updated_at) <= STALE_MS / 1000) setPill('pill-live', 'LIVE');
    else setPill('pill-warn', 'SIGNED IN');
  }
  function ageSeconds(iso) {
    var d = safeDate(iso);
    if (!d) return 1e9;
    return (Date.now() - d.getTime()) / 1000;
  }

  function setTab(name) {
    state.tab = name;
    var btns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].className = 'tab-btn' + (btns[i].getAttribute('data-tab') === name ? ' active' : '');
    }
    var tabs = document.querySelectorAll('main .tab');
    for (var j = 0; j < tabs.length; j++) {
      tabs[j].className = 'tab' + (tabs[j].id === 'tab-' + name ? ' active' : '');
    }
    if (name === 'live') {
      renderAuthVisibility();
      if (signedIn()) { renderLive(); startLivePolling(); } else { stopLivePolling(); renderLiveAuth(); }
    } else if (name === 'data') {
      if (signedIn()) startLivePolling();
      renderData();
    } else if (name === 'dtc') {
      ensureDtc();
    } else if (name === 'forum') {
      enterForum();
    } else if (name === 'more') {
      renderMore();
    }
    window.scrollTo(0, 0);
  }

  // ---------- LIVE tab ----------
  function renderAuthVisibility() {
    var auth = $('live-auth');
    var panel = $('live-panel');
    if (!auth || !panel) return;
    if (signedIn()) { auth.className = 'hidden'; panel.className = ''; }
    else { auth.className = ''; panel.className = 'hidden'; }
  }

  function renderLiveAuth() {
    var el = $('live-auth');
    if (!el) return;
    var cfgUrl = state.cfg && state.cfg.url ? state.cfg.url : '';
    var cfgKey = state.cfg && state.cfg.key ? state.cfg.key : '';
    var email = state.session && state.session.email ? state.session.email : '';
    var msg = state.live.authMsg;
    var html = '';
    html += '<h2>Set up the car-screen link <span class="sub">Supabase project · one-time</span></h2>';
    html += '<div class="note">This page reads live data from <b>your own</b> Supabase project and sends phone-app commands through it. ' +
            'Run <b>sql/telemetry_relay.sql</b> once in the Supabase SQL editor, then enter the project URL and publishable key here. ' +
            'Sign in with the same email and password you use for the Sarge forum on the phone.</div>';
    html += '<div class="form-grid">';
    html += '<div class="field"><label>SUPABASE PROJECT URL</label><input id="su-url" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://your-project.supabase.co" value="' + esc(cfgUrl) + '"></div>';
    html += '<div class="field"><label>PUBLISHABLE KEY</label><input id="su-key" class="input" type="text" autocomplete="off" spellcheck="false" placeholder="sb_publishable_…" value="' + esc(cfgKey) + '"></div>';
    html += '<div class="field"><label>FORUM EMAIL</label><input id="su-email" class="input" type="email" autocomplete="username" placeholder="you@example.com" value="' + esc(email) + '"></div>';
    html += '<div class="field"><label>FORUM PASSWORD</label><input id="su-password" class="input" type="password" autocomplete="current-password" placeholder="password"></div>';
    html += '</div>';
    html += '<div class="row wrap gap"><button class="btn btn-primary" data-act="signin">SAVE + SIGN IN</button>' +
            '<span class="muted small">No account yet? Create one in the phone app → Forum (F), then sign in here.</span></div>';
    if (msg) {
      var cls = /failed|expired|enter|not|error/i.test(msg) ? 'bad' : 'warn';
      html += '<div class="note ' + cls + '">' + esc(msg) + '</div>';
    }
    el.innerHTML = html;
  }

  function stopLivePolling() {
    state.live.polling = false;
    if (state.live.timer) { clearTimeout(state.live.timer); state.live.timer = null; }
  }
  function startLivePolling() {
    if (!signedIn()) return;
    if (state.live.polling) return;
    state.live.polling = true;
    liveLoop();
  }
  async function liveLoop() {
    if (!state.live.polling) return;
    if (!signedIn()) {
      state.live.polling = false;
      state.live.timer = null;
      return;
    }
    try {
      var rows = await api('/rest/v1/telemetry_live?select=*&user_id=eq.' + encodeURIComponent(state.session.user_id));
      state.live.row = (rows && rows.length) ? rows[0] : null;
      state.live.error = '';
    } catch (e) {
      state.live.error = e.message || String(e);
    }
    refreshHeaderPill();
    // Keep polling on every tab so the DATA tab and the header pill stay live.
    if (state.tab === 'live') renderLive();
    else if (state.tab === 'data') renderData();
    if (state.live.polling) {
      state.live.timer = setTimeout(liveLoop, state.live.error ? 5000 : POLL_LIVE_MS);
    }
  }

  function statusOf(row) {
    if (!row) return { cls: 'warn', dot: '', text: 'WAITING FOR PHONE', sub: 'Open Sarge Tesla Pro on the phone, sign in to the Forum, then Options → CAR SCREEN (WEB) → Share live to web.' };
    var age = ageSeconds(row.updated_at);
    if (age > 15) return { cls: 'bad', text: 'PHONE APP NOT SHARING', sub: 'Last update ' + ago(row.updated_at) + '. Is Sarge Tesla Pro open on the phone with Share live to web ON?' };
    if (!row.connected) return { cls: 'warn', text: 'PHONE ONLINE · ADAPTER OFFLINE', sub: 'The app is sharing but the OBD/Bluetooth adapter is not linked. Showing the last readings.' };
    if (!row.fresh) return { cls: 'warn', text: 'PHONE ONLINE · WAITING FOR CAN DATA', sub: 'Adapter linked, no fresh battery frames yet.' };
    return { cls: 'ok', text: 'LIVE FROM THE CAR', sub: '' };
  }

  function tile(label, valueHtml, sub, colorCls) {
    return '<div class="tile"><div class="tile-label">' + esc(label) + '</div>' +
           '<div class="tile-value ' + (colorCls || 'c-white') + '">' + valueHtml + '</div>' +
           (sub ? '<div class="tile-sub">' + sub + '</div>' : '') + '</div>';
  }
  function val(v, digits, unit) {
    if (!isNum(v)) return '—';
    return fmt(v, digits) + (unit ? '<span class="unit">' + esc(unit) + '</span>' : '');
  }

  function renderLive() {
    renderAuthVisibility();
    var el = $('live-panel');
    if (!el || !signedIn()) return;
    var row = state.live.row;
    var st = statusOf(row);
    var html = '';

    // status strip
    html += '<div class="live-strip ' + st.cls + '"><span class="dot"></span><span>' + esc(st.text) + '</span>';
    if (row) html += '<span class="age">updated ' + esc(ago(row.updated_at)) + ' · account ' + esc(state.session.email || 'signed in') + '</span>';
    else html += '<span class="age">' + esc(state.session.email || 'signed in') + '</span>';
    html += '</div>';
    if (st.sub) html += '<div class="note">' + esc(st.sub) + '</div>';
    if (state.live.error) html += '<div class="note bad">' + esc(state.live.error) + '</div>';

    // dashboard
    var soc = row && isNum(row.soc) ? Math.max(0, Math.min(100, Number(row.soc))) : null;
    var ringColor = soc === null ? '#334155' : (soc > 30 ? '#34d399' : (soc > 15 ? '#fbbf24' : '#f87171'));
    var C = 2 * Math.PI * 86;
    var dash = C * (1 - (soc === null ? 0 : soc / 100));
    html += '<div class="live-grid">';
    html += '<div class="card soc-card">';
    html += '<div class="ring-wrap"><svg viewBox="0 0 200 200">' +
            '<circle cx="100" cy="100" r="86" fill="none" stroke="#1c2839" stroke-width="14"></circle>' +
            '<circle cx="100" cy="100" r="86" fill="none" stroke="' + ringColor + '" stroke-width="14" stroke-linecap="round" ' +
            'stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + dash.toFixed(1) + '"></circle></svg>' +
            '<div class="ring-center"><div class="ring-soc">' + (soc === null ? '—' : fmt(soc, 1)) + '<span class="unit">%</span></div>' +
            '<div class="ring-cap">STATE OF CHARGE</div></div></div>';
    var mi = row && isNum(row.rated_range_mi) ? Number(row.rated_range_mi) : null;
    html += '<div class="soc-foot"><div class="soc-range">' + (mi === null ? '—' : fmt(mi, 0) + '<span class="unit">mi</span>') + '</div>' +
            '<div class="soc-sub">rated range' + (mi === null ? '' : ' · ' + fmt(mi * 1.609344, 0) + ' km') +
            (row && isNum(row.ideal_range_mi) ? ' · ideal ' + fmt(row.ideal_range_mi, 0) + ' mi' : '') + '</div>';
    if (row && isNum(row.charge_mins)) {
      html += '<div class="charge-note">CHARGING · about ' + fmt(row.charge_mins, 0) + ' min to full</div>';
    } else if (row && isNum(row.charge_status)) {
      html += '<div class="soc-sub">charge status code ' + fmt(row.charge_status, 0) + '</div>';
    }
    html += '</div></div>';

    // tiles
    var mCount = dataMetrics(row).length;
    html += '<div class="card"><h2>Live battery <span class="sub">' + (row ? 'pushed by the phone · every ' + (POLL_LIVE_MS / 1000) + ' s refresh' : 'no data yet') + '</span></h2><div class="tiles">';
    if (row) {
      var miTxt = isNum(row.rated_range_mi) ? fmt(row.rated_range_mi, 1) + ' <span class="unit">mi</span>' : '—';
      html += tile('RATED RANGE', miTxt, isNum(row.rated_range_mi) ? fmt(row.rated_range_mi * 1.609344, 1) + ' km' : '', 'c-cyan');
      html += tile('PACK POWER', val(row.pack_power_kw, 1, 'kW'), 'voltage × current', 'c-violet');
      html += tile('PACK VOLTAGE', val(row.pack_voltage_v, 1, 'V'), '', 'c-cyan');
      html += tile('PACK CURRENT', val(row.pack_current_a, 1, 'A'), '', 'c-cyan');
      html += tile('MECH POWER', val(row.mech_power_kw, 1, 'kW'), 'front ' + fmt(row.front_power_kw, 1) + ' · rear ' + fmt(row.rear_power_kw, 1) + ' kW', 'c-violet');
      html += tile('SPEED', val(row.speed_mph, 0, 'mph'), isNum(row.speed_mph) ? fmt(row.speed_mph * 1.609344, 0) + ' km/h' : '', 'c-white');
      html += tile('CELL TEMP MAX', val(row.cell_temp_max_c, 1, '°C'), 'min ' + fmt(row.cell_temp_min_c, 1) + ' °C', 'c-amber');
      html += tile('AMBIENT', val(row.ambient_temp_c, 1, '°C'), 'cabin ' + fmt(row.cabin_temp_c, 1) + ' °C', 'c-amber');
      var brickSub = (isNum(row.brick_min_v) && isNum(row.brick_max_v))
        ? 'spread ' + fmt((row.brick_max_v - row.brick_min_v) * 1000, 0) + ' mV'
        : '';
      html += tile('BRICK RANGE', isNum(row.brick_min_v) ? fmt(row.brick_min_v, 3) + '–' + fmt(row.brick_max_v, 3) + ' <span class="unit">V</span>' : '—', brickSub, 'c-cyan');
      html += tile('BATTERY SOH', val(row.soh_pct, 1, '%'), 'energy now vs new', 'c-green');
      html += tile('12V BATTERY', val(row.v12_v, 1, 'V'), '', 'c-amber');
      html += tile('ODOMETER', isNum(row.odometer_km) ? fmt(row.odometer_km * 0.621371, 0) + ' <span class="unit">mi</span>' : '—', isNum(row.odometer_km) ? fmt(row.odometer_km, 0) + ' km' : '', 'c-white');
    }
    html += '</div>';
    if (row) {
      html += '<div class="row wrap" style="margin-top:14px;"><button class="btn btn-cyan" data-act="gotab" data-tab="data">' +
              (mCount ? 'ALL ' + mCount + ' PARAMS →' : 'OPEN DATA TAB →') + '</button>' +
              '<span class="muted small" style="margin-left:12px;">full list, cell-group voltages and search</span></div>';
    }
    html += '</div></div>';

    // commands
    var cmdHtml = '';
    for (var g = 0; g < COMMAND_GROUPS.length; g++) {
      var grp = COMMAND_GROUPS[g];
      cmdHtml += '<div class="cmd-group"><div class="cmd-group-title">' + esc(grp.title) + '</div><div class="cmd-grid">';
      for (var k = 0; k < grp.items.length; k++) {
        var it = grp.items[k];
        cmdHtml += '<button class="btn ' + esc(it.cls || '') + '" data-act="cmd" data-cmd="' + esc(it.action) + '"' +
                   (it.confirm ? ' data-confirm="' + esc(it.confirm) + '"' : '') + '>' + esc(it.label) + '</button>';
      }
      cmdHtml += '</div></div>';
    }
    html += '<div class="card"><h2>Phone controls <span class="sub">sent through your private Supabase account to the phone app</span></h2>' + cmdHtml +
            '<div id="cmd-result" class="cmd-result ' + (state.live.lastCmd ? state.live.lastCmd.cls : 'muted') + '">' +
            esc(state.live.lastCmd ? state.live.lastCmd.text : 'Ready. Safe app actions only — the app never writes to the car.') + '</div>' +
            '<div class="note">The phone must be in the car with Sarge Tesla Pro open and <b>Share live to web</b> ON. ' +
            'Commands are picked up within about 3 seconds.</div>' +
            '<div class="row"><button class="btn btn-sm" data-act="signout">SIGN OUT</button>' +
            '<span class="muted small" style="margin-left:12px;">Signed in as ' + esc(state.session.email || state.session.user_id) + '</span></div></div>';

    el.innerHTML = html;
  }

  function setCmdResult(text, cls) {
    state.live.lastCmd = { text: text, cls: cls || 'muted' };
    var el = $('cmd-result');
    if (el) { el.textContent = text; el.className = 'cmd-result ' + (cls || 'muted'); }
  }

  async function runCommand(action, confirmText) {
    if (state.live.cmdBusy) return;
    if (confirmText && !window.confirm(confirmText)) return;
    if (!signedIn()) { setCmdResult('Sign in first.', 'c-red'); return; }
    state.live.cmdBusy = true;
    setCmdResult('Sending ' + action.toUpperCase() + '…', 'c-cyan');
    try {
      var created = await api('/rest/v1/app_commands', {
        method: 'POST', prefer: 'return=representation', body: { action: action }
      });
      var cmd = Array.isArray(created) ? created[0] : created;
      if (!cmd || !cmd.id) throw new Error('Command was not queued');
      setCmdResult(action.toUpperCase() + ' queued — waiting for phone…', 'c-cyan');
      for (var i = 0; i < 20; i++) {
        await sleep(1300);
        var rows = await api('/rest/v1/app_commands?select=id,status,result&id=eq.' + encodeURIComponent(cmd.id));
        var r = rows && rows[0];
        if (r && r.status === 'done') { setCmdResult('✓ ' + (r.result || 'DONE'), 'c-green'); return; }
        if (r && r.status === 'error') { setCmdResult('✗ ' + (r.result || 'FAILED'), 'c-red'); return; }
      }
      setCmdResult('No answer from the phone. Is Sarge Tesla Pro open with Share live to web ON?', 'c-amber');
    } catch (e) {
      setCmdResult('✗ ' + (e.message || 'Command failed'), 'c-red');
    } finally {
      state.live.cmdBusy = false;
    }
  }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  // ---------- DATA tab (full parameter mirror of the phone app) ----------
  function dataExtras(row) {
    if (!row) return null;
    var ex = row.extra;
    if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (e) { ex = null; } }
    if (!ex || typeof ex !== 'object') return null;
    return ex;
  }
  function dataMetrics(row) {
    var ex = dataExtras(row);
    return ex && Array.isArray(ex.metrics) ? ex.metrics : [];
  }
  function metricValueText(m) {
    if (m.t !== undefined && m.t !== null && String(m.t) !== '') return esc(String(m.t));
    if (!isNum(m.v)) return '—';
    var v = Number(m.v);
    var s;
    if (String(m.u || '').trim() === 'V' && Math.abs(v) < 10) {
      // Cell / brick voltages need their millivolts: 3.921 V, not 3.9 V.
      s = v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    } else {
      s = (Math.abs(v % 1) < 1e-9) ? String(Math.round(v)) : v.toFixed(1);
    }
    return esc(s);
  }
  function metricTile(m) {
    var kind = String(m.k || '').toUpperCase();
    var cls = 'c-cyan';
    if (kind === 'PERCENT') cls = 'c-amber';
    else if (kind === 'TEMP') cls = (Number(m.v) > 40 ? 'c-red' : 'c-cyan');
    var unit = (m.u !== undefined && m.u !== null && String(m.u).trim() !== '')
      ? '<span class="unit">' + esc(m.u) + '</span>' : '';
    return '<div class="tile m-tile"><div class="tile-label">' + esc(m.s || m.l || '') + '</div>' +
           '<div class="m-value ' + cls + '">' + metricValueText(m) + unit + '</div>' +
           '<div class="tile-sub m-name">' + esc(m.l || '') + '</div></div>';
  }
  function filteredMetrics(list) {
    if (!list || !list.length) return [];
    var cat = null;
    for (var c = 0; c < DATA_CATS.length; c++) if (DATA_CATS[c].name === state.data.cat) cat = DATA_CATS[c];
    var keySet = null;
    if (cat && cat.keys) {
      keySet = {};
      for (var k = 0; k < cat.keys.length; k++) keySet[String(cat.keys[k]).toUpperCase()] = true;
    }
    var tokens = String(state.data.q || '').toLowerCase().split(/\s+/).filter(function (t) { return t.length > 0; });
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (keySet) {
        var key = String(m.s || '').trim().toUpperCase();
        if (!Object.prototype.hasOwnProperty.call(keySet, key)) continue;
      }
      if (tokens.length) {
        var hay = (String(m.s || '') + ' ' + String(m.l || '') + ' ' + String(m.u || '') + ' ' + String(m.t || '')).toLowerCase();
        var ok = true;
        for (var t = 0; t < tokens.length; t++) { if (hay.indexOf(tokens[t]) < 0) { ok = false; break; } }
        if (!ok) continue;
      }
      out.push(m);
    }
    return out;
  }

  function bricksHtml(row) {
    var ex = dataExtras(row);
    var arr = ex && Array.isArray(ex.bricks) ? ex.bricks : null;
    var valid = [];
    if (arr) {
      for (var i = 0; i < arr.length; i++) {
        if (isNum(arr[i]) && Number(arr[i]) >= 2.0 && Number(arr[i]) <= 4.6) valid.push({ i: i, v: Number(arr[i]) });
      }
    }
    var topMin = (row && isNum(row.brick_min_v) && row.brick_min_v >= 2.0 && row.brick_min_v <= 4.6) ? Number(row.brick_min_v) : null;
    var topMax = (row && isNum(row.brick_max_v) && row.brick_max_v >= 2.0 && row.brick_max_v <= 4.6) ? Number(row.brick_max_v) : null;
    if (!valid.length && topMin === null && topMax === null) {
      return '<div class="card"><h2>Cell groups <span class="sub">brick voltages</span></h2>' +
             '<div class="muted">No usable cell-group voltages in the last snapshot yet.</div></div>';
    }
    var minV = topMin, maxV = topMax, minI = -1, maxI = -1;
    if (valid.length) {
      minV = valid[0].v; maxV = valid[0].v;
      for (var j = 1; j < valid.length; j++) {
        if (valid[j].v < minV) minV = valid[j].v;
        if (valid[j].v > maxV) maxV = valid[j].v;
      }
      for (var q = 0; q < valid.length; q++) {
        if (valid[q].v === minV && minI < 0) minI = valid[q].i;
        if (valid[q].v === maxV) maxI = valid[q].i;
      }
    }
    var sub = valid.length ? (valid.length + ' of ' + arr.length + ' groups reported') : 'min / max only';
    var html = '<div class="card"><h2>Cell groups <span class="sub">' + esc(sub) + '</span></h2>';
    if (valid.length) {
      var lo = minV - 0.03, hi = maxV + 0.03;
      if (hi - lo < 0.12) { var mid = (lo + hi) / 2; lo = mid - 0.06; hi = mid + 0.06; }
      html += '<div class="bricks">';
      for (var b = 0; b < arr.length; b++) {
        var v = arr[b];
        var ok = isNum(v) && Number(v) >= 2.0 && Number(v) <= 4.6;
        var h = ok ? Math.max(6, Math.min(100, (Number(v) - lo) / (hi - lo) * 100)) : 0;
        var col = !ok ? 'b-none' : (b === maxI ? 'b-max' : (b === minI ? 'b-min' : 'b-ok'));
        html += '<div class="brick"><div class="brick-track"><div class="brick-bar ' + col + '" style="height:' + h.toFixed(1) + '%"></div></div>' +
                '<div class="brick-idx">' + (b + 1) + '</div></div>';
      }
      html += '</div>';
    }
    if (minV !== null && maxV !== null) {
      html += '<div class="brick-legend"><span>min <b>' + fmt(minV, 3) + ' V</b>' + (minI >= 0 ? ' · group ' + (minI + 1) : '') + '</span>' +
              '<span>max <b>' + fmt(maxV, 3) + ' V</b>' + (maxI >= 0 ? ' · group ' + (maxI + 1) : '') + '</span>' +
              '<span>spread <b>' + fmt((maxV - minV) * 1000, 0) + ' mV</b></span></div>';
    }
    html += '</div>';
    return html;
  }

  function buildDataShell(root) {
    var cats = '';
    for (var i = 0; i < DATA_CATS.length; i++) {
      cats += '<button class="cat-pill" data-act="dcat" data-cat="' + esc(DATA_CATS[i].name) + '">' + esc(DATA_CATS[i].name) + '</button>';
    }
    root.innerHTML =
      '<div class="live-strip" id="data-strip"><span class="dot"></span><span id="data-status-text"></span><span class="age" id="data-status-age"></span></div>' +
      '<div id="data-bricks"></div>' +
      '<div class="card"><div class="row spread wrap"><h2 style="margin:0;">All parameters <span class="sub" id="data-count"></span></h2>' +
      '<input id="data-q" class="input data-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search — e.g. temp, power, RPM"></div>' +
      '<div class="cat-row" id="data-cats">' + cats + '</div>' +
      '<div id="data-metrics" class="tiles m-tiles"></div></div>' +
      '<div class="note">Mirrors the phone app\'s decoded parameter list. The phone sends a snapshot every 2.5 s; this page refreshes every 3 s while it is open and signed in. ' +
      'Phone-only settings (Bluetooth adapter pairing, recording folders, app updates) stay on the phone. Nothing here writes to the car.</div>';
    var q = $('data-q');
    if (q) q.value = state.data.q || '';
  }

  function updateDataMetrics() {
    var row = state.live.row;
    var list = dataMetrics(row);
    var shown = filteredMetrics(list);
    var count = $('data-count');
    if (count) {
      count.textContent = list.length
        ? list.length + ' decoded' + (shown.length !== list.length ? ' · showing ' + shown.length : '')
        : '';
    }
    var grid = $('data-metrics');
    if (!grid) return;
    if (!row) {
      grid.innerHTML = '<div class="muted" style="padding:10px 0;">No snapshot from the phone yet.</div>';
      return;
    }
    if (!list.length) {
      grid.innerHTML = '<div class="note warn" style="grid-column:1/-1;">The phone is sharing live values, but this app build does not send the full parameter list yet. ' +
        'Install Sarge Tesla Pro 2.89.0-PRO (or newer) on the phone and run <b>supabase_update.sql</b> in Supabase once.</div>';
      return;
    }
    if (!shown.length) {
      grid.innerHTML = '<div class="muted" style="padding:10px 0;grid-column:1/-1;">No parameters in this tab match your search.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < shown.length; i++) html += metricTile(shown[i]);
    grid.innerHTML = html;
  }

  function updateDataView(row) {
    var strip = $('data-strip');
    if (strip) {
      var st = statusOf(row);
      strip.className = 'live-strip ' + st.cls;
      var txt = $('data-status-text');
      if (txt) txt.textContent = st.text;
      var age = $('data-status-age');
      if (age) age.textContent = row ? ('updated ' + ago(row.updated_at)) : '';
    }
    var bricks = $('data-bricks');
    if (bricks) bricks.innerHTML = bricksHtml(row);
    var pills = document.querySelectorAll('#data-cats .cat-pill');
    for (var i = 0; i < pills.length; i++) {
      pills[i].className = 'cat-pill' + (pills[i].getAttribute('data-cat') === state.data.cat ? ' active' : '');
    }
    updateDataMetrics();
  }

  function renderData() {
    var root = $('data-root');
    if (!root) return;
    if (!signedIn()) {
      state.data.built = false;
      root.innerHTML = '<div class="card"><h2>Data</h2><div class="note warn">Sign in on the <b>LIVE</b> tab first (same Sarge forum account as the phone app). ' +
        'Every parameter the phone app has decoded is mirrored here.</div></div>';
      return;
    }
    if (!state.data.built) { buildDataShell(root); state.data.built = true; }
    updateDataView(state.live.row);
  }

  // ---------- DTC tab ----------
  async function ensureDtc() {
    if (state.dtc.loaded || state.dtc.loading) { renderDtcMeta(); return; }
    state.dtc.loading = true;
    renderDtcMeta();
    try {
      var res = await fetch('data/tesla_dtc_alerts.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var entries = (data && data.entries) ? data.entries : [];
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        e._h = [e.c, e.s, e.n, e.e, e.f].join(' ').toLowerCase();
      }
      state.dtc.entries = entries;
      var seen = {};
      var systems = [];
      for (var j = 0; j < entries.length; j++) {
        var s = entries[j].s || '';
        if (s && !seen[s]) { seen[s] = true; systems.push(s); }
      }
      systems.sort();
      state.dtc.systems = systems;
      state.dtc.datasetVersion = data.datasetVersion || '';
      state.dtc.attribution = data.attribution || '';
      state.dtc.loaded = true;
      var sel = $('dtc-system');
      if (sel) {
        var opts = '<option value="">All systems (' + entries.length + ')</option>';
        for (var k = 0; k < systems.length; k++) opts += '<option value="' + esc(systems[k]) + '">' + esc(systems[k]) + '</option>';
        sel.innerHTML = opts;
      }
      renderDtcMeta();
    } catch (e) {
      state.dtc.error = 'Could not load the alert list: ' + (e.message || e);
    }
    state.dtc.loading = false;
    renderDtcMeta();
  }

  function renderDtcMeta() {
    var meta = $('dtc-meta');
    if (!meta) return;
    if (state.dtc.error) { meta.textContent = state.dtc.error; return; }
    if (state.dtc.loading) { meta.textContent = 'Loading alert list…'; return; }
    if (!state.dtc.loaded) { meta.textContent = ''; return; }
    var q = ($('dtc-q') ? $('dtc-q').value : '').trim();
    var sys = ($('dtc-system') ? $('dtc-system').value : '');
    var matches = filterDtc(q, sys);
    var shown = Math.min(matches.length, 60);
    meta.textContent = (q || sys)
      ? matches.length + ' match' + (matches.length === 1 ? '' : 'es') + (matches.length > shown ? ' · showing first ' + shown : '')
      : state.dtc.entries.length + ' Tesla alerts · dataset ' + (state.dtc.datasetVersion || '') + ' · ' + (state.dtc.attribution || '');
  }

  function filterDtc(q, sys) {
    var tokens = q.toLowerCase().split(/\s+/).filter(function (t) { return t.length > 0; });
    var out = [];
    var entries = state.dtc.entries;
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (sys && e.s !== sys) continue;
      var ok = true;
      for (var t = 0; t < tokens.length; t++) {
        if (e._h.indexOf(tokens[t]) < 0) { ok = false; break; }
      }
      if (!ok) continue;
      var score = 2;
      if (tokens.length === 1) {
        if ((e.c || '').toLowerCase() === tokens[0]) score = 0;
        else if ((e.c || '').toLowerCase().indexOf(tokens[0]) === 0) score = 1;
      }
      out.push({ e: e, score: score, i: i });
    }
    out.sort(function (a, b) { return (a.score - b.score) || (a.i - b.i); });
    return out;
  }

  function dtcBadge(label) {
    if (!label) return '';
    var u = String(label).toUpperCase();
    var cls = 'badge';
    if (u === 'HIGH' || u === 'CRITICAL' || u === 'ERROR') cls += ' badge-hi';
    else if (u === 'MEDIUM' || u === 'WARNING' || u === 'WARN') cls += ' badge-md';
    return '<span class="' + cls + '">' + esc(u) + '</span>';
  }

  function renderDtcResults() {
    var root = $('dtc-results');
    if (!root) return;
    renderDtcMeta();
    if (!state.dtc.loaded) { root.innerHTML = ''; return; }
    var q = ($('dtc-q') ? $('dtc-q').value : '').trim();
    var sys = ($('dtc-system') ? $('dtc-system').value : '');
    var matches = filterDtc(q, sys);
    if (!matches.length) {
      root.innerHTML = '<div class="card"><div class="muted">No alert matches “' + esc(q) + '”. Try fewer words, or a code like BMS_f071.</div></div>';
      return;
    }
    var html = '';
    var shown = Math.min(matches.length, 60);
    for (var i = 0; i < shown; i++) {
      var e = matches[i].e;
      html += '<div class="dtc-item"><div class="dtc-head"><span class="dtc-code">' + esc(e.c) + '</span>' +
              '<span class="dtc-sys">' + esc(e.s || '') + '</span><span class="dtc-name">' + esc(e.n || '') + '</span>' +
              (e.m ? dtcBadge(e.m) : '') + (e.q ? dtcBadge(e.q) : '') + '</div>' +
              (e.e ? '<div class="dtc-exp">' + esc(e.e) + '</div>' : '') +
              (e.f ? '<div class="dtc-fix">' + esc(e.f) + '</div>' : '') +
              (e.u ? '<div style="margin-top:6px;"><a href="' + esc(e.u) + '" target="_blank" rel="noopener">more on ' + esc(e.src || 'source') + ' ↗</a></div>' : '') +
              '</div>';
    }
    if (matches.length > shown) html += '<div class="card muted small">Showing the first ' + shown + ' of ' + matches.length + ' matches — type more to narrow it down.</div>';
    root.innerHTML = html;
  }

  // ---------- FORUM tab ----------
  async function enterForum() {
    if (!signedIn() || !cfgReady()) { renderForum(); return; }
    if (state.forum.view === 'home' && !state.forum.cats) await forumLoadHome();
    else renderForum();
  }

  async function forumLoadProfiles() {
    try {
      var rows = await api('/rest/v1/profiles?select=id,display_name');
      var map = {};
      for (var i = 0; i < (rows || []).length; i++) map[rows[i].id] = rows[i].display_name || 'member';
      state.forum.profiles = map;
    } catch (e) { /* names fall back to MEMBER */ }
  }
  async function forumLoadLiked() {
    try {
      var rows = await api('/rest/v1/likes?select=thread_id&user_id=eq.' + encodeURIComponent(state.session.user_id));
      var map = {};
      for (var i = 0; i < (rows || []).length; i++) map[rows[i].thread_id] = true;
      state.forum.liked = map;
    } catch (e) { state.forum.liked = {}; }
  }

  async function forumLoadHome() {
    state.forum.busy = true;
    state.forum.error = '';
    renderForum();
    try {
      var results = await Promise.all([
        api('/rest/v1/categories?select=*&order=sort_order.asc,name.asc'),
        api('/rest/v1/threads?select=*&order=last_post_at.desc&limit=100'),
        forumLoadProfiles(),
        forumLoadLiked()
      ]);
      state.forum.cats = results[0] || [];
      state.forum.threads = results[1] || [];
      state.forum.view = 'home';
      state.forum.thread = null;
      state.forum.posts = null;
    } catch (e) {
      state.forum.error = e.message || String(e);
    }
    state.forum.busy = false;
    renderForum();
  }

  async function forumReloadThreads() {
    state.forum.busy = true;
    state.forum.error = '';
    renderForum();
    try {
      var q = '/rest/v1/threads?select=*&order=last_post_at.desc&limit=100';
      if (state.forum.activeCat !== 'all') q += '&category_id=eq.' + encodeURIComponent(state.forum.activeCat);
      state.forum.threads = await api(q);
      await forumLoadLiked();
      state.forum.view = 'home';
    } catch (e) { state.forum.error = e.message || String(e); }
    state.forum.busy = false;
    renderForum();
  }

  async function forumOpenThread(id) {
    state.forum.busy = true;
    state.forum.error = '';
    state.forum.view = 'thread';
    state.forum.thread = null;
    state.forum.posts = null;
    renderForum();
    try {
      var results = await Promise.all([
        api('/rest/v1/threads?select=*&id=eq.' + encodeURIComponent(id)),
        api('/rest/v1/posts?select=*&thread_id=eq.' + encodeURIComponent(id) + '&order=created_at.asc&limit=300'),
        forumLoadProfiles(),
        forumLoadLiked()
      ]);
      state.forum.thread = (results[0] && results[0][0]) || null;
      state.forum.posts = results[1] || [];
      if (!state.forum.thread) throw new Error('Thread not found');
    } catch (e) { state.forum.error = e.message || String(e); }
    state.forum.busy = false;
    renderForum();
  }

  function catName(id) {
    var cats = state.forum.cats || [];
    for (var i = 0; i < cats.length; i++) if (String(cats[i].id) === String(id)) return cats[i].name;
    return '';
  }
  function authorName(id) { return (state.forum.profiles && state.forum.profiles[id]) || 'MEMBER'; }

  function renderForum() {
    var root = $('forum-root');
    if (!root) return;
    if (!signedIn() || !cfgReady()) {
      root.innerHTML = '<div class="card"><h2>Forum</h2><div class="note warn">Sign in first on the <b>LIVE</b> tab with your Sarge forum account ' +
        '(the same account as the phone app). The forum needs the same Supabase project as the live relay.</div></div>';
      return;
    }
    var f = state.forum;
    var html = '';
    if (f.error) html += '<div class="note bad">' + esc(f.error) + '</div>';

    if (f.view === 'thread') {
      html += renderThreadView();
    } else if (f.view === 'new') {
      html += renderNewThreadView();
    } else {
      // home
      html += '<div class="card"><div class="row spread wrap"><h2 style="margin:0;">Forum <span class="sub">' + esc(state.session.email || '') + '</span></h2>' +
              '<button class="btn btn-primary btn-sm" data-act="fnew">NEW THREAD</button></div></div>';
      html += '<div class="card"><h2>Categories</h2><div class="forum-cats">';
      html += '<button class="cat-btn" data-act="fcat" data-cat="all"><b>All categories</b><span>Every thread, newest first</span></button>';
      var cats = f.cats || [];
      for (var i = 0; i < cats.length; i++) {
        var c = cats[i];
        var active = String(f.activeCat) === String(c.id);
        html += '<button class="cat-btn" data-act="fcat" data-cat="' + esc(c.id) + '"' + (active ? ' style="border-color:#38bdf8;"' : '') + '>' +
                '<b>' + esc(c.name) + '</b><span>' + esc(c.description || '') + '</span></button>';
      }
      html += '</div></div>';
      html += '<div class="card"><div class="row spread wrap"><h2 style="margin:0;">' +
              (f.activeCat === 'all' ? 'Latest threads' : esc(catName(f.activeCat)) || 'Threads') + '</h2>' +
              (f.activeCat !== 'all' ? '<button class="btn btn-sm" data-act="fcat" data-cat="all">SHOW ALL</button>' : '') + '</div>';
      if (f.busy) html += '<div class="muted" style="padding:14px 0;">Loading…</div>';
      var threads = f.threads || [];
      var shown = 0;
      for (var t = 0; t < threads.length; t++) {
        var th = threads[t];
        if (f.activeCat !== 'all' && String(th.category_id) !== String(f.activeCat)) continue;
        shown++;
        html += '<div class="thread-row" data-act="fthread" data-id="' + esc(th.id) + '">' +
                '<div class="thread-title">' + esc(th.title) + '</div>' +
                '<div class="thread-meta"><b>▲ ' + esc(th.like_count || 0) + '</b><b>💬 ' + esc(th.reply_count || 0) + '</b>' +
                esc(authorName(th.author_id)) + ' · ' + esc(ago(th.last_post_at || th.created_at)) +
                (th.category_id && f.activeCat === 'all' ? ' · ' + esc(catName(th.category_id)) : '') + '</div></div>';
      }
      if (!f.busy && shown === 0) html += '<div class="muted" style="padding:14px 0;">No threads here yet. Tap NEW THREAD to start one.</div>';
      html += '</div>';
    }
    root.innerHTML = html;
  }

  function imagesHtml(images) {
    if (!images || !images.length) return '';
    var out = '<div>';
    for (var i = 0; i < images.length; i++) {
      var u = String(images[i]);
      if (u.indexOf('https://') === 0) out += '<img src="' + esc(u) + '" alt="">';
    }
    return out + '</div>';
  }

  function renderThreadView() {
    var f = state.forum;
    var html = '<div class="card"><div class="row spread wrap"><button class="btn btn-sm" data-act="fback">← BACK</button>' +
               (f.thread ? '<button class="btn btn-sm ' + (f.liked[f.thread.id] ? 'btn-green' : '') + '" data-act="flike" data-id="' + esc(f.thread.id) + '">' +
               (f.liked[f.thread.id] ? '▲ LIKED · ' : '▲ LIKE · ') + esc(f.thread.like_count || 0) + '</button>' : '') + '</div></div>';
    if (f.busy && !f.thread) { html += '<div class="card muted">Loading thread…</div>'; return html; }
    if (!f.thread) return html + '<div class="card muted">Thread not available.</div>';
    var th = f.thread;
    html += '<div class="card"><div class="muted small" style="margin-bottom:6px;">' + esc(catName(th.category_id)) + '</div>' +
            '<h2 style="font-size:1.3rem;letter-spacing:0;color:#e5edf5;text-transform:none;">' + esc(th.title) + '</h2>' +
            '<div class="muted small" style="margin-bottom:10px;">' + esc(authorName(th.author_id)) + ' · ' + esc(stamp(th.created_at)) + '</div>' +
            (th.body ? '<div class="post-body">' + esc(th.body) + '</div>' : '') +
            '<div class="thread-images">' + imagesHtml(th.images) + '</div></div>';
    var posts = f.posts || [];
    html += '<div class="card"><h2>Replies <span class="sub">' + posts.length + '</span></h2>';
    if (!posts.length) html += '<div class="muted" style="padding:8px 0;">No replies yet — be the first.</div>';
    for (var i = 0; i < posts.length; i++) {
      var p = posts[i];
      html += '<div class="post"><div class="post-head"><span class="post-author">' + esc(authorName(p.author_id)) + '</span>' +
              '<span class="post-time">' + esc(stamp(p.created_at)) + '</span></div>' +
              '<div class="post-body">' + esc(p.body || '') + '</div>' +
              (p.images && p.images.length ? '<div class="post-images">' + imagesHtml(p.images) + '</div>' : '') + '</div>';
    }
    html += '<div style="margin-top:14px;"><textarea id="fr-body" class="input" placeholder="Write a reply…"></textarea>' +
            '<div class="row" style="margin-top:10px;"><button class="btn btn-primary" data-act="freply">POST REPLY</button></div></div></div>';
    return html;
  }

  function renderNewThreadView() {
    var f = state.forum;
    var cats = f.cats || [];
    var html = '<div class="card"><div class="row spread"><h2 style="margin:0;">New thread</h2><button class="btn btn-sm" data-act="fback">← CANCEL</button></div></div>';
    html += '<div class="card"><div class="field"><label>CATEGORY</label><select id="ft-cat" class="input">';
    for (var i = 0; i < cats.length; i++) {
      var selected = (f.activeCat !== 'all' && String(f.activeCat) === String(cats[i].id)) ? ' selected' : '';
      html += '<option value="' + esc(cats[i].id) + '"' + selected + '>' + esc(cats[i].name) + '</option>';
    }
    html += '</select></div>';
    html += '<div class="field"><label>TITLE</label><input id="ft-title" class="input" maxlength="160" placeholder="Short title (3–160 characters)"></div>';
    html += '<div class="field"><label>POST</label><textarea id="ft-body" class="input" maxlength="8000" placeholder="Write your post…"></textarea></div>';
    html += '<button class="btn btn-primary" data-act="fcreate">CREATE THREAD</button></div>';
    return html;
  }

  async function forumLike(id) {
    if (!state.forum.thread) return;
    var liked = !!state.forum.liked[id];
    try {
      if (liked) {
        await api('/rest/v1/likes?thread_id=eq.' + encodeURIComponent(id) + '&user_id=eq.' + encodeURIComponent(state.session.user_id), { method: 'DELETE' });
      } else {
        await api('/rest/v1/likes', { method: 'POST', prefer: 'return=minimal', body: { thread_id: Number(id), user_id: state.session.user_id } });
      }
      await forumOpenThread(state.forum.thread.id);
    } catch (e) { state.forum.error = e.message || String(e); renderForum(); }
  }

  async function forumReply() {
    var box = $('fr-body');
    if (!box || !state.forum.thread) return;
    var body = box.value.trim();
    if (!body) { state.forum.error = 'Write a reply first.'; renderForum(); return; }
    state.forum.busy = true;
    try {
      await api('/rest/v1/posts', { method: 'POST', prefer: 'return=minimal', body: {
        thread_id: Number(state.forum.thread.id), author_id: state.session.user_id, body: body
      } });
      var id = state.forum.thread.id;
      state.forum.busy = false;
      await forumOpenThread(id);
    } catch (e) {
      state.forum.busy = false;
      state.forum.error = e.message || String(e);
      renderForum();
    }
  }

  async function forumCreate() {
    var catEl = $('ft-cat'), titleEl = $('ft-title'), bodyEl = $('ft-body');
    if (!catEl || !titleEl) return;
    var title = titleEl.value.trim();
    var body = bodyEl ? bodyEl.value.trim() : '';
    if (title.length < 3) { state.forum.error = 'Title must be at least 3 characters.'; renderForum(); return; }
    state.forum.busy = true;
    try {
      var created = await api('/rest/v1/threads', { method: 'POST', prefer: 'return=representation', body: {
        category_id: Number(catEl.value), title: title, body: body, author_id: state.session.user_id
      } });
      var th = Array.isArray(created) ? created[0] : created;
      state.forum.busy = false;
      if (th && th.id) await forumOpenThread(th.id);
      else await forumLoadHome();
    } catch (e) {
      state.forum.busy = false;
      state.forum.error = e.message || String(e);
      renderForum();
    }
  }

  // ---------- MORE tab ----------
  async function renderMore() {
    var root = $('more-root');
    if (!root) return;
    if (!state.news.loaded) {
      state.news.loaded = true;
      try {
        var res = await fetch('data/news.json');
        if (res.ok) state.news.items = await res.json();
      } catch (e) { state.news.items = null; }
    }
    var html = '';
    // news
    html += '<div class="card"><h2>News <span class="sub">' + (state.news.items && state.news.items.updated ? 'updated ' + esc(stamp(state.news.items.updated)) : 'YouTube channels used by the phone app') + '</span></h2>';
    if (state.news.items && state.news.items.articles && state.news.items.articles.length) {
      var arts = state.news.items.articles;
      for (var i = 0; i < arts.length; i++) {
        var a = arts[i];
        html += '<div class="news-item"><a href="' + esc(a.url) + '" target="_blank" rel="noopener">' + esc(a.title) + ' ↗</a>' +
                '<div class="news-meta">' + esc(a.channel || '') + (a.published ? ' · ' + esc(ago(a.published)) : '') + '</div></div>';
      }
    } else {
      html += '<div class="note">No news snapshot deployed yet. The file <b>data/news.json</b> is refreshed by the included GitHub Action ' +
              '(<b>tools/news.yml</b> → copy to <b>.github/workflows/news.yml</b>). Until then, open YouTube in the browser.</div>';
    }
    html += '</div>';
    // manuals
    html += '<div class="card"><h2>Service manuals</h2><div class="links">';
    for (var m = 0; m < MANUALS.length; m++) {
      html += '<a class="link-btn" href="' + esc(MANUALS[m].url) + '" target="_blank" rel="noopener"><b>' + esc(MANUALS[m].name) + ' ↗</b><span>' + esc(MANUALS[m].sub) + '</span></a>';
    }
    html += '</div></div>';
    // about
    html += '<div class="card"><h2>About Sarge Tesla Pro — Web Edition</h2>' +
            '<div class="note">This page is the car-screen companion to the Sarge Tesla Pro Android app. It shows live battery readings that the phone app ' +
            'relays through <b>your own</b> Supabase project, lets you send a few safe app commands (recording start/stop, trip reset, OBD link start/stop, status) ' +
            'and browse the DTC list and forum. Nothing is shared with anyone else: every row is protected by row-level security for your account only.</div>' +
            '<div class="note warn">Informational only — not affiliated with Tesla, Inc. Never interact with this page while driving; the car browser is for use when parked. ' +
            'The app only reads CAN data and never writes to the car.</div>' +
            '<div class="row"><button class="btn btn-sm" data-act="signout">SIGN OUT</button></div></div>';
    root.innerHTML = html;
  }

  // ---------- actions ----------
  function handleAction(act, el) {
    if (act === 'signin') { doSignIn(); }
    else if (act === 'signout') { doSignOut(); }
    else if (act === 'cmd') { runCommand(el.getAttribute('data-cmd'), el.getAttribute('data-confirm') || ''); }
    else if (act === 'gotab') { setTab(el.getAttribute('data-tab') || 'live'); }
    else if (act === 'dcat') {
      state.data.cat = el.getAttribute('data-cat') || 'ALL';
      updateDataView(state.live.row);
    }
    else if (act === 'fcat') {
      state.forum.activeCat = el.getAttribute('data-cat') || 'all';
      forumReloadThreads();
    }
    else if (act === 'fthread') { forumOpenThread(el.getAttribute('data-id')); }
    else if (act === 'fback') { forumLoadHome(); }
    else if (act === 'fnew') { state.forum.view = 'new'; state.forum.error = ''; renderForum(); }
    else if (act === 'flike') { forumLike(el.getAttribute('data-id')); }
    else if (act === 'freply') { forumReply(); }
    else if (act === 'fcreate') { forumCreate(); }
  }

  document.addEventListener('click', function (ev) {
    var node = ev.target;
    while (node && node !== document) {
      if (node.getAttribute) {
        if (node.classList && node.classList.contains('tab-btn') && node.getAttribute('data-tab')) {
          setTab(node.getAttribute('data-tab')); return;
        }
        var act = node.getAttribute('data-act');
        if (act) { handleAction(act, node); return; }
      }
      node = node.parentNode;
    }
  });

  document.addEventListener('input', function (ev) {
    if (ev.target && ev.target.id === 'data-q') {
      state.data.q = ev.target.value || '';
      updateDataMetrics();
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    var id = ev.target && ev.target.id;
    if (id === 'su-password' || id === 'su-email' || id === 'su-key' || id === 'su-url') {
      ev.preventDefault(); doSignIn();
    } else if (id === 'dtc-q') {
      ev.preventDefault();
    }
  });

  function dtcChanged() {
    if (state.dtc.loaded) { renderDtcResults(); return; }
    ensureDtc().then(function () {
      if (state.dtc.loaded) renderDtcResults(); else renderDtcMeta();
    });
  }
  function bindDtcInputs() {
    var q = $('dtc-q'), sys = $('dtc-system');
    if (q) { q.addEventListener('input', dtcChanged); q.addEventListener('search', dtcChanged); }
    if (sys) sys.addEventListener('change', dtcChanged);
  }

  // ---------- boot ----------
  function boot() {
    renderAuthVisibility();
    renderLiveAuth();
    refreshHeaderPill();
    bindDtcInputs();
    if (signedIn() && cfgReady()) {
      setTab('live');
    } else {
      setTab('live');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
