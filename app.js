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
  var STORE_DASH = 'sarge_web_dash_v1';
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
    moreLoaded: false,
    hist: { stamp: '', lastAt: 0, buffers: {} },
    dash: null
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
    state.dash = null;
    resetHist();
    state.forum = { view: 'home', cats: null, threads: null, activeCat: 'all', thread: null, posts: null,
                    profiles: {}, liked: {}, error: '', busy: false };
    renderAuthVisibility();
    refreshHeaderPill();
    renderLiveAuth();
    if (state.tab === 'forum') renderForum();
    if (state.tab === 'live') renderLive();
    if (state.tab === 'data') renderData();
    if (state.tab === 'cells') renderCells();
    if (state.tab === 'dash') renderDash();
    renderChartOverlay();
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
    } else if (name === 'dash') {
      if (signedIn()) startLivePolling();
      renderDash();
    } else if (name === 'cells') {
      if (signedIn()) startLivePolling();
      renderCells();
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
    if (state.live.row) recordHistory(state.live.row);
    refreshHeaderPill();
    // Keep polling on every tab so the DATA/DASH tabs and the header pill stay live.
    if (state.tab === 'live') renderLive();
    else if (state.tab === 'data') renderData();
    else if (state.tab === 'cells') renderCells();
    else if (state.tab === 'dash') { renderDash(); renderChartOverlay(); }
    if (state.dash && state.dash.chart && state.tab !== 'dash') renderChartOverlay();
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
      html += '<div class="row wrap" style="margin-top:14px;"><button class="btn btn-cyan" data-act="gotab" data-tab="cells">CELL GROUPS →</button>' +
              '<button class="btn btn-cyan" data-act="gotab" data-tab="data" style="margin-left:10px;">' +
              (mCount ? 'ALL ' + mCount + ' PARAMS →' : 'OPEN DATA TAB →') + '</button>' +
              '<span class="muted small" style="margin-left:12px;">horizontal brick bars and full parameter list</span></div>';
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
    return '<div class="tile m-tile clickable" data-act="chart" data-key="' + esc(m.s || m.l || '') + '"><div class="tile-label">' + esc(m.s || m.l || '') + '</div>' +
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
        'Install Sarge Tesla Pro 3.0.0-PRO (or newer) on the phone and run <b>supabase_update.sql</b> in Supabase once.</div>';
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


  // ======================================================================
  // Web 3.0 screens (read-only): editable dashboards + tile styles, dedicated
  // Power / 12V / CAC / Capacity screens and the signal chart overlay.
  // Mirrors the phone app's 3.0 analytics, rebuilt from the relayed snapshot
  // (top-level fields + extra.metrics / extra.bricks). Nothing here writes
  // to the car; layouts are kept in this browser's localStorage only.
  // ======================================================================
  var DASH_TEMPLATES = [
    { name: 'All', keys: [] },
    { name: 'Dash', keys: ['SOC', 'RANGE', 'BATT V', 'BATT A', 'BATT KW', 'SPEED', 'TEMP MAX', 'TEMP MIN', 'F PWR', 'R PWR', 'HVAC', 'OUTSIDE T'] },
    { name: 'Power', keys: ['BATT KW', 'MECH TOT', 'F PWR', 'R PWR', 'HVAC', 'DCDC IN', 'DCDC OUT', 'DCDC EFF', 'FR EFF', 'RR EFF', 'FR INPUT', 'RR INPUT', 'FR MECH', 'RR MECH', 'FR DISS', 'RR DISS', 'MAX DISCH', 'MAX REGEN', 'DRIVE MAX', 'REGEN MAX', 'HP COMB', 'BATT V', 'BATT A'] },
    { name: '12V', keys: ['V12', 'VCC', 'VCD', '12V A', '12V T', 'DCDC V', 'DCDC A', 'DCDC IN', 'DCDC OUT', 'DCDC EFF', 'DCDC IN T', 'DCDC OUT V', 'DCDC OUT A', 'HVAC'] },
    { name: 'CAC', keys: ['CAC', 'PACK NOM V', 'CAC MIN', 'CAC MAX', 'CAC AVG', 'CAC SPREAD', 'CAC MIN BRICK', 'CAC MAX BRICK', 'SOC', 'CELL AVG', 'CELL MIN', 'CELL MAX', 'CELL DIFF', 'IMBAL', 'BRICK V MIN', 'BRICK V MAX'] },
    { name: 'Capacity', keys: ['FULL RATED', 'FULL TYP', 'NOM PACK', 'BOL CAPACITY', 'USABLE REM', 'USABLE PACK', 'NOM REM', 'EXPECTED', 'IDEAL REM', 'BUFFER', 'TO FULL', 'SOH', 'CAP LOSS', 'RANGE', 'TYPICAL'] },
    { name: 'Eff', keys: ['FR EFF', 'RR EFF', 'DCDC EFF', 'AVG CONS', 'CONSUMPTION', 'BATT KW', 'MECH TOT', 'F PWR', 'R PWR', 'HVAC DEM'] },
    { name: 'Temps', keys: ['TEMP MIN', 'TEMP MAX', 'TEMP AVG', 'TEMP MID', 'TEMP DIFF', 'BATT HEATER', 'HEATER T', 'BATT INLET', 'PT INLET', 'OUTSIDE T', 'INSIDE T', 'F INV T', 'R INV T', 'F STATOR', 'R STATOR', 'F PCB T', 'R PCB T', 'F SINK T', 'R SINK T', 'FR DC CAP', 'RR DC CAP', 'REFRIG T', 'A/C AIR', 'EVAP T', 'HEATER L', 'HEATER R', 'THERM CTRL', 'THERM 400V', '12V T'] },
    { name: 'BMS', keys: ['SOC', 'SOC MIN', 'SOC MAX', 'SOC AVG', 'VOLT MIN', 'VOLT MAX', 'CELL MIN', 'CELL MAX', 'CELL AVG', 'CELL MID', 'CELL DIFF', 'IMBAL', 'BRICK V MIN', 'BRICK V MAX', 'BRICK DELTA', 'BMS CHG', 'BMS DIS', 'MAX DISCH', 'MAX REGEN', 'BMS STATE', 'HV STATE', 'ISOLATION', 'CHG TOTAL', 'AC TOTAL', 'DC TOTAL', 'REGEN TOTAL', 'DIS TOTAL', 'CHG CYC', 'DIS CYC', 'NOM PACK', 'BOL CAPACITY', 'SOH', 'CAP LOSS', 'NOM REM', 'USABLE REM', 'EXPECTED', 'IDEAL REM', 'BUFFER'] },
    { name: 'Diag', keys: ['AWD V', 'AWD A', 'AWD RAW A', 'AWD NEG T', 'RWD V', 'RWD A', 'RWD RAW A', 'DI RPM', 'DI PEDAL', 'DI TQ EST', 'DI GEAR', 'DI MPH', 'DI GEAR REQ', 'DI PED A', 'DI PED B', 'DI RR TQ', 'DI FR TQ', 'DI RR INV V', 'DI RR DISS', 'DI RR MECH', 'DI RR STA A', 'DI RR MAX', 'DI RR REGEN', 'DI FR INV V', 'DI FR DISS', 'DI FR MECH', 'DI FR STA A', 'DI FR MAX', 'DCDC IN T', 'DCDC IN W', 'DCDC OUT A', 'DCDC OUT V', 'BMS REGEN KW', 'BMS DISCH KW', 'DBG SOC MIN', 'DBG SOC UI', 'DRV INV ST', 'VEH HOLD', 'INV RDY', 'DBG REGEN', 'CRUISE ST', 'ANALOG MPH', 'SPD UNIT', 'CRUISE MPH', 'DIG SPD', 'DBG PACK KWH', 'DBG REM KWH', 'DBG EXP KWH', 'DBG IDEAL KWH', 'DBG TO FULL', 'DBG BUFFER', 'DBG DIS WH', 'DBG CHG WH', 'BATT ODO MI', 'BMS CHG RETRY', 'BMS LIMP', 'SHIP AIR', 'SHIP LAND', 'SM STATE', 'CHG CUR LIM', 'CHG L1 V', 'CHG L2 V', 'CHG L3 V', 'CHG PHASES', 'PILOT ST', 'CP AC PIN T', 'CP DC PIN T', 'CP DC MODEL T', 'CP DTD ACT', 'CP DTD EXP', 'PACK MASS', 'MAX BUS V', 'MODULE TYPE', 'RR HV ST V', 'FR HV ST V', 'RR DC CBL A', 'FR DC CBL A', 'RR SW KHZ', 'FR SW KHZ', 'CMPD HV A', 'CMPD HV W', 'CMPD HV V', 'CMPD RPM', 'CMPD STATE', 'BRK TMAX NUM', 'BRK TMIN NUM', 'BRK MODEL MAX', 'BRK MODEL MIN', 'BRK VMAX NUM', 'BRK VMIN NUM', 'BRK FRM FLG'] },
    { name: 'Perf', keys: ['SPEED', 'FR RPM', 'RR RPM', 'F RPM', 'R RPM', 'F TQ', 'R TQ', 'FR STA A', 'RR STA A', 'FR MECH', 'RR MECH', 'FR INPUT', 'RR INPUT', 'FR MAX', 'RR MAX', 'RR REGEN', 'F RATIO', 'R RATIO', 'BRAKE', 'PEDAL', 'REGEN %', 'STEER ANG', 'WRPM'] },
    { name: 'HVAC', keys: ['HVAC', 'HVAC ON', 'A/C', 'FAN SPD', 'FAN RPM', 'Hvac L', 'Hvac R', 'FLOOR', 'MID', 'WINDOW', 'INSIDE T', 'OUTSIDE T', 'REFRIG T', 'A/C AIR', 'EVAP T', 'HVAC DEM', 'HEATER L', 'HEATER R', 'PTC PWR', 'COOLANT HT'] },
    { name: 'Battery', keys: ['BATT V', 'BATT A', 'BATT KW', 'SOC', 'BATT TEMP', 'RANGE', 'TYPICAL', 'FULL RATED', 'FULL TYP', 'TO FULL', 'USABLE PACK', 'PACK CAPACITY', 'BOL CAPACITY', 'SOH', 'CAP LOSS', 'AC CHG', 'DC CHG', 'DRIVE TOTAL', 'REGEN TOTAL', 'BATT FLOW', 'BATT INLET', 'BATT MIN', 'HEATER T'] },
    { name: 'Charging', keys: ['AC CHARGED', 'DC CHARGED', 'AC CHG', 'DC CHG', 'AC TOTAL', 'DC TOTAL', 'CHG TOTAL', 'DIS TOTAL', 'REGEN', 'REGEN TOTAL', 'DRIVEN', 'DRIVE TOTAL', 'CHG CYC', 'DIS CYC', 'CHARGE TIME', 'TO FULL', 'CHG AVAIL', 'CHG LIMIT', 'BMS STATE', 'HV STATE'] },
    { name: 'Trip', keys: ['TRIP', 'DISTANCE', 'ODO', 'TRIP USE', 'AVG CONS', 'CONSUMPTION', 'SPEED', 'RANGE', 'SOC', 'BATT KW'] }
  ];
  var TILE_STYLES = ['AUTO', 'ARC', 'BAR', 'CARD', 'SPARK', 'BIG'];
  var GAUGE_STYLES = ['ARC', 'BAR', 'CARD'];
  var DASH_SCREENS = [
    { id: 'power', label: 'POWER FLOW' },
    { id: '12v', label: '12V SYSTEM' },
    { id: 'cac', label: 'CAC' },
    { id: 'capacity', label: 'CAPACITY' }
  ];
  var HIST_MAX = 90;

  function normStyle(v) {
    var u = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
    if (u === 'DIGITAL') u = 'CARD';
    for (var i = 0; i < TILE_STYLES.length; i++) if (TILE_STYLES[i] === u) return u;
    return '';
  }
  function normGauge(v) {
    var u = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
    if (u === 'DIGITAL') u = 'CARD';
    for (var i = 0; i < GAUGE_STYLES.length; i++) if (GAUGE_STYLES[i] === u) return u;
    return 'ARC';
  }
  function cleanTabName(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[|;,=~]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 24);
  }
  function freshDashTabs() {
    var out = [];
    for (var i = 0; i < DASH_TEMPLATES.length; i++) out.push({ name: DASH_TEMPLATES[i].name, keys: DASH_TEMPLATES[i].keys.slice(), styles: {} });
    return out;
  }
  function templateFor(name) {
    for (var i = 0; i < DASH_TEMPLATES.length; i++) if (DASH_TEMPLATES[i].name.toLowerCase() === String(name).toLowerCase()) return DASH_TEMPLATES[i];
    return null;
  }
  function sanitizeTabs(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      if (!r || typeof r !== 'object') continue;
      var name = cleanTabName(r.name);
      if (!name) continue;
      var keys = [];
      if (Array.isArray(r.keys)) {
        for (var k = 0; k < r.keys.length; k++) {
          var key = String(r.keys[k] === null || r.keys[k] === undefined ? '' : r.keys[k]).trim().slice(0, 40);
          if (key) keys.push(key);
        }
      }
      var styles = {};
      if (r.styles && typeof r.styles === 'object') {
        var names = Object.keys(r.styles);
        for (var s = 0; s < names.length; s++) {
          var st = normStyle(r.styles[names[s]]);
          if (st && st !== 'AUTO') styles[String(names[s]).slice(0, 40)] = st;
        }
      }
      out.push({ name: name, keys: keys, styles: styles });
    }
    var seen = {}, uniq = [];
    for (var u = 0; u < out.length; u++) {
      var lk = out[u].name.toLowerCase();
      if (!seen[lk]) { seen[lk] = true; uniq.push(out[u]); }
    }
    return uniq;
  }
  function loadDashState() {
    var saved = loadJson(STORE_DASH) || {};
    var tabs = sanitizeTabs(saved.tabs);
    if (!tabs.length) tabs = freshDashTabs();
    // Restore built-in dashboards added in a later release (same as the phone).
    var have = {};
    for (var i = 0; i < tabs.length; i++) have[tabs[i].name.toLowerCase()] = true;
    for (var j = 0; j < DASH_TEMPLATES.length; j++) {
      var t = DASH_TEMPLATES[j];
      if (!have[t.name.toLowerCase()]) tabs.push({ name: t.name, keys: t.keys.slice(), styles: {} });
    }
    var active = isNum(saved.active) ? Math.floor(Number(saved.active)) : -1;
    if (!(active >= 0 && active < tabs.length)) active = -1;
    if (active < 0) {
      for (var d = 0; d < tabs.length; d++) if (tabs[d].name.toLowerCase() === 'dash') active = d;
    }
    if (active < 0) active = 0;
    return {
      ready: true, tabs: tabs, active: active, gauge: normGauge(saved.gauge), screen: '', edit: false,
      addOpen: false, addQ: '', chart: null, built: false, note: '', _bodyHtml: ''
    };
  }
  function ensureDash() {
    if (!state.dash || !state.dash.ready) state.dash = loadDashState();
    return state.dash;
  }
  function saveDashPrefs() {
    var d = ensureDash();
    saveJson(STORE_DASH, { tabs: d.tabs, active: d.active, gauge: d.gauge });
  }
  function activeTab() {
    var d = ensureDash();
    return d.tabs[d.active] || d.tabs[0];
  }
  function isAllName(tab) { return !!tab && String(tab.name).toLowerCase() === 'all'; }
  function tabNeedsMaterialize(tab) { return isAllName(tab) && !(tab.keys && tab.keys.length); }
  function tabHasKey(tab, key) {
    var up = String(key).toUpperCase();
    var keys = (tab && tab.keys) || [];
    for (var i = 0; i < keys.length; i++) if (String(keys[i]).toUpperCase() === up) return true;
    return false;
  }
  function tabShowsKey(tab, key) {
    if (!tab) return false;
    if (tab.keys && tab.keys.length) return tabHasKey(tab, key);
    return isAllName(tab);
  }
  function metricMap(list) {
    var map = {};
    for (var i = 0; i < (list || []).length; i++) {
      var m = list[i];
      var k = String(m && m.s !== undefined && m.s !== null ? m.s : '').trim().toUpperCase();
      if (!k) continue;
      if (!Object.prototype.hasOwnProperty.call(map, k)) map[k] = m;
    }
    return map;
  }
  function mapKeys(map) {
    var out = [], names = Object.keys(map);
    for (var i = 0; i < names.length; i++) out.push(String(map[names[i]].s));
    return out;
  }
  function visibleKeys(tab, map) {
    if (!tab) return [];
    if (tab.keys && tab.keys.length) return tab.keys;
    if (isAllName(tab)) return mapKeys(map);
    return [];
  }
  function materializeTab(tab, map) {
    if (!tabNeedsMaterialize(tab)) return false;
    var keys = mapKeys(map || {});
    if (!keys.length) return false;
    tab.keys = keys;
    return true;
  }
  function tabStyle(tab, key) {
    if (!tab || !tab.styles) return 'AUTO';
    var up = String(key).toUpperCase();
    var names = Object.keys(tab.styles);
    for (var i = 0; i < names.length; i++) {
      if (names[i].toUpperCase() === up) { var st = normStyle(tab.styles[names[i]]); return st || 'AUTO'; }
    }
    return 'AUTO';
  }
  function setTabStyle(tab, key, style) {
    if (!tab.styles) tab.styles = {};
    var up = String(key).toUpperCase();
    var names = Object.keys(tab.styles);
    for (var i = 0; i < names.length; i++) if (names[i].toUpperCase() === up) delete tab.styles[names[i]];
    if (style && style !== 'AUTO') tab.styles[String(key)] = style;
  }
  function resolveStyle(style) {
    var d = ensureDash();
    if (!style || style === 'AUTO') return d.gauge;
    return style;
  }

  // ---------- rolling history (one sample per fresh relay snapshot) ----------
  function recordHistory(row) {
    ensureDash();
    var list = dataMetrics(row);
    if (!list.length) return;
    var h = state.hist;
    var stamp = String((row && row.updated_at) || (row && row.phone_ts) || '');
    if (stamp && stamp === h.stamp) return;
    var now = Date.now();
    if (h.lastAt && now - h.lastAt < 900) return;
    h.stamp = stamp; h.lastAt = now;
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (String(m.k || '').toUpperCase() === 'STATE') continue;
      if (!isNum(m.v)) continue;
      var k = String(m.s || '').trim().toUpperCase();
      if (!k) continue;
      seen[k] = true;
      var buf = h.buffers[k];
      if (!buf) { buf = []; h.buffers[k] = buf; }
      buf.push(Number(m.v));
      if (buf.length > HIST_MAX) buf.shift();
    }
    var names = Object.keys(h.buffers);
    for (var j = 0; j < names.length; j++) if (!seen[names[j]]) delete h.buffers[names[j]];
  }
  function histFor(key) {
    var h = state.hist;
    return (h && h.buffers && h.buffers[String(key).toUpperCase()]) || [];
  }
  function resetHist() { state.hist = { stamp: '', lastAt: 0, buffers: {} }; }

  // ---------- lookups for the dedicated screens ----------
  function listm(list, short, kind) {
    var up = String(short).toUpperCase();
    var kd = kind ? String(kind).toUpperCase() : '';
    var first = null;
    for (var i = 0; i < (list || []).length; i++) {
      var m = list[i];
      if (String(m.s || '').trim().toUpperCase() !== up) continue;
      if (!first && isNum(m.v)) first = m;
      if (kd && String(m.k || '').toUpperCase() === kd && isNum(m.v)) return m;
    }
    return first;
  }
  function mv(list, short, kind) {
    var m = listm(list, short, kind);
    return m && isNum(m.v) ? Number(m.v) : null;
  }
  function mvFirst(list, shorts) {
    for (var i = 0; i < shorts.length; i++) {
      var v = mv(list, shorts[i]);
      if (v !== null) return v;
    }
    return null;
  }
  function fopt(v, digits, unit) {
    if (v === null || v === undefined || !isNum(v)) return '--' + (unit ? ' ' + unit : '');
    return fmt(v, digits) + (unit ? ' ' + unit : '');
  }
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function fracOf(v, lo, hi) {
    if (v === null || v === undefined || !isNum(v) || !(hi > lo)) return 0;
    return clamp01((Number(v) - lo) / (hi - lo));
  }

  var COL = { cyan: '#38bdf8', violet: '#a78bfa', amber: '#fbbf24', green: '#34d399', red: '#f87171', dim: '#64748b', white: '#e5edf5' };

  // ---------- tile visuals (mirror of the phone's MetricCard) ----------
  function metricColorCls(m) {
    var kind = String(m.k || '').toUpperCase();
    if (kind === 'PERCENT') return 'c-amber';
    if (kind === 'TEMP') return (isNum(m.v) && Number(m.v) > 40) ? 'c-red' : 'c-cyan';
    return 'c-cyan';
  }
  function metricColorHex(m) {
    var cls = metricColorCls(m);
    if (cls === 'c-amber') return COL.amber;
    if (cls === 'c-red') return COL.red;
    return COL.cyan;
  }
  function metricFraction(m, samples) {
    var v = Number(m.v);
    if (!isNum(v) || !isFinite(v)) return 0;
    if (samples && samples.length >= 3) {
      var mn = samples[0], mx = samples[0];
      for (var i = 1; i < samples.length; i++) { if (samples[i] < mn) mn = samples[i]; if (samples[i] > mx) mx = samples[i]; }
      var lo = Math.min(mn, v), hi = Math.max(mx, v);
      var span = hi - lo;
      if (span > 1e-6) return clamp01((v - lo) / span);
    }
    var kind = String(m.k || '').toUpperCase();
    if (kind === 'PERCENT') return clamp01(v / 100);
    if (kind === 'TEMP') return clamp01((v + 20) / 80);
    if (kind === 'VOLTAGE') return v < 10 ? clamp01((v - 2.5) / 1.7) : clamp01((v - 250) / 200);
    if (kind === 'CURRENT') return clamp01((v + 300) / 600);
    if (kind === 'POWER') return clamp01((v + 300) / 600);
    if (kind === 'ENERGY') return clamp01(v / 100);
    return 0.5;
  }
  function sparkSvg(samples, colorHex, fill) {
    var w = 100, h = 30, pad = 3;
    if (!samples || !samples.length) {
      return '<svg class="dt-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' +
             '<line x1="0" y1="18" x2="100" y2="18" stroke="rgba(255,255,255,0.18)" stroke-width="1" stroke-dasharray="3 3"></line></svg>';
    }
    var n = samples.length, mn = samples[0], mx = samples[0];
    for (var i = 1; i < n; i++) { if (samples[i] < mn) mn = samples[i]; if (samples[i] > mx) mx = samples[i]; }
    var span = mx - mn;
    if (span <= 1e-9) span = 1;
    var pts = [];
    for (var p = 0; p < n; p++) {
      var x = n === 1 ? 50 : (w * p / (n - 1));
      var y = h - pad - ((samples[p] - mn) / span) * (h - pad * 2);
      pts.push(x.toFixed(2) + ',' + y.toFixed(2));
    }
    var out = '';
    if (fill && n > 1) out += '<polygon points="' + pts.join(' ') + ' 100,29.4 0,29.4" fill="' + colorHex + '" fill-opacity="0.18"></polygon>';
    if (n > 1) out += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + colorHex + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></polyline>';
    return '<svg class="dt-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' + out + '</svg>';
  }
  function arcSvg(frac, colorHex) {
    var cx = 20, cy = 20, r = 15, start = 135, sweep = 270;
    function pt(deg) {
      var a = deg * Math.PI / 180;
      return (cx + r * Math.cos(a)).toFixed(2) + ' ' + (cy + r * Math.sin(a)).toFixed(2);
    }
    var f = clamp01(frac);
    var h = '<svg class="dt-arc" viewBox="0 0 40 40" width="46" height="46" aria-hidden="true">' +
            '<path d="M ' + pt(start) + ' A ' + r + ' ' + r + ' 0 1 1 ' + pt(start + sweep) + '" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="4" stroke-linecap="round"></path>';
    if (f > 0.004) {
      var large = (sweep * f) > 180 ? 1 : 0;
      h += '<path d="M ' + pt(start) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + pt(start + sweep * f) + '" fill="none" stroke="' + colorHex + '" stroke-width="4" stroke-linecap="round"></path>';
    }
    return h + '</svg>';
  }

  function dashTile(tab, key, m, edit) {
    var explicit = tabStyle(tab, key);
    var style = resolveStyle(explicit);
    var numeric = isNum(m.v) && String(m.k || '').toUpperCase() !== 'STATE';
    if (!numeric && (style === 'ARC' || style === 'BAR' || style === 'SPARK')) style = 'CARD';
    var samples = histFor(m.s || key);
    var frac = numeric ? metricFraction(m, samples) : 0;
    var colorCls = metricColorCls(m);
    var colorHex = metricColorHex(m);
    var valHtml = metricValueText(m);
    var unit = (m.u !== undefined && m.u !== null && String(m.u).trim() !== '') ? '<span class="unit">' + esc(m.u) + '</span>' : '';
    var big = style === 'BIG';
    var cls = 'dash-tile tile-' + style.toLowerCase() + (big ? ' tile-big' : '');
    var kesc = esc(key);
    var h = '<div class="' + cls + '" data-act="chart" data-key="' + esc(m.s || key) + '">';
    if (edit) {
      h += '<div class="dt-edit">' +
           '<button class="dt-ebtn dt-eb-style" data-act="tstyle" data-key="' + kesc + '">STYLE ' + esc(explicit) + '</button>' +
           '<button class="dt-ebtn" data-act="tup" data-key="' + kesc + '">▲</button>' +
           '<button class="dt-ebtn" data-act="tdown" data-key="' + kesc + '">▼</button>' +
           '<button class="dt-ebtn dt-eb-del" data-act="tremove" data-key="' + kesc + '">✕</button></div>';
    }
    h += '<div class="tile-label">' + esc(m.s || key) + '</div>';
    if (style === 'ARC') {
      h += '<div class="dt-val-row"><div class="dt-val ' + colorCls + '">' + valHtml + unit + '</div>' + arcSvg(frac, colorHex) + '</div>';
    } else if (style === 'BAR') {
      h += '<div class="dt-val-row"><div class="dt-val ' + colorCls + '">' + valHtml + unit + '</div></div>' +
           '<div class="dt-bar-track"><div class="dt-bar-fill" style="width:' + Math.max(2, frac * 100).toFixed(1) + '%;background-color:' + colorHex + ';"></div></div>';
    } else if (style === 'SPARK' || style === 'BIG') {
      h += '<div class="dt-val-row"><div class="dt-val ' + colorCls + '">' + valHtml + unit + '</div></div>' + sparkSvg(samples, colorHex, style === 'SPARK');
    } else {
      h += '<div class="dt-val-row"><div class="dt-val ' + colorCls + '">' + valHtml + unit + '</div></div>' +
           '<div class="dt-name">' + esc(m.l || '') + '</div>';
    }
    h += '<div class="dt-foot"><span class="dt-accent" style="background-color:' + colorHex + ';"></span>' +
         (explicit !== 'AUTO' ? '<span class="dt-style">' + esc(style) + '</span>' : '') + '</div>';
    h += '</div>';
    return h;
  }

  function buildTabHtml(tab, list, row) {
    var map = metricMap(list);
    if (!row) {
      return '<div class="card"><div class="muted" style="padding:6px 0;">No snapshot from the phone yet. The dashboards fill in as soon as the phone shares live data. ' +
        'Open Sarge Tesla Pro on the phone, sign in to the Forum, then Options → CAR SCREEN (WEB) → Share live to web.</div></div>';
    }
    if (!list.length) {
      return '<div class="card"><div class="note warn" style="margin:0;">The phone is sharing live values, but this app build does not send the full parameter list yet. ' +
        'Install Sarge Tesla Pro 3.0.0-PRO (or newer) on the phone and run <b>supabase_update.sql</b> in Supabase once.</div></div>';
    }
    var keys = visibleKeys(tab, map);
    if (!keys.length) {
      return '<div class="card"><h2>' + esc(tab.name) + ' <span class="sub">0 signals</span></h2>' +
        '<div class="muted">This dashboard has no signals yet. Turn on <b>EDIT</b>, tap <b>＋ ADD SIGNAL</b> and pick the values you want to watch.</div></div>';
    }
    var present = [], missing = [], seen = {};
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i]);
      var up = k.toUpperCase();
      if (seen[up]) continue;
      seen[up] = true;
      var m = map[up];
      if (m) present.push({ key: k, m: m }); else missing.push(k);
    }
    var autoAll = isAllName(tab) && !(tab.keys && tab.keys.length);
    var sub = autoAll ? 'all live signals' : (present.length + (present.length === 1 ? ' signal' : ' signals'));
    var h = '<div class="card"><div class="row spread wrap"><h2 style="margin:0 0 8px;">' + esc(tab.name) + ' <span class="sub">' + esc(sub) + '</span></h2></div>';
    if (!present.length) {
      h += '<div class="muted" style="padding:6px 0 2px;">None of the signals on this dashboard have been reported by the phone yet.</div>';
    } else {
      h += '<div class="dash-grid">';
      for (var p = 0; p < present.length; p++) h += dashTile(tab, present[p].key, present[p].m, !!state.dash.edit);
      h += '</div>';
    }
    if (missing.length) {
      var names = [];
      for (var q = 0; q < missing.length && q < 14; q++) names.push(missing[q]);
      h += '<div class="tool-note">' + missing.length + ' signal' + (missing.length === 1 ? '' : 's') + ' on this dashboard ' +
           (missing.length === 1 ? 'has' : 'have') + ' no value in the current snapshot' +
           (missing.length <= 14 ? ' (' + esc(names.join(', ')) + ')' : '') + '. They appear here as soon as the phone reports them.</div>';
    }
    h += '</div>';
    return h;
  }

  // ---------- dedicated read-only screens (mirror EnergyScreens.kt) ----------
  function screenHead(title, sub) {
    return '<div class="card"><div class="screen-head"><h2>' + esc(title) + ' <span class="sub">' + esc(sub) + '</span></h2>' +
      '<button class="btn btn-sm btn-cyan" data-act="dash-screen" data-screen="">← BACK TO DASHBOARD</button></div>' +
      '<div class="muted small">Read-only live view built from the phone relay · refreshes every ' + (POLL_LIVE_MS / 1000) + ' s · nothing here writes to the car.</div></div>';
  }
  function sectionTitle(text, colorCls) {
    return '<div class="tool-section ' + (colorCls || 'c-cyan') + '">' + esc(text) + '</div>';
  }
  function hStat(label, valueTxt, unit, colorCls) {
    return '<div class="stat-tile"><div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value ' + (colorCls || 'c-cyan') + '">' + esc(valueTxt) +
      (unit ? '<span class="unit">' + esc(unit) + '</span>' : '') + '</div></div>';
  }
  function statRow(tiles) { return '<div class="stat-row">' + tiles.join('') + '</div>'; }
  function tbar(label, frac, valueTxt, colorHex, negative) {
    var w = Math.max(2, clamp01(frac) * 100).toFixed(1);
    return '<div class="tbar"><div class="tbar-head"><span class="tbar-label">' + esc(label) + '</span>' +
      '<span class="tbar-val ' + (negative ? 'c-amber' : 'c-white') + '">' + esc(valueTxt) + '</span></div>' +
      '<div class="tbar-track"><div class="tbar-fill" style="width:' + w + '%;background-color:' + colorHex + ';"></div></div></div>';
  }
  function kvRow(label, valueTxt, colorCls) {
    return '<div class="tbar-kv"><span class="tbar-k">' + esc(label) + '</span><span class="tbar-v ' + (colorCls || '') + '">' + esc(valueTxt) + '</span></div>';
  }
  function miniRow(l1, v1, l2, v2) {
    return '<div class="mini-row"><span class="mini-k">' + esc(String(l1).toUpperCase()) + '</span><span class="mini-v">' + esc(v1) + '</span></div>' +
           '<div class="mini-row"><span class="mini-k">' + esc(String(l2).toUpperCase()) + '</span><span class="mini-v">' + esc(v2) + '</span></div>';
  }
  function driveBlock(name, colorHex, u) {
    var eff = (u.input !== null && u.input > 0.05 && u.mech !== null) ? u.mech / u.input * 100 : null;
    var effCls = (eff !== null && eff > 80) ? 'c-green' : 'c-amber';
    var h = '<div class="drive-head"><span class="drive-name" style="color:' + colorHex + ';">' + esc(name) + '</span>' +
            '<span class="drive-eff ' + effCls + '">EFF ' + (eff !== null ? fmt(eff, 1) + '%' : '--') + '</span></div>';
    h += '<div class="mini-grid">' +
      miniRow('Input', fopt(u.input, 1, 'kW'), 'Mechanical', fopt(u.mech, 1, 'kW')) +
      miniRow('Loss', fopt(u.diss, 2, 'kW'), 'Power HP', fopt(u.hp, 0, 'hp')) +
      miniRow('Speed', fopt(u.speed, 0, 'rpm'), 'Torque', fopt(u.tq, 0, 'Nm')) +
      miniRow('Current', fopt(u.current, 0, 'A'), 'Max drive', fopt(u.maxDrive, 0, 'kW')) +
      '</div>';
    return h;
  }

  function powerScreenHtml(list, row) {
    var battKw = row && isNum(row.pack_power_kw) ? Number(row.pack_power_kw) : mv(list, 'BATT KW', 'POWER');
    var packV = row && isNum(row.pack_voltage_v) ? Number(row.pack_voltage_v) : mv(list, 'BATT V', 'VOLTAGE');
    var packA = row && isNum(row.pack_current_a) ? Number(row.pack_current_a) : mv(list, 'BATT A', 'CURRENT');
    var mech = row && isNum(row.mech_power_kw) ? Number(row.mech_power_kw) : mv(list, 'MECH TOT', 'POWER');
    var frontIn = mv(list, 'FR INPUT', 'POWER');
    var rearIn = mv(list, 'RR INPUT', 'POWER');
    var hvac = mv(list, 'HVAC', 'POWER');
    if (hvac === null) hvac = mv(list, 'HVAC PWR', 'POWER');
    if (hvac === null) hvac = mv(list, 'HP COMB', 'POWER');
    var dcdc = mv(list, 'DCDC IN', 'POWER');
    var cons = [frontIn, rearIn, hvac, dcdc], sum = 0, cnt = 0;
    for (var i = 0; i < cons.length; i++) if (cons[i] !== null) { sum += cons[i]; cnt++; }
    var consumers = cnt ? sum : null;
    var balance = (battKw !== null && consumers !== null) ? battKw - consumers : null;
    var scale = Math.max(Math.abs(battKw || 0), Math.abs(frontIn || 0), Math.abs(rearIn || 0), Math.abs(mech || 0), 50);
    function barFrac(v) { return v === null ? 0 : clamp01(Math.abs(v) / scale); }
    var h = screenHead('POWER FLOW', 'Battery to motors, HVAC and DC-DC · live');
    h += statRow([
      hStat('Battery power', fopt(battKw, 1), 'kW', 'c-cyan'),
      hStat('Battery voltage', fopt(packV, 1), 'V', 'c-amber'),
      hStat('Mech total', fopt(mech, 1), 'kW', 'c-green')
    ]);
    h += statRow([
      hStat('Battery current', fopt(packA, 1), 'A', 'c-violet'),
      hStat('Front input', fopt(frontIn, 1), 'kW', 'c-cyan'),
      hStat('Rear input', fopt(rearIn, 1), 'kW', 'c-amber')
    ]);
    h += sectionTitle('POWER FLOW  //  LIVE DRAWS', 'c-cyan');
    h += '<div class="tool-card">' +
      tbar('BATTERY', barFrac(battKw), fopt(battKw, 1, 'kW'), COL.cyan, battKw !== null && battKw < 0) +
      tbar('FRONT MOTOR INPUT', barFrac(frontIn), fopt(frontIn, 1, 'kW'), COL.violet, frontIn !== null && frontIn < 0) +
      tbar('REAR MOTOR INPUT', barFrac(rearIn), fopt(rearIn, 1, 'kW'), COL.amber, rearIn !== null && rearIn < 0) +
      tbar('MECHANICAL TOTAL', barFrac(mech), fopt(mech, 1, 'kW'), COL.green, mech !== null && mech < 0) +
      tbar('HVAC', barFrac(hvac), fopt(hvac, 1, 'kW'), COL.cyan, false) +
      tbar('DC-DC INPUT', barFrac(dcdc), fopt(dcdc, 1, 'kW'), COL.dim, false) +
      kvRow('ACCOUNTED CONSUMERS', fopt(consumers, 1, 'kW')) +
      kvRow('UNACCOUNTED / LOSSES', fopt(balance, 1, 'kW'), 'c-amber') +
      '</div>';
    h += sectionTitle('DRIVE UNITS', 'c-violet');
    var front = {
      input: frontIn, mech: mv(list, 'FR MECH', 'POWER'), diss: mv(list, 'FR DISS', 'POWER'), hp: mv(list, 'FR MECH HP'),
      speed: mvFirst(list, ['FR RPM', 'DI RPM']), tq: mvFirst(list, ['FR TQ', 'F TQ', 'FR TQ EST']),
      current: mvFirst(list, ['FR STA A', 'DI FR STA A']), maxDrive: mvFirst(list, ['FR MAX', 'DI FR MAX'])
    };
    var rear = {
      input: rearIn, mech: mv(list, 'RR MECH', 'POWER'), diss: mv(list, 'RR DISS', 'POWER'), hp: mv(list, 'RR MECH HP'),
      speed: mvFirst(list, ['RR RPM', 'DI RPM']), tq: mvFirst(list, ['RR TQ', 'R TQ', 'RR TQ EST']),
      current: mvFirst(list, ['RR STA A', 'DI RR STA A']), maxDrive: mvFirst(list, ['RR MAX', 'DI RR MAX'])
    };
    h += '<div class="tool-card">' + driveBlock('FRONT MOTOR', COL.violet, front) + '<div class="tool-divider"></div>' + driveBlock('REAR MOTOR', COL.amber, rear) + '</div>';
    h += sectionTitle('LOSSES & LIMITS', 'c-green');
    h += statRow([
      hStat('Drive loss', fopt(mv(list, 'DISSIPATION', 'POWER'), 2), 'kW', 'c-amber'),
      hStat('Front loss', fopt(front.diss, 2), 'kW', 'c-cyan'),
      hStat('Rear loss', fopt(rear.diss, 2), 'kW', 'c-cyan')
    ]);
    h += statRow([
      hStat('Max discharge', fopt(mv(list, 'MAX DISCH', 'POWER'), 0), 'kW', 'c-green'),
      hStat('Max regen', fopt(mv(list, 'MAX REGEN', 'POWER'), 0), 'kW', 'c-green'),
      hStat('HVAC demand', fopt(mv(list, 'HVAC DEM', 'POWER'), 1), 'kW', 'c-cyan')
    ]);
    h += '<div class="tool-note">Power values are decoded from CAN frames. Positive battery power = discharge, negative = regen or charging.</div>';
    return h;
  }

  function twelveScreenHtml(list, row) {
    var v12 = row && isNum(row.v12_v) ? Number(row.v12_v) : mv(list, 'V12', 'VOLTAGE');
    var v12A = mv(list, '12V A', 'CURRENT');
    var v12T = mv(list, '12V T', 'TEMP');
    var loadW = (v12 !== null && v12A !== null) ? v12 * v12A : null;
    var dcdcV = mv(list, 'DCDC V', 'VOLTAGE');
    var dcdcA = mv(list, 'DCDC A', 'CURRENT');
    var dcdcIn = mv(list, 'DCDC IN', 'POWER');
    var dcdcOut = mv(list, 'DCDC OUT', 'POWER');
    var eff = (dcdcIn !== null && dcdcIn > 0.02 && dcdcOut !== null) ? dcdcOut / dcdcIn * 100 : mv(list, 'DCDC EFF', 'PERCENT');
    var loss = (dcdcIn !== null && dcdcOut !== null) ? dcdcIn - dcdcOut : null;
    var railOk = v12 !== null && v12 >= 12.6 && v12 <= 15.2;
    var railCls = v12 === null ? 'c-dim' : (railOk ? 'c-green' : (v12 < 11.8 ? 'c-red' : 'c-amber'));
    var railHex = v12 === null ? COL.dim : (railOk ? COL.green : (v12 < 11.8 ? COL.red : COL.amber));
    var railMsg = v12 === null ? 'WAITING FOR 12V DATA' : (railOk ? '12V RAIL HEALTHY' : (v12 < 11.8 ? '12V RAIL LOW - CHECK BATTERY OR DC-DC' : '12V RAIL OUTSIDE NORMAL WINDOW'));
    var amb = row && isNum(row.ambient_temp_c) ? Number(row.ambient_temp_c) : mv(list, 'OUTSIDE T', 'TEMP');
    var h = screenHead('12V SYSTEM', '12V rail, DC-DC converter and temperatures · live');
    h += statRow([
      hStat('V12 rail', fopt(v12, 2), 'V', railCls),
      hStat('12V load', fopt(loadW, 0), 'W', 'c-amber'),
      hStat('12V current', fopt(v12A, 1), 'A', 'c-cyan')
    ]);
    h += '<div class="tool-card"><div class="rail-line"><span class="rail-dot" style="background-color:' + railHex + ';"></span>' +
         '<div class="rail-text"><b class="' + railCls + '">' + esc(railMsg) + '</b>' +
         '<span>Healthy range 12.6 - 15.2 V while the DC-DC converter is active.</span></div></div></div>';
    h += sectionTitle('DC-DC CONVERTER', 'c-cyan');
    h += statRow([
      hStat('DC-DC output', fopt(dcdcV, 2), 'V', 'c-cyan'),
      hStat('DC-DC current', fopt(dcdcA, 1), 'A', 'c-cyan'),
      hStat('Efficiency', fopt(eff, 1), '%', 'c-green')
    ]);
    h += statRow([
      hStat('DC-DC input', fopt(dcdcIn, 2), 'kW', 'c-violet'),
      hStat('DC-DC output', fopt(dcdcOut, 2), 'kW', 'c-green'),
      hStat('DC-DC loss', fopt(loss, 2), 'kW', 'c-amber')
    ]);
    if (eff !== null || dcdcIn !== null) {
      h += '<div class="tool-card">' +
        tbar('DC-DC INPUT POWER', fracOf(dcdcIn, 0, 4), fopt(dcdcIn, 2, 'kW'), COL.violet, false) +
        tbar('DC-DC OUTPUT POWER', fracOf(dcdcOut, 0, 4), fopt(dcdcOut, 2, 'kW'), COL.cyan, false) +
        tbar('DC-DC EFFICIENCY', fracOf(eff, 0, 100), fopt(eff, 1, '%'), COL.green, false) + '</div>';
    }
    h += sectionTitle('TEMPERATURES', 'c-amber');
    h += statRow([
      hStat('12V temp', fopt(v12T, 1), '°C', 'c-amber'),
      hStat('DC-DC inlet', fopt(mv(list, 'PT INLET', 'TEMP'), 1), '°C', 'c-cyan'),
      hStat('Outside', fopt(amb, 1), '°C', 'c-cyan')
    ]);
    h += '<div class="tool-note">Low-voltage readings only. Sarge never writes to the 12V system or the DC-DC converter.</div>';
    return h;
  }

  function cacScreenHtml(list, row) {
    var ex = dataExtras(row);
    var arr = ex && Array.isArray(ex.bricks) ? ex.bricks : null;
    var validIdx = [], validVolts = [];
    if (arr) {
      for (var i = 0; i < arr.length; i++) {
        var bv = arr[i];
        if (isNum(bv) && Number(bv) > 0) { validIdx.push(i); validVolts.push(Number(bv)); }
      }
    }
    var count = arr ? arr.length : 0;
    var n = validVolts.length ? validVolts.length : count;
    var energy = mv(list, 'NOM PACK', 'ENERGY');
    if (energy === null) energy = mv(list, 'PACK CAPACITY', 'ENERGY');
    var sum = 0;
    for (var s = 0; s < validVolts.length; s++) sum += validVolts[s];
    var packV = row && isNum(row.pack_voltage_v) ? Number(row.pack_voltage_v) : mv(list, 'BATT V', 'VOLTAGE');
    var cellAvg = validVolts.length ? sum / validVolts.length : ((packV !== null && n > 0) ? packV / n : null);
    var cacPack = (energy !== null && cellAvg !== null && n > 0) ? energy * 1000 / (cellAvg * n) : null;
    if (packV === null && sum > 0) packV = sum;
    var per = [];
    if (energy !== null && validVolts.length) {
      for (var p = 0; p < validIdx.length; p++) per.push({ idx: validIdx[p] + 1, ah: energy * 1000 / (n * validVolts[p]) });
    }
    var cMin = null, cMax = null, ahSum = 0, maxAh = 1;
    for (var q = 0; q < per.length; q++) {
      if (cMin === null || per[q].ah < cMin.ah) cMin = per[q];
      if (cMax === null || per[q].ah > cMax.ah) cMax = per[q];
      ahSum += per[q].ah;
      if (per[q].ah > maxAh) maxAh = per[q].ah;
    }
    var cacAvg = per.length ? ahSum / per.length : null;
    var cacSpread = (cMin && cMax) ? cMax.ah - cMin.ah : null;
    var soc = row && isNum(row.soc) ? Number(row.soc) : mv(list, 'SOC', 'PERCENT');
    var h = screenHead('CAC', 'Calculated Ah capacity per brick · live');
    h += statRow([
      hStat('Pack CAC', fopt(cacPack, 1), 'Ah', 'c-green'),
      hStat('Nominal pack', fopt(energy, 1), 'kWh', 'c-cyan'),
      hStat('Bricks', n > 0 ? String(n) : '--', '', 'c-violet')
    ]);
    h += statRow([
      hStat('Pack voltage', fopt(packV, 1), 'V', 'c-cyan'),
      hStat('Cell average', fopt(cellAvg, 3), 'V', 'c-cyan'),
      hStat('SOC', fopt(soc, 1), '%', 'c-amber')
    ]);
    h += statRow([
      hStat('CAC min', fopt(cMin ? cMin.ah : null, 1), 'Ah', 'c-amber'),
      hStat('CAC max', fopt(cMax ? cMax.ah : null, 1), 'Ah', 'c-green'),
      hStat('CAC spread', fopt(cacSpread, 2), 'Ah', 'c-red')
    ]);
    if (per.length) {
      h += '<div class="tool-note">LOWEST: BRICK ' + (cMin ? cMin.idx : '--') + ' &nbsp;·&nbsp; HIGHEST: BRICK ' + (cMax ? cMax.idx : '--') + ' &nbsp;·&nbsp; AVERAGE: ' + esc(fopt(cacAvg, 1)) + ' Ah</div>';
      h += sectionTitle('PER-BRICK CAC  //  ' + n + ' BRICKS', 'c-green');
      h += '<div class="tool-card cac-list">';
      for (var r = 0; r < per.length; r++) {
        var it = per[r];
        var frac = clamp01(it.ah / (maxAh * 1.02));
        var colHex = (cMin && it.idx === cMin.idx) ? COL.amber : ((cMax && it.idx === cMax.idx) ? COL.green : COL.cyan);
        var num = String(it.idx);
        while (num.length < 3) num = '0' + num;
        h += '<div class="cac-row"><span class="cac-idx">' + num + '</span>' +
             '<div class="cac-track"><div class="cac-fill" style="width:' + Math.max(2, frac * 100).toFixed(1) + '%;background-color:' + colHex + ';"></div></div>' +
             '<span class="cac-val" style="color:' + colHex + ';">' + fmt(it.ah, 1) + '</span></div>';
      }
      h += '</div>';
    } else {
      h += '<div class="tool-card"><b class="c-amber">PER-BRICK CAC NEEDS BRICK VOLTAGES</b>' +
           '<div class="tool-note">' + (cacPack !== null
              ? 'Showing pack-level estimate only. Connect OBD and wait for brick voltage frames to see every brick.'
              : 'Connect OBD and wait for brick voltage frames and nominal full pack energy.') + '</div></div>';
    }
    h += '<div class="tool-note">CAC = nominal full pack energy (Wh) / (average cell voltage × brick count). Per-brick values distribute the pack energy across bricks; lower-voltage bricks read slightly higher.</div>';
    return h;
  }

  function capacityScreenHtml(list, row) {
    var nom = mv(list, 'NOM PACK', 'ENERGY');
    if (nom === null) nom = mv(list, 'PACK CAPACITY', 'ENERGY');
    var bol = mv(list, 'BOL CAPACITY', 'ENERGY');
    var soh = row && isNum(row.soh_pct) ? Number(row.soh_pct) : mv(list, 'SOH', 'PERCENT');
    var loss = mv(list, 'CAP LOSS', 'ENERGY');
    var soc = row && isNum(row.soc) ? Number(row.soc) : mv(list, 'SOC', 'PERCENT');
    var rated = row && isNum(row.rated_range_mi) ? Number(row.rated_range_mi) : mv(list, 'RANGE', 'RANGE');
    var typical = row && isNum(row.ideal_range_mi) ? Number(row.ideal_range_mi) : mv(list, 'TYPICAL', 'RANGE');
    var socF = (soc !== null && soc > 2) ? soc / 100 : null;
    var fullRated = (rated !== null && socF) ? rated / socF : mv(list, 'FULL RATED', 'RANGE');
    var fullTyp = (typical !== null && socF) ? typical / socF : mv(list, 'FULL TYP', 'RANGE');
    var sohHex = soh === null ? COL.dim : (soh >= 90 ? COL.green : (soh >= 80 ? COL.amber : COL.red));
    var sohCls = soh === null ? 'c-dim' : (soh >= 90 ? 'c-green' : (soh >= 80 ? 'c-amber' : 'c-red'));
    var usableRem = mv(list, 'USABLE REM', 'ENERGY');
    if (usableRem === null) usableRem = mv(list, 'NOM REM', 'ENERGY');
    if (usableRem === null) usableRem = mv(list, 'REMAINING', 'ENERGY');
    var buffer = mv(list, 'BUFFER', 'ENERGY');
    var toFull = mv(list, 'TO FULL', 'ENERGY');
    var capHi = Math.max(nom || 0, bol || 0, 1);
    var h = screenHead('CAPACITY', 'Pack energy, state of health and range · live');
    h += statRow([
      hStat('Nominal full pack', fopt(nom, 1), 'kWh', 'c-cyan'),
      hStat('Beginning of life', fopt(bol, 1), 'kWh', 'c-violet'),
      hStat('State of health', fopt(soh, 1), '%', sohCls)
    ]);
    h += statRow([
      hStat('Capacity loss', fopt(loss, 2), 'kWh', 'c-red'),
      hStat('Usable remaining', fopt(usableRem, 1), 'kWh', 'c-green'),
      hStat('Energy buffer', fopt(buffer, 1), 'kWh', 'c-amber')
    ]);
    h += sectionTitle('HEALTH', sohCls);
    h += '<div class="tool-card">' +
      tbar('STATE OF HEALTH', fracOf(soh, 0, 100), fopt(soh, 1, '%'), sohHex, false) +
      tbar('NOMINAL FULL PACK', fracOf(nom, 0, capHi), fopt(nom, 1, 'kWh'), COL.cyan, false) +
      tbar('BEGINNING OF LIFE', fracOf(bol, 0, capHi), fopt(bol, 1, 'kWh'), COL.violet, false) +
      tbar('CHARGE TO FULL', fracOf(toFull, 0, capHi * 0.25), fopt(toFull, 1, 'kWh'), COL.amber, false) + '</div>';
    h += '<div class="tool-note">SOH is an energy-based estimate: nominal full pack energy divided by beginning-of-life energy. It is capped at 100% to absorb BMS rounding.</div>';
    h += sectionTitle('ENERGY BREAKDOWN', 'c-cyan');
    h += statRow([
      hStat('Usable remaining', fopt(usableRem, 2), 'kWh', 'c-green'),
      hStat('Expected remaining', fopt(mv(list, 'EXPECTED', 'ENERGY'), 2), 'kWh', 'c-cyan'),
      hStat('Ideal remaining', fopt(mv(list, 'IDEAL REM', 'ENERGY'), 2), 'kWh', 'c-cyan')
    ]);
    h += sectionTitle('RANGE', 'c-violet');
    h += statRow([
      hStat('Full rated range', fopt(fullRated, 0), 'mi', 'c-violet'),
      hStat('Full typical range', fopt(fullTyp, 0), 'mi', 'c-violet'),
      hStat('Rated now', fopt(rated, 0), 'mi', 'c-cyan')
    ]);
    h += sectionTitle('LIFETIME ENERGY', 'c-amber');
    var odoKm = row && isNum(row.odometer_km) ? Number(row.odometer_km) : mv(list, 'ODO', 'RANGE');
    h += statRow([
      hStat('AC charged', fopt(mv(list, 'AC CHARGED', 'ENERGY'), 0), 'kWh', 'c-cyan'),
      hStat('DC charged', fopt(mv(list, 'DC CHARGED', 'ENERGY'), 0), 'kWh', 'c-cyan'),
      hStat('Regen total', fopt(mv(list, 'REGEN', 'ENERGY'), 0), 'kWh', 'c-green')
    ]);
    h += statRow([
      hStat('Discharged total', fopt(mv(list, 'DRIVEN', 'ENERGY'), 0), 'kWh', 'c-amber'),
      hStat('Odometer', fopt(odoKm, 0), 'km', 'c-violet'),
      hStat('Isolation', fopt(mv(list, 'ISOLATION', 'RESISTANCE'), 0), 'kΩ', 'c-dim')
    ]);
    return h;
  }

  // ---------- signal chart overlay ----------
  function fmtStatNum(v) {
    if (v === null || v === undefined || !isNum(v)) return '--';
    var d = Number(v);
    return Math.abs(d) >= 100 ? d.toFixed(0) : d.toFixed(2);
  }
  function chartStat(label, valTxt, unit) {
    return '<div class="chart-stat"><div class="chart-stat-label">' + esc(label) + '</div>' +
      '<div class="chart-stat-val">' + esc(valTxt) + '</div><div class="chart-stat-unit">' + esc(unit || '') + '</div></div>';
  }
  function chartSvg(samples, colorHex) {
    var w = 600, h = 170, padX = 8, padTop = 12, padBot = 12;
    if (!samples || !samples.length) {
      return '<div class="chart-empty">Waiting for samples — the chart fills as live snapshots arrive (one per refresh).</div>';
    }
    var n = samples.length, mn = samples[0], mx = samples[0];
    for (var i = 1; i < n; i++) { if (samples[i] < mn) mn = samples[i]; if (samples[i] > mx) mx = samples[i]; }
    var span = mx - mn;
    if (span <= 1e-9) span = 1;
    var pts = [];
    for (var p = 0; p < n; p++) {
      var x = n === 1 ? w / 2 : padX + (w - padX * 2) * p / (n - 1);
      var y = h - padBot - ((samples[p] - mn) / span) * (h - padTop - padBot);
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    var out = '<line x1="0" y1="' + (h - padBot) + '" x2="' + w + '" y2="' + (h - padBot) + '" stroke="rgba(255,255,255,0.07)" stroke-width="1"></line>' +
              '<line x1="0" y1="' + padTop + '" x2="' + w + '" y2="' + padTop + '" stroke="rgba(255,255,255,0.05)" stroke-width="1"></line>';
    if (n > 1) out += '<polygon points="' + pts.join(' ') + ' ' + (w - padX) + ',' + (h - 2) + ' ' + padX + ',' + (h - 2) + '" fill="' + colorHex + '" fill-opacity="0.16"></polygon>';
    out += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + colorHex + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"></polyline>';
    var lastX = n === 1 ? w / 2 : (w - padX);
    var lastY = h - padBot - ((samples[n - 1] - mn) / span) * (h - padTop - padBot);
    out += '<circle cx="' + lastX.toFixed(1) + '" cy="' + lastY.toFixed(1) + '" r="4.5" fill="' + colorHex + '"></circle>';
    return '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + out + '</svg>';
  }
  function openChart(key) {
    var d = ensureDash();
    d.chart = { key: String(key || '') };
    renderChartOverlay();
  }
  function closeChart() {
    var d = ensureDash();
    d.chart = null;
    renderChartOverlay();
  }
  function renderChartOverlay() {
    var el = $('chart-overlay');
    if (!el) return;
    var d = ensureDash();
    if (!d.chart) { el.className = 'chart-overlay hidden'; el.innerHTML = ''; return; }
    var key = String(d.chart.key || '');
    var up = key.toUpperCase();
    var list = dataMetrics(state.live.row);
    var m = null;
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].s || '').trim().toUpperCase() === up) { if (!m) m = list[i]; }
    }
    var tab = activeTab();
    var samples = histFor(key);
    var unit = (m && m.u !== undefined && m.u !== null) ? String(m.u) : '';
    var styleNow = tabStyle(tab, key);
    var lineHex = (styleNow === 'SPARK' || styleNow === 'BIG') ? COL.violet : COL.cyan;
    var h = '<div class="chart-card">';
    h += '<div class="chart-head"><div class="chart-title"><div class="chart-short">' + esc(m ? (m.s || key) : key.toUpperCase()) + '</div>' +
         '<div class="chart-long">' + esc(m ? (m.l || '') : 'Not in the latest snapshot yet') + '</div></div>' +
         '<div class="chart-now"><span class="chart-now-val">' + (m ? metricValueText(m) : '—') + '</span>' +
         (unit ? '<span class="chart-now-unit">' + esc(unit) + '</span>' : '') + '</div></div>';
    h += '<div class="chart-box">' + chartSvg(samples, lineHex) + '</div>';
    var n = samples.length, mn = null, mx = null, sum = 0;
    for (var s = 0; s < n; s++) {
      if (mn === null || samples[s] < mn) mn = samples[s];
      if (mx === null || samples[s] > mx) mx = samples[s];
      sum += samples[s];
    }
    var avg = n ? sum / n : null;
    var range = (n && mn !== null) ? (mx - mn) : null;
    var last = n ? samples[n - 1] : null;
    h += '<div class="chart-stats">' +
      chartStat('MIN', fmtStatNum(mn), unit) + chartStat('AVG', fmtStatNum(avg), unit) +
      chartStat('MAX', fmtStatNum(mx), unit) + chartStat('RANGE', fmtStatNum(range), unit) + '</div>';
    var winSec = n > 1 ? Math.round((n - 1) * POLL_LIVE_MS / 1000) : 0;
    h += '<div class="chart-meta">' + n + ' SAMPLE' + (n === 1 ? '' : 'S') + ' · LAST ' + (last !== null ? fmtStatNum(last) + ' ' + esc(unit) : '--') +
         ' · ~' + winSec + ' s WINDOW AT ' + (POLL_LIVE_MS / 1000) + ' s REFRESH · UP TO ' + HIST_MAX + ' SAMPLES, KEPT IN THIS TAB ONLY</div>';
    var autoAll = isAllName(tab) && !(tab.keys && tab.keys.length);
    h += '<div class="chart-btns">';
    if (tabShowsKey(tab, key) && m) {
      h += '<button class="btn btn-sm btn-green" data-act="chart-style" data-key="' + esc(m.s || key) + '">TILE STYLE: ' + esc(styleNow) + ' ›</button>';
    }
    if (m && !autoAll && !isAllName(tab)) {
      if (tabHasKey(tab, key)) {
        h += '<button class="btn btn-sm" data-act="chart-up" data-key="' + esc(m.s || key) + '">▲ UP</button>' +
             '<button class="btn btn-sm" data-act="chart-down" data-key="' + esc(m.s || key) + '">▼ DOWN</button>' +
             '<button class="btn btn-sm btn-red" data-act="chart-remove" data-key="' + esc(m.s || key) + '">✕ REMOVE</button>';
      } else {
        h += '<button class="btn btn-sm btn-cyan" data-act="chart-add" data-key="' + esc(m.s || key) + '">＋ ADD TO ' + esc(String(tab.name).toUpperCase()) + '</button>';
      }
    }
    h += '<button class="btn btn-sm" data-act="chart-close">CLOSE</button></div>';
    h += '<div class="chart-note">' + (autoAll
      ? 'The All dashboard lists every live signal automatically. Tap TILE STYLE to turn it into an editable list and change how this signal is drawn.'
      : 'Editing dashboard <b>' + esc(tab.name) + '</b> (saved in this browser only). TILE STYLE cycles AUTO / ARC / BAR / CARD / SPARK / BIG.') + '</div>';
    h += '</div>';
    el.className = 'chart-overlay';
    el.innerHTML = h;
  }

  // ---------- DASH tab chrome + body ----------
  function dashEditHtml(tab) {
    var d = ensureDash();
    var autoAll = isAllName(tab) && !(tab.keys && tab.keys.length);
    var h = '<div class="dash-edit">';
    if (autoAll) {
      h += '<div class="note" style="margin-top:0;">The <b>All</b> dashboard lists every live signal automatically. To reorder, restyle or remove signals, pick another dashboard or create a new one below. ' +
           'Applying a tile style to All turns it into an editable list.</div>';
    }
    h += '<div class="dash-edit-btns">' +
         '<div class="field" style="min-width:230px;flex:1 1 230px;"><label>DASHBOARD NAME</label><input id="dash-name" class="input" maxlength="24" autocomplete="off" spellcheck="false" value="' + esc(tab.name) + '"></div>' +
         '<button class="btn btn-sm btn-amber" data-act="dash-rename">RENAME</button>' +
         '<button class="btn btn-sm btn-green" data-act="dash-new">＋ NEW TAB</button>' +
         '<button class="btn btn-sm" data-act="dash-dup">DUPLICATE</button>' +
         '<button class="btn btn-sm btn-red" data-act="dash-del">DELETE TAB</button>' +
         '<button class="btn btn-sm" data-act="dash-reset">RESET TAB</button>' +
         '<button class="btn btn-sm btn-red" data-act="dash-resetall">RESET ALL</button></div>';
    h += '<div class="note" style="margin:10px 0 0;">Tap a tile to open its signal chart. On each tile: <b>STYLE</b> cycles AUTO / ARC / BAR / CARD / SPARK / BIG, <b>▲ ▼</b> reorder, <b>✕</b> removes. ' +
         'NEW TAB uses the name in the box above (or CUSTOM when it is empty).</div>';
    if (!autoAll) {
      h += '<div class="row wrap" style="margin-top:12px;"><button class="btn btn-sm ' + (d.addOpen ? 'btn-amber' : 'btn-cyan') + '" data-act="dash-add-toggle">' +
           (d.addOpen ? 'CLOSE SIGNAL LIST' : '＋ ADD SIGNAL') + '</button></div>';
      if (d.addOpen) {
        h += '<div style="margin-top:10px;"><input id="dash-add-q" class="input" type="search" autocomplete="off" spellcheck="false" placeholder="Search signals to add — e.g. SOC, temp, RPM, DCDC" value="' + esc(d.addQ || '') + '"></div>' +
             '<div id="dash-add-list" class="dash-add-list"></div>';
      }
    }
    h += '</div>';
    return h;
  }
  function renderDashChrome() {
    var el = $('dash-chrome');
    if (!el) return;
    var d = ensureDash();
    var tab = activeTab();
    var h = '<div class="card dash-tools">';
    h += '<div class="dash-row"><span class="dash-row-label">SCREENS</span>';
    for (var s = 0; s < DASH_SCREENS.length; s++) {
      var sc = DASH_SCREENS[s];
      h += '<button class="dash-pill dp-screen' + (d.screen === sc.id ? ' active' : '') + '" data-act="dash-screen" data-screen="' + sc.id + '">' + esc(sc.label) + '</button>';
    }
    h += '<button class="dash-pill' + (!d.screen ? ' active' : '') + '" data-act="dash-screen" data-screen="">DASHBOARDS</button></div>';
    h += '<div class="dash-row"><span class="dash-row-label">DASH</span>';
    for (var i = 0; i < d.tabs.length; i++) {
      h += '<button class="dash-pill' + (i === d.active && !d.screen ? ' active' : '') + '" data-act="dash-tab" data-idx="' + i + '">' +
           esc(String(d.tabs[i].name).toUpperCase()) + '</button>';
    }
    h += '</div>';
    h += '<div class="dash-row"><span class="dash-row-label">GAUGE</span>' +
         '<button class="dash-pill" data-act="dash-gauge">AUTO = ' + esc(d.gauge) + ' ›</button>' +
         '<button class="dash-pill dp-edit' + (d.edit ? ' active' : '') + '" data-act="dash-edit">EDIT: ' + (d.edit ? 'ON' : 'OFF') + '</button>' +
         '<span class="dash-hint">' + (d.edit ? 'Tap a tile to open its signal chart.' : 'Tap any tile for its signal chart. Layouts are saved in this browser only.') + '</span></div>';
    if (d.edit) h += dashEditHtml(tab);
    h += '</div>';
    el.innerHTML = h;
    renderDashAddList();
  }
  function renderDashAddList() {
    var box = $('dash-add-list');
    if (!box) return;
    var d = ensureDash();
    var tab = activeTab();
    var token = String(d.addQ || '').trim().toLowerCase();
    var list = dataMetrics(state.live.row);
    var seen = {}, html = '', count = 0, total = 0;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var key = String(m.s || '').trim();
      if (!key) continue;
      var up = key.toUpperCase();
      if (seen[up]) continue;
      seen[up] = true;
      if (tabNeedsMaterialize(tab) || tabHasKey(tab, key)) continue;
      var hay = (key + ' ' + String(m.l || '')).toLowerCase();
      if (token && hay.indexOf(token) < 0) continue;
      total++;
      if (count >= 80) continue;
      count++;
      html += '<button class="dash-add-item" data-act="dash-add" data-key="' + esc(key) + '"><b>' + esc(key.toUpperCase()) + '</b><span>' + esc(m.l || '') + '</span></button>';
    }
    if (!html) {
      box.innerHTML = '<div class="muted small" style="padding:6px 2px;">' + (token ? 'No signals match that search.' : 'Every relayed signal is already on this dashboard.') + '</div>';
    } else {
      box.innerHTML = html + (total > count ? '<div class="muted small" style="padding:6px 2px;">' + (total - count) + ' more — type to narrow the list.</div>' : '');
    }
  }
  function updateDashView() {
    var row = state.live.row;
    var strip = $('dash-strip');
    if (strip) {
      var st = statusOf(row);
      strip.className = 'live-strip ' + st.cls;
      var txt = $('dash-status-text');
      if (txt) txt.textContent = st.text;
      var age = $('dash-status-age');
      if (age) age.textContent = row ? ('updated ' + ago(row.updated_at)) : '';
    }
    var body = $('dash-body');
    if (!body) return;
    var d = ensureDash();
    var list = dataMetrics(row);
    var html;
    if (d.screen === 'power') html = powerScreenHtml(list, row);
    else if (d.screen === '12v') html = twelveScreenHtml(list, row);
    else if (d.screen === 'cac') html = cacScreenHtml(list, row);
    else if (d.screen === 'capacity') html = capacityScreenHtml(list, row);
    else html = buildTabHtml(activeTab(), list, row);
    if (html !== d._bodyHtml) { body.innerHTML = html; d._bodyHtml = html; }
  }
  function renderDash() {
    var root = $('dash-root');
    if (!root) return;
    var d = ensureDash();
    if (!signedIn()) {
      d.built = false; d._bodyHtml = '';
      root.innerHTML = '<div class="card"><h2>Dashboards · web 3.0 screens</h2><div class="note warn">Sign in on the <b>LIVE</b> tab first (same Sarge forum account as the phone app). ' +
        'Editable dashboards, tile styles, the Power / 12V / CAC / Capacity screens and signal charts all read the live relay — read-only, nothing writes to the car.</div></div>';
      return;
    }
    if (!d.built) {
      root.innerHTML = '<div class="live-strip" id="dash-strip"><span class="dot"></span><span id="dash-status-text"></span><span class="age" id="dash-status-age"></span></div>' +
        '<div id="dash-chrome"></div><div id="dash-body"></div>' +
        '<div class="note">Web 3.0 screens mirror the phone app\'s dashboards and read-only analysis screens from the relayed snapshot. ' +
        'Layouts and styles are remembered in this browser only; the 0-60 timer and trip log stay on the phone.</div>';
      d.built = true;
      d._bodyHtml = '';
      renderDashChrome();
    }
    updateDashView();
  }

  // ---------- dashboard editing (same rules as the phone's dashboard manager) ----------
  function liveMetricMap() { return metricMap(dataMetrics(state.live.row)); }
  function refreshDash(structure) {
    saveDashPrefs();
    if (structure) renderDashChrome();
    updateDashView();
    renderChartOverlay();
  }
  function ensureMaterialized() {
    var tab = activeTab();
    if (tabNeedsMaterialize(tab)) {
      if (!materializeTab(tab, liveMetricMap())) {
        window.alert('No live signals yet — wait for the phone to share a snapshot.');
        return false;
      }
    }
    return true;
  }
  function cycleStyle(key) {
    var tab = activeTab();
    if (tabNeedsMaterialize(tab) && !materializeTab(tab, liveMetricMap())) {
      window.alert('No live signals yet — wait for the phone to share a snapshot.');
      return false;
    }
    var cur = tabStyle(tab, key);
    var next = TILE_STYLES[(TILE_STYLES.indexOf(cur) + 1) % TILE_STYLES.length];
    setTabStyle(tab, key, next);
    saveDashPrefs();
    return true;
  }
  function findKeyIndex(tab, key) {
    var up = String(key).toUpperCase();
    var keys = (tab && tab.keys) || [];
    for (var i = 0; i < keys.length; i++) if (String(keys[i]).toUpperCase() === up) return i;
    return -1;
  }
  function moveKey(key, delta) {
    if (!ensureMaterialized()) return false;
    var tab = activeTab();
    var keys = tab.keys || [];
    var from = findKeyIndex(tab, key);
    var to = from + delta;
    if (from < 0 || to < 0 || to >= keys.length) return false;
    var item = keys.splice(from, 1)[0];
    keys.splice(to, 0, item);
    saveDashPrefs();
    return true;
  }
  function removeKey(key) {
    if (!ensureMaterialized()) return false;
    var tab = activeTab();
    var before = (tab.keys || []).length;
    tab.keys = (tab.keys || []).filter(function (k) { return String(k).toUpperCase() !== String(key).toUpperCase(); });
    setTabStyle(tab, key, 'AUTO');
    saveDashPrefs();
    return tab.keys.length !== before;
  }
  function addKey(key) {
    var tab = activeTab();
    if (!key) return false;
    if (isAllName(tab) && tabNeedsMaterialize(tab)) return false;
    if (!tab.keys) tab.keys = [];
    if (tabHasKey(tab, key)) return false;
    tab.keys.push(String(key));
    saveDashPrefs();
    return true;
  }
  function tabNameTaken(name) {
    var d = ensureDash(), lo = String(name).toLowerCase();
    for (var i = 0; i < d.tabs.length; i++) if (d.tabs[i].name.toLowerCase() === lo) return true;
    return false;
  }
  function addTab(name) {
    var d = ensureDash();
    var base = cleanTabName(name) || 'CUSTOM';
    var unique = base, n = 2;
    while (tabNameTaken(unique)) { unique = cleanTabName(base + ' ' + n) || ('CUSTOM ' + n); n++; }
    d.tabs.push({ name: unique, keys: [], styles: {} });
    d.active = d.tabs.length - 1;
    d.screen = ''; d.addOpen = false; d.addQ = '';
  }
  function renameTab(name) {
    var tab = activeTab();
    var clean = cleanTabName(name);
    if (!clean) { window.alert('Enter a dashboard name first.'); return; }
    if (clean.toLowerCase() === tab.name.toLowerCase()) return;
    if (tabNeedsMaterialize(tab)) materializeTab(tab, liveMetricMap());
    if (tabNameTaken(clean)) { window.alert('A dashboard named "' + clean + '" already exists.'); return; }
    tab.name = clean;
  }
  function duplicateTab() {
    var d = ensureDash();
    var tab = activeTab();
    var base = cleanTabName(tab.name + ' Copy') || 'COPY';
    var unique = base, n = 2;
    while (tabNameTaken(unique)) { unique = cleanTabName(tab.name + ' Copy ' + n); n++; }
    var copy = { name: unique, keys: [], styles: {} };
    var srcKeys = (tab.keys && tab.keys.length) ? tab.keys : (isAllName(tab) ? mapKeys(liveMetricMap()) : []);
    copy.keys = srcKeys.slice();
    var styles = tab.styles || {};
    var names = Object.keys(styles);
    for (var i = 0; i < names.length; i++) copy.styles[names[i]] = styles[names[i]];
    d.tabs.push(copy);
    d.active = d.tabs.length - 1;
    d.screen = ''; d.addOpen = false; d.addQ = '';
  }
  function deleteTab() {
    var d = ensureDash();
    if (d.tabs.length <= 1) { window.alert('The last dashboard cannot be deleted.'); return; }
    d.tabs.splice(d.active, 1);
    if (d.active >= d.tabs.length) d.active = d.tabs.length - 1;
    d.screen = ''; d.addOpen = false; d.addQ = '';
  }
  function resetTab() {
    var d = ensureDash();
    var tab = activeTab();
    var tpl = templateFor(tab.name);
    tab.keys = tpl ? tpl.keys.slice() : [];
    tab.styles = {};
    d.addOpen = false; d.addQ = '';
  }
  function resetAllTabs() {
    var d = ensureDash();
    d.tabs = freshDashTabs();
    d.active = 0;
    for (var i = 0; i < d.tabs.length; i++) if (d.tabs[i].name.toLowerCase() === 'dash') d.active = i;
    d.screen = ''; d.addOpen = false; d.addQ = '';
  }

  // ---------- CELLS tab: horizontal per-brick (cell-group) voltages ----------
  function cellPad3(n) {
    var s = String(n);
    while (s.length < 3) s = '0' + s;
    return s;
  }
  function cellGroupData(row, list) {
    var ex = row ? dataExtras(row) : null;
    var arr = ex && Array.isArray(ex.bricks) ? ex.bricks : null;
    var valid = [];
    if (arr) {
      for (var i = 0; i < arr.length; i++) {
        if (isNum(arr[i]) && Number(arr[i]) >= 2.0 && Number(arr[i]) <= 4.6) valid.push({ i: i, v: Number(arr[i]) });
      }
    }
    var topMin = (row && isNum(row.brick_min_v) && row.brick_min_v >= 2.0 && row.brick_min_v <= 4.6) ? Number(row.brick_min_v) : mv(list, 'BRICK V MIN', 'VOLTAGE');
    var topMax = (row && isNum(row.brick_max_v) && row.brick_max_v >= 2.0 && row.brick_max_v <= 4.6) ? Number(row.brick_max_v) : mv(list, 'BRICK V MAX', 'VOLTAGE');
    var minV = null, maxV = null, minI = -1, maxI = -1, avgV = null, sum = 0;
    if (valid.length) {
      minV = valid[0].v; maxV = valid[0].v;
      for (var j = 0; j < valid.length; j++) {
        sum += valid[j].v;
        if (valid[j].v < minV) minV = valid[j].v;
        if (valid[j].v > maxV) maxV = valid[j].v;
      }
      avgV = sum / valid.length;
      for (var k = 0; k < valid.length; k++) {
        if (minI < 0 && valid[k].v === minV) minI = valid[k].i;
        if (valid[k].v === maxV) maxI = valid[k].i;
      }
    } else {
      minV = topMin; maxV = topMax;
    }
    var lo = null, hi = null;
    if (minV !== null && maxV !== null) {
      lo = minV - 0.03; hi = maxV + 0.03;
      if (hi - lo < 0.12) { var mid = (lo + hi) / 2; lo = mid - 0.06; hi = mid + 0.06; }
    }
    return {
      arr: arr || [], total: arr ? arr.length : 0, validCount: valid.length,
      minV: minV, maxV: maxV, minI: minI, maxI: maxI, avgV: avgV, lo: lo, hi: hi,
      spreadMv: (minV !== null && maxV !== null) ? (maxV - minV) * 1000 : null
    };
  }
  function cellsLegendHtml(d) {
    var scaleTxt = (d.spreadMv !== null)
      ? 'Bars scaled to ' + fmt(d.lo, 3) + ' – ' + fmt(d.hi, 3) + ' V (zoomed so small differences show)'
      : 'Waiting for brick voltage frames';
    return '<div class="cells-legend">' +
      '<span class="lg"><i class="cell-dot dot-min"></i>LOWEST</span>' +
      '<span class="lg"><i class="cell-dot dot-max"></i>HIGHEST</span>' +
      '<span class="lg"><i class="cell-dot dot-ok"></i>NORMAL</span>' +
      '<span class="lg"><i class="cell-dot dot-none"></i>NOT REPORTED</span>' +
      '<span class="cells-scale">' + esc(scaleTxt) + '</span></div>';
  }
  function cellsGridHtml(d) {
    if (!d || !d.total) return '';
    var h = '<div class="cells-grid">';
    for (var b = 0; b < d.total; b++) {
      var raw = d.arr[b];
      var ok = isNum(raw) && Number(raw) >= 2.0 && Number(raw) <= 4.6;
      var cls = 'cell-row ';
      var w = 0, deltaTxt = '', valTxt = '—', unitTxt = '';
      if (ok) {
        var v = Number(raw);
        cls += (b === d.minI ? 'cell-min' : (b === d.maxI ? 'cell-max' : 'cell-ok'));
        var frac = (d.hi > d.lo) ? (v - d.lo) / (d.hi - d.lo) : 0.5;
        w = Math.max(3, Math.min(100, frac * 100));
        valTxt = fmt(v, 3);
        unitTxt = 'V';
        if (d.avgV !== null) {
          var dv = (v - d.avgV) * 1000;
          var dvR = Math.round(dv * 10) / 10;
          deltaTxt = (dvR > 0 ? '+' : '') + (Math.abs(dvR) < 0.05 ? '0' : fmt(dvR, Math.abs(dvR) < 10 ? 1 : 0)) + ' mV';
        }
      } else {
        cls += 'cell-none';
      }
      h += '<div class="' + cls + '">' +
           '<span class="cell-idx">#' + cellPad3(b + 1) + '</span>' +
           '<div class="cell-track"><div class="cell-fill" style="width:' + w.toFixed(1) + '%;"></div></div>' +
           '<span class="cell-val">' + valTxt + (unitTxt ? '<span class="u">' + unitTxt + '</span>' : '') + '</span>' +
           '<span class="cell-delta">' + deltaTxt + '</span></div>';
    }
    h += '</div>';
    return h;
  }
  function cellsScreenHtml(row, list) {
    var st = statusOf(row);
    var h = '<div class="live-strip ' + st.cls + '"><span class="dot"></span><span>' + esc(st.text) + '</span>';
    if (row) h += '<span class="age">updated ' + esc(ago(row.updated_at)) + '</span>';
    h += '</div>';
    if (st.sub) h += '<div class="note">' + esc(st.sub) + '</div>';
    h += '<div class="card"><div class="screen-head"><h2>CELL GROUPS <span class="sub">per-brick voltages · horizontal bars · live</span></h2></div>' +
         '<div class="muted small">Read-only live view built from the phone relay · refreshes every ' + (POLL_LIVE_MS / 1000) + ' s · nothing here writes to the car.</div></div>';
    if (!row) {
      return h + '<div class="card"><div class="muted">No snapshot from the phone yet. The cell bars fill in as soon as the phone shares live data. ' +
        'Open Sarge Tesla Pro on the phone, sign in to the Forum, then Options → CAR SCREEN (WEB) → Share live to web.</div></div>';
    }
    var d = cellGroupData(row, list);
    var packV = isNum(row.pack_voltage_v) ? Number(row.pack_voltage_v) : mv(list, 'BATT V', 'VOLTAGE');
    var soc = isNum(row.soc) ? Number(row.soc) : mv(list, 'SOC', 'PERCENT');
    var tMin = isNum(row.cell_temp_min_c) ? Number(row.cell_temp_min_c) : mv(list, 'TEMP MIN', 'TEMP');
    var tMax = isNum(row.cell_temp_max_c) ? Number(row.cell_temp_max_c) : mv(list, 'TEMP MAX', 'TEMP');
    var lowLabel = d.minI >= 0 ? 'Lowest brick #' + cellPad3(d.minI + 1) : 'Lowest brick';
    var highLabel = d.maxI >= 0 ? 'Highest brick #' + cellPad3(d.maxI + 1) : 'Highest brick';
    h += statRow([
      hStat('Pack voltage', fopt(packV, 1), 'V', 'c-cyan'),
      hStat('Average brick', fopt(d.avgV, 3), 'V', 'c-cyan'),
      hStat('Brick spread', fopt(d.spreadMv, 0), 'mV', 'c-amber')
    ]);
    h += statRow([
      hStat(lowLabel, fopt(d.minV, 3), 'V', 'c-amber'),
      hStat(highLabel, fopt(d.maxV, 3), 'V', 'c-green'),
      hStat('Bricks reported', d.total ? (d.validCount + ' / ' + d.total) : '--', '', 'c-violet')
    ]);
    h += statRow([
      hStat('State of charge', fopt(soc, 1), '%', 'c-amber'),
      hStat('Cell temp min', fopt(tMin, 1), '°C', 'c-cyan'),
      hStat('Cell temp max', fopt(tMax, 1), '°C', 'c-amber')
    ]);
    h += '<div class="card cells-card">' +
         '<div class="tool-section c-cyan" style="margin-top:2px;">PER-BRICK VOLTAGE  //  ' +
         (d.total ? (d.validCount + ' OF ' + d.total + ' BRICKS') : 'NO BRICK FRAMES YET') + '</div>';
    if (d.validCount) {
      h += cellsLegendHtml(d) + cellsGridHtml(d);
      h += '<div class="tool-note">Each bar is one cell group (brick). Amber = lowest brick, green = highest brick, cyan = normal. The right-hand number is the offset from the average brick in millivolts (mV).</div>';
    } else if (d.minV !== null || d.maxV !== null) {
      h += '<div class="tool-note">Only the pack-level brick minimum / maximum is in this snapshot (' +
           fopt(d.minV, 3, 'V') + ' – ' + fopt(d.maxV, 3, 'V') + '). Per-brick bars appear when the phone reports the brick voltage frames.</div>';
    } else {
      h += '<div class="tool-note">No usable cell-group voltages in the last snapshot yet. Connect OBD and wait for the brick voltage frames.</div>';
    }
    h += '</div>';
    return h;
  }
  function renderCells() {
    var root = $('cells-root');
    if (!root) return;
    if (!signedIn()) {
      root.innerHTML = '<div class="card"><h2>Cell groups <span class="sub">per-brick voltages</span></h2>' +
        '<div class="note warn">Sign in on the <b>LIVE</b> tab first (same Sarge forum account as the phone app). ' +
        'This tab then shows every brick voltage as a large horizontal bar.</div></div>';
      return;
    }
    root.innerHTML = cellsScreenHtml(state.live.row, dataMetrics(state.live.row));
  }
  // Horizontal replacement for the old vertical DATA-tab brick chart.
  function bricksHtml(row) {
    var list = row ? dataMetrics(row) : [];
    var d = cellGroupData(row, list);
    var sub = d.total ? (d.validCount + ' of ' + d.total + ' groups reported') : 'min / max only';
    var h = '<div class="card cells-card"><div class="row spread wrap">' +
      '<h2 style="margin:0 0 4px;">Cell groups <span class="sub">' + esc(sub) + '</span></h2>' +
      '<button class="btn btn-sm btn-cyan" data-act="gotab" data-tab="cells">OPEN CELLS TAB →</button></div>';
    if (!d.total && d.minV === null && d.maxV === null) {
      return h + '<div class="muted">No usable cell-group voltages in the last snapshot yet.</div></div>';
    }
    if (d.validCount) {
      h += cellsLegendHtml(d) + cellsGridHtml(d);
    } else {
      h += '<div class="muted">' + esc(fopt(d.minV, 3, 'V') + ' – ' + fopt(d.maxV, 3, 'V') + ' · show the CELLS tab for the dedicated large view.') + '</div>';
    }
    h += '<div class="brick-legend" style="margin-top:6px;"><span>min <b>' + fmt(d.minV, 3) + ' V</b>' +
         (d.minI >= 0 ? ' · brick ' + cellPad3(d.minI + 1) : '') + '</span>' +
         '<span>max <b>' + fmt(d.maxV, 3) + ' V</b>' +
         (d.maxI >= 0 ? ' · brick ' + cellPad3(d.maxI + 1) : '') + '</span>' +
         '<span>spread <b>' + fmt(d.spreadMv, 0) + ' mV</b></span></div>';
    h += '</div>';
    return h;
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
    else if (act === 'dash-tab') {
      var dtab = ensureDash();
      var ti = parseInt(el.getAttribute('data-idx'), 10);
      if (ti >= 0 && ti < dtab.tabs.length) {
        dtab.active = ti; dtab.screen = ''; dtab.addOpen = false; dtab.addQ = '';
        saveDashPrefs(); renderDashChrome(); updateDashView();
      }
    }
    else if (act === 'dash-screen') {
      var dsc = ensureDash();
      dsc.screen = el.getAttribute('data-screen') || '';
      dsc.addOpen = false; dsc.addQ = '';
      renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-edit') {
      var ded = ensureDash();
      ded.edit = !ded.edit;
      if (!ded.edit) { ded.addOpen = false; ded.addQ = ''; }
      renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-gauge') {
      var dgg = ensureDash();
      dgg.gauge = GAUGE_STYLES[(GAUGE_STYLES.indexOf(dgg.gauge) + 1) % GAUGE_STYLES.length];
      saveDashPrefs(); renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-add-toggle') {
      var dat = ensureDash();
      dat.addOpen = !dat.addOpen; dat.addQ = '';
      renderDashChrome();
    }
    else if (act === 'dash-new') {
      var inpNew = $('dash-name');
      addTab(inpNew ? inpNew.value : '');
      saveDashPrefs(); renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-rename') {
      var inpRen = $('dash-name');
      renameTab(inpRen ? inpRen.value : '');
      saveDashPrefs(); renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-dup') {
      duplicateTab(); saveDashPrefs(); renderDashChrome(); updateDashView();
    }
    else if (act === 'dash-del') {
      var dbDel = ensureDash();
      if (window.confirm('Delete dashboard "' + activeTab().name + '"? This cannot be undone (RESET ALL brings back the built-in ones).')) {
        deleteTab(); saveDashPrefs(); renderDashChrome(); updateDashView();
      }
    }
    else if (act === 'dash-reset') {
      if (window.confirm('Reset dashboard "' + activeTab().name + '" to its built-in layout?')) {
        resetTab(); saveDashPrefs(); renderDashChrome(); updateDashView();
      }
    }
    else if (act === 'dash-resetall') {
      if (window.confirm('Reset every dashboard to the built-in layouts? Custom dashboards and tile styles will be removed.')) {
        resetAllTabs(); saveDashPrefs(); renderDashChrome(); updateDashView();
      }
    }
    else if (act === 'dash-add') {
      addKey(el.getAttribute('data-key') || '');
      renderDashAddList(); updateDashView();
    }
    else if (act === 'chart') {
      openChart(el.getAttribute('data-key') || '');
    }
    else if (act === 'chart-close') { closeChart(); }
    else if (act === 'chart-style') {
      if (cycleStyle(el.getAttribute('data-key') || '')) { renderDashChrome(); updateDashView(); renderChartOverlay(); }
    }
    else if (act === 'chart-up') {
      if (moveKey(el.getAttribute('data-key') || '', -1)) { updateDashView(); renderChartOverlay(); }
    }
    else if (act === 'chart-down') {
      if (moveKey(el.getAttribute('data-key') || '', 1)) { updateDashView(); renderChartOverlay(); }
    }
    else if (act === 'chart-remove') {
      removeKey(el.getAttribute('data-key') || '');
      renderDashAddList(); updateDashView(); renderChartOverlay();
    }
    else if (act === 'chart-add') {
      addKey(el.getAttribute('data-key') || '');
      renderDashAddList(); updateDashView(); renderChartOverlay();
    }
    else if (act === 'tstyle') {
      if (cycleStyle(el.getAttribute('data-key') || '')) { updateDashView(); }
    }
    else if (act === 'tup') {
      if (moveKey(el.getAttribute('data-key') || '', -1)) { updateDashView(); }
    }
    else if (act === 'tdown') {
      if (moveKey(el.getAttribute('data-key') || '', 1)) { updateDashView(); }
    }
    else if (act === 'tremove') {
      removeKey(el.getAttribute('data-key') || '');
      renderDashAddList(); updateDashView();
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
    if (ev.target && ev.target.id === 'chart-overlay') { closeChart(); return; }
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
    } else if (ev.target && ev.target.id === 'dash-add-q') {
      ensureDash().addQ = ev.target.value || '';
      renderDashAddList();
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    var id = ev.target && ev.target.id;
    if (id === 'su-password' || id === 'su-email' || id === 'su-key' || id === 'su-url') {
      ev.preventDefault(); doSignIn();
    } else if (id === 'dtc-q') {
      ev.preventDefault();
    } else if (id === 'dash-add-q') {
      ev.preventDefault();
    } else if (id === 'dash-name') {
      ev.preventDefault();
      var rn = document.querySelector('[data-act="dash-rename"]');
      if (rn) rn.click();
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
