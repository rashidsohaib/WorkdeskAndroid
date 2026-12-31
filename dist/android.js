/* WorkDesk Android - Design by Rashid 1.2.1 — phone UI glue: accounts, Google Calendar/Contacts, calendar invites, avatars, previews, toolbar settings. */
(function () {
  var B = window.AndroidBridge; if (!B) return;
  try { localStorage.setItem('maildesk-folder-collapsed', '1'); } catch (e) {}
  document.addEventListener('DOMContentLoaded', init);
  var $ = function (id) { return document.getElementById(id); };
  var J = function (s) { try { return JSON.parse(s); } catch (e) { return null; } };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
  var LS = { get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  var toast = function (m, err) { if (window.wdToast) window.wdToast(m, { error: !!err }); else alert(m); };
  var ICON_CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  var ICON_CON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="3.6"/><path d="M4.5 20c.8-3.8 3.8-5.6 7.5-5.6s6.7 1.8 7.5 5.6"/></svg>';
  var panels = {};
  var S = function () { return window.wdState || { prefs: {}, account: '', aliases: [], folders: [] }; };

  function mk(tag, cls, html, attrs) { var e = document.createElement(tag); if (cls) e.className = cls; e.innerHTML = html || ''; for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var ymd = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var hm = function (d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

  /* =============================================================== init */
  function init() {
    document.body.classList.add('android', 'native-window');
    var bar = $('spacebar'), labels = { mailSpace: 'Mail', settingsBtn: 'Settings', railToggle: 'Folders' };
    Object.keys(labels).forEach(function (id) { var b = $(id); if (b) b.setAttribute('data-label', labels[id]); });
    var cal = mk('button', 'spaceitem', ICON_CAL, { id: 'calSpace', 'data-label': 'Calendar', 'aria-label': 'Calendar' });
    var con = mk('button', 'spaceitem', ICON_CON, { id: 'contSpace', 'data-label': 'Contacts', 'aria-label': 'Contacts' });
    bar.insertBefore(cal, $('settingsBtn')); bar.insertBefore(con, $('settingsBtn'));
    var scrim = mk('div', 'scrim', '', {}); $('app').after(scrim); scrim.onclick = closeDrawer;
    ['mailSpace', 'settingsBtn'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', hidePanels, true); });
    $('folders').addEventListener('click', function () { setTimeout(closeDrawer, 30); hidePanels(); });
    $('composeBtn').addEventListener('click', function () { setTimeout(closeDrawer, 30); hidePanels(); });
    $('railToggle').addEventListener('click', function () { hidePanels(); setTimeout(drawAcctBar, 50); });
    cal.onclick = function () { openPanel('cal'); };
    con.onclick = function () { openPanel('con'); };
    var fb = mk('button', '', '✎ Compose', { id: 'wdCompose' }); document.body.appendChild(fb);
    fb.onclick = function () { $('composeBtn').click(); };
    setInterval(function () { var on = $('mailView').classList.contains('active') && !document.querySelector('.wdpanel.show'); fb.classList.toggle('show', on); var wt = $('wdTitle'); if (wt) wt.style.visibility = $('mailView').classList.contains('active') && !document.querySelector('.wdpanel.show') ? '' : 'hidden'; }, 250);
    var sects = document.querySelectorAll('#sidebar .sect'); for (var i = 0; i < sects.length; i++) if (/bookmark/i.test(sects[i].textContent)) sects[i].style.display = 'none';
    var hdr = document.querySelector('header'), srch = $('searchForm'), ft = $('folderTitle');
    if (hdr && srch && ft) {
      var tt = mk('span', '', ft.textContent, { id: 'wdTitle' }); hdr.insertBefore(tt, srch);
      new MutationObserver(function () { tt.textContent = ft.textContent; }).observe(ft, { childList: true, characterData: true, subtree: true });
    }
    avatarSwipe();
    try { var sw = sessionStorage.getItem('wd_switched'); if (sw) { sessionStorage.removeItem('wd_switched'); setTimeout(function () { try { window.wdToast('Switched to ' + sw); } catch (e) {} }, 1200); } } catch (e) {}
    var hiddenAt = 0;
    window.__resume = function () {
      pushAccts();
      var rb = $('refresh'); if (rb && !rb.disabled && !hiddenAt) { return; }
      if (rb && !rb.disabled && Date.now() - hiddenAt > 45000) rb.click();
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', function () { if (document.hidden) hiddenAt = Date.now(); else window.__resume(); });
    setTimeout(function () {
      pushAccts();
      try { if (B.bgGet && !LS.get('wd_notif_asked', '') && !bgCfg().notifPerm) { LS.set('wd_notif_asked', '1'); B.askNotif(); } } catch (e) {}
    }, 3500);
    setInterval(pushAccts, 120000);
    buildCal(); buildCon();
    // avatar tap selects the row
    $('mailRows').addEventListener('click', function (e) {
      var a = e.target.closest('.avtd'); if (!a) return;
      var cb = a.parentNode.querySelector('.rowcheck'); if (!cb) return;
      e.stopPropagation(); e.preventDefault(); cb.click();
    }, true);
    var obs = new MutationObserver(function () { prune(); }); obs.observe($('settingsView'), { childList: true, subtree: true });
    var wasSet = false; new MutationObserver(function () { var on = $('settingsView').classList.contains('active'); if (on) { if (!wasSet) Array.prototype.forEach.call(document.querySelectorAll('.wdsec'), function (d) { d.open = false; }); drawSettings(); } wasSet = on; }).observe($('settingsView'), { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(labelButtons).observe(document.body, { childList: true, subtree: true });
    labelButtons(); prune(); applyPrefs(); buildSettings(); drawAcctBar();
    var tries = 0, t = setInterval(function () { drawAcctBar(); if (++tries > 20 || (window.wdState && window.wdState.account)) clearInterval(t); }, 400);
    setInterval(function () { var st = window.wdState; if (!st || !st.account) return; var cn = nameOf(st.account) || st.account, an = document.querySelector('#accountBtn .name'), av = $('avatar'); if (an && an.textContent !== cn) an.textContent = cn; if (av && av.textContent !== cn.charAt(0).toUpperCase()) av.textContent = cn.charAt(0).toUpperCase(); }, 1500);
    window.addEventListener('resize', fitAll);
    swipeRows(); pullToRefresh(); pinchZoom();
    (function () {
      var dh = document.querySelector('#docView .dochead'); if (!dh || $('docBack')) return;
      var bb = mk('button', 'iconbtn flat', '\u2190', { id: 'docBack', title: 'Back', type: 'button' });
      bb.style.cssText = 'font-size:22px;line-height:1;flex:none';
      bb.onclick = function () { var x = document.querySelector('#tabs .tab.active .tabclose'); if (x) { x.click(); return; } var m = $('backMail'); if (m) m.click(); else { var t = document.querySelector('#tabs .tab'); if (t) t.click(); } };
      dh.insertBefore(bb, dh.firstChild);
    })();
    window.__back = back;
  }

  /* ====================================================== swipe to archive / delete */
  var swiping = false, swipedAt = 0;
  function swipeRows() {
    var rows = $('mailRows'), wrap = rows.closest('.tablewrap'), hint = mk('div', '', '', { id: 'wdSwHint' }); document.body.appendChild(hint);
    var ARC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/></svg>';
    var DEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
    var tr = null, x0 = 0, y0 = 0, dx = 0, mode = '';
    function done() { hint.style.display = 'none'; }
    rows.addEventListener('touchstart', function (e) {
      tr = e.touches.length === 1 ? e.target.closest('tr[data-key]') : null; mode = ''; dx = 0;
      if (tr) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }
    }, { passive: true });
    rows.addEventListener('touchmove', function (e) {
      if (!tr) return; var t = e.touches[0], mx = t.clientX - x0, my = t.clientY - y0;
      if (!mode) { if (Math.abs(mx) > 14 && Math.abs(mx) > Math.abs(my) * 1.6) { mode = 'h'; swiping = true; tr.classList.add('wdswipe'); } else if (Math.abs(my) > 10) { tr = null; return; } else return; }
      if (e.cancelable) e.preventDefault(); dx = mx; tr.style.transform = 'translateX(' + dx + 'px)';
      var r = tr.getBoundingClientRect(), left = dx < 0, ok = Math.abs(dx) > r.width * 0.35;
      hint.style.display = 'flex'; hint.style.top = r.top + 'px'; hint.style.height = r.height + 'px';
      hint.style.background = left ? (ok ? '#d93025' : '#e8837c') : (ok ? '#188038' : '#7fbf8f');
      hint.style.justifyContent = left ? 'flex-end' : 'flex-start'; hint.style.left = left ? r.right + 'px' : (r.left - dx) + 'px'; hint.style.width = Math.abs(dx) + 'px'; hint.style.overflow = 'hidden';
      hint.innerHTML = left ? '<span style="display:flex;gap:8px;align-items:center;white-space:nowrap">Delete ' + DEL + '</span>' : '<span style="display:flex;gap:8px;align-items:center;white-space:nowrap">' + ARC + ' Archive</span>';
    }, { passive: false });
    function release() {
      if (!tr || mode !== 'h') { tr = null; return; }
      var row = tr, w = row.getBoundingClientRect().width, go = Math.abs(dx) > w * 0.35, left = dx < 0; tr = null; setTimeout(function () { swiping = false; }, 350);
      row.classList.add('wdback'); done();
      if (!go) { swipedAt = Date.now(); row.style.transform = ''; setTimeout(function () { row.classList.remove('wdswipe', 'wdback'); }, 220); return; }
      var rb = $(left ? 'delete' : 'archive'), key = row.dataset.key, cbs = rows.querySelectorAll('input.rowcheck');
      // make this row the only selected one, then press the real button
      for (var i = 0; i < cbs.length; i++) if (cbs[i].checked && cbs[i].dataset.key !== key) cbs[i].click();
      var mine = row.querySelector('input.rowcheck'); if (mine && !mine.checked) mine.click();
      swipedAt = Date.now();
      if (!rb || rb.disabled) {
        if (mine && mine.checked) { swipedAt = 0; mine.click(); swipedAt = Date.now(); }
        row.style.transform = ''; setTimeout(function () { row.classList.remove('wdswipe', 'wdback'); }, 220); toast(left ? 'Cannot delete here' : 'Archive is only available in the Inbox'); return;
      }
      row.style.transform = 'translateX(' + (left ? -w : w) + 'px)';
      setTimeout(function () { rb.click(); }, 180);
    }
    rows.addEventListener('touchend', release, { passive: true }); rows.addEventListener('touchcancel', function () { if (tr) { tr.style.transform = ''; tr.classList.remove('wdswipe'); } tr = null; done(); swiping = false; }, { passive: true });
    rows.addEventListener('click', function (e) { if (Date.now() - swipedAt < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  }

  /* ====================================================== pull to refresh */
  function pullToRefresh() {
    var wrap = document.querySelector('#mailView .tablewrap'); if (!wrap) return;
    ptr(wrap, function (done) {
      var rb = $('refresh'); if (!rb || rb.disabled) { done(); return; }
      rb.click(); var t0 = Date.now(), w = setInterval(function () { if ((!rb.disabled && Date.now() - t0 > 600) || Date.now() - t0 > 30000) { clearInterval(w); done(); } }, 200);
    });
  }
  function ptr(wrap, trigger) {
    var ind = mk('div', '', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/></svg>', { id: 'wdPtr' }); ind.className = 'wdPtr'; ind.removeAttribute('id'); document.body.appendChild(ind);
    var y0 = null, dy = 0, busy = false, TH = 80;
    function place(d) { var r = wrap.getBoundingClientRect(); ind.style.top = (r.top + 6) + 'px'; ind.style.opacity = Math.min(1, d / TH); ind.style.transform = 'translate(-50%,' + Math.min(d, TH) * 0.6 + 'px) rotate(' + (d * 3) + 'deg)'; }
    function reset() { ind.style.opacity = 0; ind.style.transform = 'translate(-50%,-60px)'; ind.classList.remove('spin'); }
    wrap.addEventListener('touchstart', function (e) { y0 = (!busy && wrap.scrollTop <= 0 && e.touches.length === 1) ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
    wrap.addEventListener('touchmove', function (e) {
      if (y0 == null) return; if (swiping) { y0 = null; reset(); return; } dy = e.touches[0].clientY - y0;
      if (dy > 12 && wrap.scrollTop <= 0) { if (e.cancelable) e.preventDefault(); place(dy * 0.5); } else if (dy < -4) { y0 = null; reset(); }
    }, { passive: false });
    function end() {
      if (y0 == null) return; var go = dy * 0.5 >= TH * 0.7; y0 = null;
      if (go) { busy = true; ind.classList.add('spin'); ind.style.opacity = 1; ind.style.transform = 'translate(-50%,' + (TH * 0.6) + 'px)'; trigger(function () { busy = false; reset(); }); } else reset();
    }
    wrap.addEventListener('touchend', end, { passive: true }); wrap.addEventListener('touchcancel', function () { y0 = null; reset(); }, { passive: true });
  }

  /* ====================================================== small helpers */
  function labelButtons() {
    var b = document.querySelectorAll('.btnlabel:not([aria-label]),.msgfoot button:not([aria-label])');
    for (var i = 0; i < b.length; i++) { var t = (b[i].textContent || '').trim(); if (t) { b[i].setAttribute('aria-label', t); b[i].setAttribute('title', t); } }
  }
  function prune() {
    var rows = document.querySelectorAll('#settingsView .settingsrow');
    for (var i = 0; i < rows.length; i++) {
      var t = (rows[i].querySelector('label') || rows[i]).textContent;
      if (/website|bookmark|browser|whatsapp|window|calls \(camera|notepad|notes/i.test(t) || rows[i].querySelector('#settingsEmail') || rows[i].querySelector('#displayName')) rows[i].style.display = 'none';
    }
    var hs = document.querySelectorAll('#settingsView h2');
    for (var j = 0; j < hs.length; j++) if (/^(bookmarks|account)$/i.test(hs[j].textContent.trim())) hs[j].style.display = 'none';
    ['addBookmarkSettings', 'bookmarkSettings'].forEach(function (id) { var e = $(id); if (e) e.style.display = 'none'; });
  }
  function closeDrawer() { var a = $('app'); if (!a.classList.contains('folder-collapsed')) $('railToggle').click(); }
  function hidePanels() { for (var k in panels) panels[k].el.classList.remove('show'); ['calSpace', 'contSpace'].forEach(function (id) { $(id).classList.remove('active'); }); }
  function openPanel(k) {
    closeDrawer(); hidePanels();
    panels[k].el.classList.add('show');
    ['mailSpace', 'settingsBtn'].forEach(function (id) { var b = $(id); if (b) b.classList.remove('active'); });
    $('calSpace').classList.toggle('active', k === 'cal'); $('contSpace').classList.toggle('active', k === 'con');
    panels[k].open();
  }
  function back() {
    var sheet = document.querySelector('.wdsheetback'); if (sheet) { sheet.remove(); return true; }
    if (!$('app').classList.contains('folder-collapsed')) { closeDrawer(); return true; }
    for (var k in panels) if (panels[k].el.classList.contains('show')) { hidePanels(); $('mailSpace').click(); return true; }
    var modal = document.querySelector('.modalback.show'); if (modal) { var c = $('cancelModal'); if (c) c.click(); return true; }
    var dv = $('docView'); if (dv && dv.classList.contains('active')) { var dx = document.querySelector('#tabs .tab.active .tabclose'); if (dx) { dx.click(); return true; } var db = $('docBack'); if (db) { db.click(); return true; } }
    var tries = ['backCompose', 'backSettings', 'backMail'];
    for (var i = 0; i < tries.length; i++) { var b = $(tries[i]), v = b && b.closest('.view'); if (v && v.classList.contains('active')) { b.click(); return true; } }
    return false;
  }
  function sheet(html) {
    var bk = mk('div', 'wdsheetback', '<div class="wdsheet">' + html + '</div>', {});
    bk.addEventListener('click', function (e) { if (e.target === bk) bk.remove(); });
    document.body.appendChild(bk); return bk;
  }
  function panel(title, extraHead) {
    var el = mk('div', 'wdpanel', '<div class="wdp-head"><h2>' + title + '</h2>' + (extraHead || '') + '</div><div class="wdp-body"></div>', {});
    document.body.appendChild(el); return el;
  }
  function need(kind, body, then) {
    if (B.hasPerm(kind)) return true;
    var name = kind === 'calendar' ? 'Google Calendar' : 'Google Contacts';
    body.innerHTML = '<div class="wdp-msg">WorkDesk needs permission to use ' + name + ' on this phone (the Google account you added in Android).<br><button>Allow access</button></div>';
    body.querySelector('button').onclick = function () { window.__perm = function () { then(); }; B.askPerm(kind); };
    return false;
  }

  /* ============================================================ accounts */
  function accounts() {
    var st = S(), l = (st.prefs.accounts || []).slice();
    if (st.account && l.map(function (x) { return x.toLowerCase(); }).indexOf(st.account.toLowerCase()) < 0) l.unshift(st.account);
    return l.filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  }
  function addAccount() {
    closeDrawer(); hidePanels();
    if (!window.wdAccountModal) return;
    window.wdAccountModal();
    setTimeout(function () { var i = document.querySelector('#modalFields input[name=username]'); if (i) { i.value = ''; i.focus(); } var t = $('modalTitle'); if (t) t.textContent = 'Add Gmail account'; }, 60);
  }
  function switchTo(em) {
    var st = S(); if (!em || em.toLowerCase() === (st.account || '').toLowerCase()) return;
    st.account = em; st.prefs.accounts = accounts();
    Promise.resolve(window.wdSavePrefs()).then(function () { location.reload(); });
  }
  function cycleAcct(dir) {
    var l = accounts(), st = S(); if (l.length < 2) { try { window.wdToast('Only one account added'); } catch (e) {} return; }
    var i = 0; l.forEach(function (x, k) { if (x.toLowerCase() === (st.account || '').toLowerCase()) i = k; });
    var nx = l[(i + dir + l.length) % l.length];
    try { sessionStorage.setItem('wd_switched', nameOf(nx) || nx); } catch (e) {}
    switchTo(nx);
  }
  function avatarSwipe() {
    var av = $('avatar'); if (!av || av.__sw) return; av.__sw = 1;
    var y0 = 0, x0 = 0, done = false, at = 0;
    av.addEventListener('touchstart', function (e) { var t = e.touches[0]; y0 = t.clientY; x0 = t.clientX; done = false; }, { passive: true });
    av.addEventListener('touchmove', function (e) {
      var t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
      if (!done && Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx) * 1.5) { done = true; at = Date.now(); cycleAcct(dy > 0 ? 1 : -1); }
    }, { passive: true });
    av.addEventListener('click', function (e) { if (Date.now() - at < 600) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  function removeAccount(em) {
    if (!confirm('Remove ' + em + ' from WorkDesk? Its saved app password and the local cache on this phone are deleted. Your mailbox is not changed.')) return;
    var st = S(), rest = accounts().filter(function (x) { return x.toLowerCase() !== em.toLowerCase(); });
    window.wdCall('delete_credentials', { username: em }).catch(function () {}).then(function () {
      st.prefs.accounts = rest; if ((st.account || '').toLowerCase() === em.toLowerCase()) st.account = rest[0] || '';
      return window.wdSavePrefs();
    }).then(function () { location.reload(); });
  }
  function names() { var st = S(); if (!st.prefs.account_names || typeof st.prefs.account_names !== 'object') st.prefs.account_names = {}; return st.prefs.account_names; }
  function nameOf(em) {
    var n = names(), k = Object.keys(n).filter(function (x) { return x.toLowerCase() === em.toLowerCase(); })[0], v = k ? String(n[k]).trim() : '';
    if (!v && em.toLowerCase() === (S().account || '').toLowerCase() && $('displayName')) v = $('displayName').value.trim();
    return v;
  }
  function setName(em, v) {
    var n = names(); Object.keys(n).forEach(function (x) { if (x.toLowerCase() === em.toLowerCase()) delete n[x]; });
    v = v.trim(); if (v) n[em] = v;
    if (em.toLowerCase() === (S().account || '').toLowerCase() && $('displayName')) $('displayName').value = v;
    window.wdSavePrefs(); drawAcctBar();
  }
  function acctRows(forDrawer) {
    var st = S(), h = '';
    accounts().forEach(function (em) {
      var act = em.toLowerCase() === (st.account || '').toLowerCase();
      var nm = nameOf(em), shown = nm || em;
      h += '<div class="wdacc' + (act ? ' act' : '') + '" data-em="' + esc(em) + '"><span class="wdav">' + esc(shown.charAt(0).toUpperCase()) + '</span><span class="em"><b>' + esc(shown) + '</b>' + (forDrawer ? (act ? '<small>Active</small>' : '') : '<small class="e">' + esc(em) + (act ? ' · Active' : '') + '</small><input class="nm" type="text" placeholder="Display name for ' + esc(em) + '" value="' + esc(nm) + '" maxlength="80">') + '</span>' + (forDrawer ? '' : '<button class="wdbtn ghost rm" aria-label="Remove account">Remove</button>') + '</div>';
    });
    return h || '<div class="wdp-msg" style="padding:12px">No account yet.</div>';
  }
  function drawAcctBar() {
    var sb = $('sidebar'); if (!sb) return;
    var bar = $('wdAcctBar');
    if (!bar) { bar = mk('div', '', '', { id: 'wdAcctBar' }); sb.insertBefore(bar, sb.firstChild); bar.addEventListener('click', function (e) {
      var r = e.target.closest('.wdacc'), add = e.target.closest('.add');
      if (add) { addAccount(); return; }
      if (r) { if (r.classList.contains('act')) { bar.classList.toggle('open'); } else switchTo(r.dataset.em); }
    }); }
    var st = S(), list = accounts();
    bar.innerHTML = '<div class="cur">' + acctRows(true) + '</div><div class="more">' + (list.length > 1 ? '' : '') + '<button class="add">＋ Add account</button></div>';
    bar.classList.toggle('multi', list.length > 1);
    var an = document.querySelector('#accountBtn .name'), av = $('avatar'), cn = st.account ? (nameOf(st.account) || st.account) : '';
    if (an && cn) an.textContent = cn;
    if (av && cn) av.textContent = cn.charAt(0).toUpperCase();
    // the active account first
    var cur = bar.querySelector('.cur'), act = cur.querySelector('.act'); if (act) cur.insertBefore(act, cur.firstChild);
  }

  /* ============================================================ settings */
  var LIST_BTNS = [['selectAll', 'Select all'], ['archive', 'Archive'], ['delete', 'Delete'], ['spam', 'Report spam'], ['markRead', 'Mark read'], ['markUnread', 'Mark unread'], ['convToggle', 'Conversation view']];
  var MSG_BTNS = [['tArchive', 'Archive'], ['tTrash', 'Delete'], ['tSpam', 'Report spam'], ['tUnread', 'Mark unread'], ['tStar', 'Star'], ['tReply', 'Reply'], ['tReplyAll', 'Reply all'], ['tForward', 'Forward'], ['tExpand', 'Expand / collapse all']];
  var DEF_LIST = ['selectAll', 'archive', 'delete', 'markRead', 'markUnread'], DEF_MSG = ['tArchive', 'tTrash', 'tUnread', 'tReply', 'tReplyAll', 'tForward', 'tExpand'];
  function getSel(key, def) { var v = J(LS.get(key, '')); return Array.isArray(v) ? v : def; }
  function ord(arr) { return arr.map(function (id, i) { return '#' + id + '{order:' + (i + 1) + '}'; }).join(''); }
  function applyPrefs() {
    var hide = [];
    var l = getSel('wd_tb_list', DEF_LIST), m = getSel('wd_tb_msg', DEF_MSG);
    LIST_BTNS.forEach(function (b) { if (l.indexOf(b[0]) < 0) hide.push('#' + b[0]); });
    MSG_BTNS.forEach(function (b) { if (m.indexOf(b[0]) < 0) hide.push('#' + b[0]); });
    var st = $('wdPrefStyle'); if (!st) { st = mk('style', '', '', { id: 'wdPrefStyle' }); document.head.appendChild(st); }
    st.textContent = (hide.length ? hide.join(',') + '{display:none!important}' : '') + ord(l) + ord(m) + 'body.android{--pvl:' + pvLines() + '}';
    document.body.setAttribute('data-pv', pvLines());
  }
  function pvLines() { var n = parseInt(LS.get('wd_pv', '2'), 10); return n >= 0 && n <= 3 ? n : 2; }
  var SECS = [['acc', 'Accounts & sending'], ['bg', 'Background sync & notifications'], ['list', 'Message list'], ['tb', 'Toolbar buttons'], ['cal', 'Calendar & contacts'], ['comp', 'Compose & spelling'], ['app', 'Appearance'], ['priv', 'Privacy & storage'], ['about', 'About']];
  function secOf(txt) {
    txt = txt.toLowerCase();
    if (/load remote images|local header cache/.test(txt)) return 'priv';
    if (/conversation view|messages per page|check for mail|undo window|attached documents/.test(txt)) return 'list';
    if (/compose font|scheduled|spell|dictionary/.test(txt)) return 'comp';
    if (/theme|icon set/.test(txt)) return 'app';
    if (/contacts/.test(txt)) return 'cal';
    return null;
  }
  function buildSettings() {
    var card = document.querySelector('#settingsView .card.settings'); if (!card || $('wdOrg')) return;
    var org = mk('div', '', '', { id: 'wdOrg' }), body = {};
    SECS.forEach(function (x, i) { var d = document.createElement('details'); d.className = 'wdsec'; d.dataset.k = x[0]; d.innerHTML = '<summary>' + x[1] + '</summary><div class="wdsb" id="sec-' + x[0] + '"><div id="wdDyn-' + x[0] + '"></div></div>'; org.appendChild(d); body[x[0]] = d.querySelector('.wdsb'); });
    var kids = Array.prototype.slice.call(card.children), cur = 'priv';
    kids.forEach(function (n) {
      if (n === org || n.tagName === 'H2') return;
      if (n.classList.contains('settingsrow')) {
        var lab = n.querySelector('label'), t = lab ? lab.textContent : '';
        if (n.classList.contains('aliasbox') || /display name|gmail send-as/i.test(t)) cur = 'acc'; else cur = secOf(t) || 'priv';
        var kidsEl = Array.prototype.filter.call(n.children, function (c) { return c.tagName !== 'LABEL'; });
        if (!n.classList.contains('stack') && kidsEl.length === 1 && /^(SELECT|INPUT|SPAN)$/.test(kidsEl[0].tagName) && !kidsEl[0].classList.contains('fontdefaults')) n.classList.add('inl');
      } else if (n.id === 'saveSettings' || n.querySelector && n.querySelector('#signatureEditor')) cur = 'acc';
      else if (n.tagName === 'P') cur = 'priv';
      if (n.tagName === 'DIV' && n.id === 'wdSet') return;
      body[cur].appendChild(n);
    });
    body.about.innerHTML = '<div class="wdabout"><div class="an">WorkDesk Android - Design by Rashid</div><div class="av2">Version 1.2.1</div><p>Gmail and Yahoo mail with built-in Google Calendar and Google Contacts, for Android.</p><p class="hint">A separate Android project built from the WorkDesk mail engine. Icon pack: Lucide (ISC licence).</p></div>';
    var old = $('wdSet'); if (old) old.remove();
    card.insertBefore(org, card.firstChild); drawSettings();
  }
  function calChoices() {
    var B = window.AndroidBridge; if (!B) return '';
    try { if (!B.hasPerm('calendar')) return '<div class="hint">Open the Calendar tab once and allow access, then come back here.</div>'; } catch (e) { return ''; }
    var cals = J(B.calCalendars()) || [], hid; try { hid = JSON.parse(LS.get('wd_cal_off', '[]')) || []; } catch (e) { hid = []; }
    if (!cals.length) return '<div class="hint">No calendars found on this phone.</div>';
    var last = '', h = '';
    cals.forEach(function (c) {
      if (c.account !== last) { last = c.account; h += '<div class="wdh" style="margin:8px 0 2px;font-size:12px">' + esc(c.account || 'On this phone') + '</div>'; }
      h += '<label class="wdchk"><input type="checkbox" data-cal="' + c.id + '"' + (hid.indexOf(c.id) < 0 ? ' checked' : '') + '><span><i class="calsw" style="background:' + esc(c.color || '#888') + '"></i>' + esc(c.name || '') + '</span></label>';
    });
    return h;
  }
  /* ====================================================== background sync */
  function bgCfg() { try { return JSON.parse(B.bgGet()); } catch (e) { return {}; } }
  function pushAccts() { try { B.bgSet(JSON.stringify({ accounts: accounts() })); } catch (e) {} }
  function drawBg() {
    var e = $('wdDyn-bg'); if (!e || !B.bgGet) return;
    var c = bgCfg(), last = c.last ? new Date(c.last).toLocaleString() : 'not yet';
    e.innerHTML = '<div class="settingsrow inl"><label>Keep mail up to date in the background<span class="hint">Downloads new mail while the app is minimised or the screen is off. Shows a small permanent notification.</span></label><input type="checkbox" id="wdBgOn"' + (c.enabled ? ' checked' : '') + '></div>' +
      '<div class="settingsrow inl"><label>Check every</label><select id="wdBgInt">' + [5, 15, 30, 60].map(function (n) { return '<option value="' + n + '"' + (c.interval === n ? ' selected' : '') + '>' + (n < 60 ? n + ' minutes' : '1 hour') + '</option>'; }).join('') + '</select></div>' +
      '<div class="settingsrow inl"><label>Notify about new mail</label><input type="checkbox" id="wdBgNot"' + (c.notify ? ' checked' : '') + '></div>' +
      (c.notifPerm ? '' : '<div style="padding:4px 0"><button class="wdbtn" id="wdBgPerm">Allow notifications…</button></div>') +
      (c.battery ? '' : '<div style="padding:4px 0"><button class="wdbtn" id="wdBgBat">Allow unrestricted battery use…</button><div class="hint">Recommended: without it Android may pause background checks to save power.</div></div>') +
      '<div class="hint" style="padding:4px 0">Last background check: ' + last + '</div>';
    $('wdBgOn').onchange = function () { B.bgSet(JSON.stringify({ enabled: this.checked })); };
    $('wdBgInt').onchange = function () { B.bgSet(JSON.stringify({ interval: +this.value })); };
    $('wdBgNot').onchange = function () { B.bgSet(JSON.stringify({ notify: this.checked })); };
    if ($('wdBgPerm')) $('wdBgPerm').onclick = function () { B.askNotif(); };
    if ($('wdBgBat')) $('wdBgBat').onclick = function () { B.batterySettings(); };
  }
  function drawSettings() {
    var box = $('wdOrg'); if (!box) return;
    var l = getSel('wd_tb_list', DEF_LIST), m = getSel('wd_tb_msg', DEF_MSG);
    var rows = function (grp, arr, all) {
      var by = {}; all.forEach(function (b) { by[b[0]] = b; });
      var seq = arr.filter(function (id) { return by[id]; }).concat(all.filter(function (b) { return arr.indexOf(b[0]) < 0; }).map(function (b) { return b[0]; }));
      return seq.map(function (id, i) {
        var on = arr.indexOf(id) >= 0;
        return '<div class="wdrow' + (on ? '' : ' off') + '"><label class="wdchk"><input type="checkbox" data-g="' + grp + '" value="' + id + '"' + (on ? ' checked' : '') + '><span>' + by[id][1] + '</span></label>' +
          (on ? '<button class="wdmv" data-mv="-1" data-g="' + grp + '" data-id="' + id + '" aria-label="Move up">▲</button><button class="wdmv" data-mv="1" data-g="' + grp + '" data-id="' + id + '" aria-label="Move down">▼</button>' : '') + '</div>';
      }).join('');
    };
    var chk = function (grp, arr, b) { return '<label class="wdchk"><input type="checkbox" data-g="' + grp + '" value="' + b[0] + '"' + (arr.indexOf(b[0]) >= 0 ? ' checked' : '') + '><span>' + b[1] + '</span></label>'; };
    var set = function (k, h) { var e = $('wdDyn-' + k); if (e) e.innerHTML = h; };
    set('acc', '<div id="wdAccList">' + acctRows(false) + '</div><div style="padding:6px 0"><button class="wdbtn" id="wdAddAcc">＋ Add account (Gmail / Yahoo)</button></div>');
    set('list', '<div class="settingsrow inl"><label>Preview lines<span class="hint">Lines of each message shown under the subject.</span></label><select id="wdPv">' + [0, 1, 2, 3].map(function (n) { return '<option value="' + n + '"' + (pvLines() === n ? ' selected' : '') + '>' + (n === 0 ? 'None' : n + (n === 1 ? ' line' : ' lines')) + '</option>'; }).join('') + '</select></div>');
    set('cal', '<div class="settingsrow stack"><label>Calendars to display<span class="hint">Untick to hide a calendar in WorkDesk. Your Google account is not changed.</span></label><div id="wdCalList">' + calChoices() + '</div></div>');
    set('tb', '<div class="settingsrow stack"><label>Message list toolbar<span class="hint">Tick to show; use the arrows to set the order (top = first).</span></label><div class="wdrows">' + rows('list', l, LIST_BTNS) + '</div></div><div class="settingsrow stack"><label>Reading toolbar</label><div class="wdrows">' + rows('msg', m, MSG_BTNS) + '</div></div>');
    drawBg();
    $('wdAddAcc').onclick = addAccount;
    box.querySelector('#wdAccList').addEventListener('change', function (e) { var i = e.target.closest('.nm'); if (!i) return; setName(i.closest('.wdacc').dataset.em, i.value); });
    box.querySelector('#wdAccList').onclick = function (e) {
      var r = e.target.closest('.wdacc'); if (!r || e.target.closest('.nm')) return;
      if (e.target.closest('.rm')) removeAccount(r.dataset.em); else switchTo(r.dataset.em);
    };
    $('wdPv').onchange = function () { LS.set('wd_pv', this.value); applyPrefs(); if (pvLines() > 0 && window.wdState) window.wdListRendered(window.wdState.items || []); };
    box.onclick = function (e) {
      var mv = e.target.closest && e.target.closest('.wdmv'); if (!mv) return;
      var g = mv.dataset.g, key = g === 'list' ? 'wd_tb_list' : 'wd_tb_msg', def = g === 'list' ? DEF_LIST : DEF_MSG, arr = getSel(key, def).slice();
      var i = arr.indexOf(mv.dataset.id), j = i + (+mv.dataset.mv); if (i < 0 || j < 0 || j >= arr.length) return;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t; LS.set(key, JSON.stringify(arr)); applyPrefs(); drawSettings();
    };
    box.onchange = function (e) {
      var c = e.target; if (c.dataset && c.dataset.cal) {
        var hid; try { hid = JSON.parse(LS.get('wd_cal_off', '[]')) || []; } catch (x) { hid = []; } var id = +c.dataset.cal, i0 = hid.indexOf(id);
        if (!c.checked && i0 < 0) hid.push(id); if (c.checked && i0 >= 0) hid.splice(i0, 1); LS.set('wd_cal_off', JSON.stringify(hid)); return;
      }
      if (!c.dataset || !c.dataset.g) return;
      var key = c.dataset.g === 'list' ? 'wd_tb_list' : 'wd_tb_msg', def = c.dataset.g === 'list' ? DEF_LIST : DEF_MSG, arr = getSel(key, def).slice();
      var i = arr.indexOf(c.value); if (c.checked && i < 0) arr.push(c.value); if (!c.checked && i >= 0) arr.splice(i, 1);
      LS.set(key, JSON.stringify(arr)); applyPrefs();
    };
  }

  /* ================================================== avatars + previews */
  var PV = {}, ASKED = {};
  function hue(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % 360; }
  window.wdAvatar = function (r) {
    var st = S(), f = (st.folders || []).filter(function (x) { return x.name === st.folder; })[0], role = f && f.role;
    var name = (role === 'sent' || role === 'drafts') && r.to ? String(r.to).split(/[,;]/)[0] : (r.from || r.email || '?');
    name = name.replace(/<[^>]*>/g, '').replace(/^[\s"']+|[\s"']+$/g, '') || (r.email || '?');
    var m = /[\p{L}\p{N}]/u.exec(name), ch = (m ? m[0] : '?').toUpperCase();
    return '<span class="av" style="background:hsl(' + hue((r.email || name).toLowerCase()) + ' 62% 88%);color:hsl(' + hue((r.email || name).toLowerCase()) + ' 48% 28%)"><b>' + esc(ch) + '</b><i>✓</i></span>';
  };
  window.wdPv = function (r) { return PV[r.folder + '|' + r.uid] || ''; };
  window.wdListRendered = function (items) {
    if (!pvLines() || !items || !items.length) return;
    var st = S(), need = [];
    items.forEach(function (r) { var k = st.account + '|' + r.folder + '|' + r.uid; if (!(r.folder + '|' + r.uid in PV) && !ASKED[k]) { ASKED[k] = 1; need.push({ folder: r.folder, uid: r.uid }); } });
    if (!need.length) return;
    var go = function (refs) {
      if (!refs.length) return;
      window.wdCall('get_previews', { username: st.account, refs: refs }).then(function (res) {
        (res || []).forEach(function (p) { PV[p.folder + '|' + p.uid] = p.text; });
        items.forEach(function (r) { var el = document.querySelector('.pv[data-pv="' + (window.CSS && CSS.escape ? CSS.escape(r.key) : r.key) + '"]'); if (el) el.textContent = window.wdPv(r); });
      }).catch(function () {});
    };
    for (var i = 0; i < need.length; i += 25) go(need.slice(i, i + 25));
  };

  /* ======================================================= email fit */
  var UZ = 1; try { LS.set('wd_uz', '1'); } catch (e) {}
  function fit(el) {
    el.style.zoom = ''; el.style.overflowX = ''; var cw = el.clientWidth, sw = el.scrollWidth, f = 1;
    if (cw > 0 && sw > cw + 2) f = Math.max(0.35, cw / sw);
    el._f = f; applyZoom(el);
  }
  function applyZoom(el) {
    var z = (el._f || 1) * UZ; el.style.zoom = Math.abs(z - 1) < 0.005 ? '' : z.toFixed(3);
    el.style.overflowX = UZ > 1.02 ? 'auto' : '';
  }
  function pinchZoom() {
    var host = $('threadMessages') && $('threadMessages').closest('.threadscroll') || $('threadMessages'); if (!host) return;
    var d0 = 0, u0 = 1, last = 0, tapT = 0;
    function dist(e) { var a = e.touches[0], b = e.touches[1]; return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
    function setU(u) { UZ = Math.max(0.7, Math.min(3.5, u)); var l = host.querySelectorAll('.mail-html'); for (var i = 0; i < l.length; i++) applyZoom(l[i]); }
    host.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) { d0 = dist(e); u0 = UZ; }
      else if (e.touches.length === 1) { var n = Date.now(); if (n - tapT < 280 && !e.target.closest('a,button,input,summary')) { if (Math.abs(UZ - 1) > 0.02) { setU(1); } } tapT = n; }
    }, { passive: true });
    host.addEventListener('touchmove', function (e) {
      if (e.touches.length !== 2 || !d0) return; if (e.cancelable) e.preventDefault(); setU(u0 * dist(e) / d0);
    }, { passive: false });
    host.addEventListener('touchend', function (e) { if (d0 && e.touches.length < 2) { d0 = 0; } }, { passive: true });
  }
  function fitAll() { var l = document.querySelectorAll('.mail-html'); for (var i = 0; i < l.length; i++) fit(l[i]); }

  /* ===================================================== calendar invites */
  var WIN_TZ = { 'singapore standard time': 'Asia/Singapore', 'malay peninsula standard time': 'Asia/Kuala_Lumpur', 'utc': 'UTC', 'gmt standard time': 'Europe/London', 'greenwich standard time': 'Atlantic/Reykjavik', 'eastern standard time': 'America/New_York', 'central standard time': 'America/Chicago', 'mountain standard time': 'America/Denver', 'pacific standard time': 'America/Los_Angeles', 'india standard time': 'Asia/Kolkata', 'china standard time': 'Asia/Shanghai', 'tokyo standard time': 'Asia/Tokyo', 'korea standard time': 'Asia/Seoul', 'w. europe standard time': 'Europe/Berlin', 'romance standard time': 'Europe/Paris', 'central europe standard time': 'Europe/Budapest', 'central european standard time': 'Europe/Warsaw', 'arabian standard time': 'Asia/Dubai', 'se asia standard time': 'Asia/Bangkok', 'taipei standard time': 'Asia/Taipei', 'aus eastern standard time': 'Australia/Sydney', 'w. australia standard time': 'Australia/Perth', 'new zealand standard time': 'Pacific/Auckland', 'sa pacific standard time': 'America/Bogota', 'e. south america standard time': 'America/Sao_Paulo', 'pakistan standard time': 'Asia/Karachi', 'arab standard time': 'Asia/Riyadh', 'russian standard time': 'Europe/Moscow', 'turkey standard time': 'Europe/Istanbul', 'south africa standard time': 'Africa/Johannesburg' };
  function tzOffset(ts, tz) {
    var f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }), p = {};
    f.formatToParts(new Date(ts)).forEach(function (x) { p[x.type] = x.value; });
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ts / 1000) * 1000;
  }
  function validTz(tz) { if (!tz) return ''; var c = WIN_TZ[tz.toLowerCase()] || tz; try { new Intl.DateTimeFormat('en-US', { timeZone: c }); return c; } catch (e) { return ''; } }
  function icsDate(val, params) {
    var m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(val.trim()); if (!m) return null;
    var y = +m[1], mo = +m[2] - 1, d = +m[3];
    if (m[4] === undefined) return { ms: Date.UTC(y, mo, d), allDay: true, tz: 'UTC' };
    var h = +m[4], mi = +m[5], s = +(m[6] || 0);
    if (m[7]) return { ms: Date.UTC(y, mo, d, h, mi, s), allDay: false, tz: 'UTC' };
    var tz = validTz(params.TZID);
    if (tz) { var g = Date.UTC(y, mo, d, h, mi, s); var o = tzOffset(g, tz); var t = g - o; o = tzOffset(t, tz); return { ms: g - o, allDay: false, tz: tz }; }
    return { ms: new Date(y, mo, d, h, mi, s).getTime(), allDay: false, tz: '' };
  }
  function unesc(v) { return String(v).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1'); }
  function parseParams(s) { var o = {}; (s || '').replace(/;([A-Za-z-]+)=("[^"]*"|[^;]*)/g, function (m, k, v) { o[k.toUpperCase()] = v.replace(/^"|"$/g, ''); return ''; }); return o; }
  function parseIcs(txt) {
    var lines = String(txt).replace(/\r?\n[ \t]/g, '').split(/\r?\n/), method = '', cur = null, ev = null;
    lines.forEach(function (ln) {
      if (/^METHOD:/i.test(ln)) method = ln.slice(7).trim().toUpperCase();
      if (/^BEGIN:VEVENT/i.test(ln)) { cur = { att: [], raw: {} }; return; }
      if (/^END:VEVENT/i.test(ln)) { if (cur && !ev) ev = cur; cur = null; return; }
      if (!cur) return;
      var m = /^([A-Za-z0-9-]+)((?:;(?:[^:;"]|"[^"]*")*)*):(.*)$/.exec(ln); if (!m) return;
      var n = m[1].toUpperCase(), pr = parseParams(m[2]), v = m[3];
      if (n === 'UID') cur.uid = v.trim(); else if (n === 'SUMMARY') cur.title = unesc(v); else if (n === 'LOCATION') cur.location = unesc(v); else if (n === 'DESCRIPTION') cur.description = unesc(v);
      else if (n === 'DTSTART') { cur.start = icsDate(v, pr); cur.raw.start = ln; } else if (n === 'DTEND') { cur.end = icsDate(v, pr); cur.raw.end = ln; }
      else if (n === 'DURATION') cur.duration = v.trim(); else if (n === 'RRULE') cur.rrule = v.trim(); else if (n === 'SEQUENCE') cur.seq = v.trim(); else if (n === 'STATUS') cur.status = v.trim().toUpperCase();
      else if (n === 'RECURRENCE-ID') { cur.rid = ln; }
      else if (n === 'ORGANIZER') cur.org = { email: v.replace(/^mailto:/i, '').trim().toLowerCase(), name: pr.CN || '' };
      else if (n === 'ATTENDEE') cur.att.push({ email: v.replace(/^mailto:/i, '').trim().toLowerCase(), name: pr.CN || '', partstat: (pr.PARTSTAT || '').toUpperCase(), line: ln });
    });
    if (!ev || !ev.uid || !ev.start) return null;
    if (!ev.end) { if (ev.duration) { var dm = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(ev.duration) || []; var secs = ((+dm[1] || 0) * 7 + (+dm[2] || 0)) * 86400 + (+dm[3] || 0) * 3600 + (+dm[4] || 0) * 60 + (+dm[5] || 0); ev.end = { ms: ev.start.ms + secs * 1000, allDay: ev.start.allDay, tz: ev.start.tz }; } else ev.end = { ms: ev.start.ms + (ev.start.allDay ? 86400000 : 3600000), allDay: ev.start.allDay, tz: ev.start.tz }; }
    ev.method = method || 'PUBLISH'; return ev;
  }
  function selfFor(ev) {
    var mine = accounts().concat((S().aliases || [])).map(function (x) { return String(x).toLowerCase(); }), a = ev.att.filter(function (x) { return mine.indexOf(x.email) >= 0; })[0];
    return a ? a.email : (S().account || '').toLowerCase();
  }
  function whenText(ev) {
    var s = new Date(ev.start.ms), e = new Date(ev.end.ms), o = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
    if (ev.start.allDay) { var s2 = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()), e2 = new Date(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate() - 1); return s2.toLocaleDateString(undefined, o) + (+e2 > +s2 ? ' – ' + e2.toLocaleDateString(undefined, o) : '') + ' · all day'; }
    var same = s.toDateString() === e.toDateString();
    return s.toLocaleDateString(undefined, o) + ', ' + hm(s) + ' – ' + (same ? '' : e.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ') + hm(e);
  }
  var STAT_TXT = { accepted: 'You accepted', tentative: 'You replied maybe', declined: 'You declined', cancel: 'Removed from your calendar' };
  function icsReply(ev, self, status) {
    var ps = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' }[status], now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    var me = ev.att.filter(function (x) { return x.email === self; })[0] || { name: '' };
    var L = ['BEGIN:VCALENDAR', 'PRODID:-//WorkDesk Android - Design by Rashid//EN', 'VERSION:2.0', 'METHOD:REPLY', 'BEGIN:VEVENT', 'UID:' + ev.uid];
    if (ev.rid) L.push(ev.rid);
    L.push('SEQUENCE:' + (ev.seq || '0'), 'DTSTAMP:' + now, ev.raw.start);
    if (ev.raw.end) L.push(ev.raw.end);
    L.push('SUMMARY:' + String(ev.title || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n'));
    if (ev.org) L.push('ORGANIZER:mailto:' + ev.org.email);
    L.push('ATTENDEE;PARTSTAT=' + ps + (me.name ? ';CN="' + me.name.replace(/"/g, '') + '"' : '') + ':mailto:' + self, 'END:VEVENT', 'END:VCALENDAR');
    return L.join('\r\n');
  }
  function chooseCal(cals, self, done) {
    var old = $('wdCalPick'); if (old) old.remove();
    var m = mk('div', 'wdpick', '', { id: 'wdCalPick' });
    m.innerHTML = '<div class="pk"><div class="pt">Which calendar should this go in?</div><div class="ps">None of your calendars belongs to ' + esc(self || 'the address that received this invitation') + '. Pick one; WorkDesk will remember it.</div>' +
      cals.map(function (c) { return '<button data-id="' + c.id + '"><i style="background:' + esc(c.color || '#888') + '"></i><span><b>' + esc(c.name || '') + '</b><small>' + esc(c.account || 'On this phone') + '</small></span></button>'; }).join('') +
      '<button class="cx" data-id="">Cancel</button></div>';
    m.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) { if (e.target === m) m.remove(); return; } m.remove(); if (b.dataset.id) done(+b.dataset.id); });
    document.body.appendChild(m);
  }
  var lastTh = null;
  var lastClr = '';
  window.wdAfterBody = function (el, detail) {
    try { var ac = window.wdState && window.wdState.account; if (ac && B.bgClear) B.bgClear(ac); } catch (e) {}
    try { var th = window.wdState && window.wdState.thread; if (th !== lastTh) { lastTh = th; UZ = 1; } } catch (e) {}
    fit(el.querySelector('.mail-html') || el);
    var imgs = el.querySelectorAll('.mail-html img'); for (var i = 0; i < imgs.length; i++) imgs[i].addEventListener('load', function () { fitAll(); });
    setTimeout(fitAll, 400);
    if (!detail || !detail.calendar) return;
    var ev; try { ev = parseIcs(detail.calendar); } catch (e) { ev = null; } if (!ev) return;
    var card = mk('div', 'wdinvite', '', {}), self = selfFor(ev), key = 'wd_rsvp_' + ev.uid + '_' + (ev.seq || '0');
    var isReq = ev.method === 'REQUEST' || ev.method === 'PUBLISH' || ev.method === 'ADD', isCancel = ev.method === 'CANCEL' || ev.status === 'CANCELLED', isReply = ev.method === 'REPLY';
    var h = '<div class="ih"><span class="ic">' + ICON_CAL + '</span><span>' + (isCancel ? 'Event cancelled' : isReply ? 'Reply to your invitation' : 'Calendar invitation') + '</span><span class="chip" id="wdChip"></span></div>' +
      '<div class="it">' + esc(ev.title || '(no title)') + '</div><div class="is">' + esc(whenText(ev)) + (ev.start.tz && ev.start.tz !== 'UTC' && !ev.start.allDay ? ' · ' + esc(ev.start.tz) : '') + '</div>' +
      (ev.rrule ? '<div class="is">🔁 Repeats</div>' : '') + (ev.location ? '<div class="is">📍 ' + esc(ev.location) + '</div>' : '') +
      (ev.org ? '<div class="is">Organizer: ' + esc(ev.org.name || ev.org.email) + '</div>' : '') +
      (ev.att.length ? '<div class="is">' + ev.att.length + ' guest' + (ev.att.length > 1 ? 's' : '') + '</div>' : '');
    if (isReply) { h += '<div class="is" style="margin-top:6px">' + ev.att.map(function (a) { return esc(a.name || a.email) + ' — ' + esc((a.partstat || '').toLowerCase()); }).join('<br>') + '</div>'; }
    else if (isCancel) h += '<div class="iacts"><button class="wdbtn danger" data-r="cancel">Remove from calendar</button></div>';
    else if (isReq) h += '<div class="iacts"><button class="wdbtn" data-r="accepted">Accept</button><button class="wdbtn ghost" data-r="tentative">Maybe</button><button class="wdbtn ghost" data-r="declined">Decline</button></div>';
    card.innerHTML = h; el.insertBefore(card, el.firstChild);
    var chip = card.querySelector('#wdChip'), set = function (s) { chip.textContent = STAT_TXT[s] || ''; chip.style.display = s ? '' : 'none'; card.setAttribute('data-s', s || ''); };
    var saved = LS.get(key, ''); set(saved);
    if (!saved && B.hasPerm('calendar')) { try { var cs = B.calStatus2 ? B.calStatus2(ev.uid, ev.start.ms, ev.title || '', self) : B.calStatus(ev.uid, ev.start.ms, ev.title || ''); if (cs === 'accepted' || cs === 'declined' || cs === 'tentative') set(cs); } catch (e) {} }
    card.addEventListener('click', function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return; var st = b.dataset.r;
      var run = function () {
        var res = J(B.calInvite(JSON.stringify({ uid: ev.uid, title: ev.title || '', start: ev.start.ms, end: (ev.end && ev.end.ms) || 0, allDay: ev.start.allDay, tz: ev.start.tz, location: ev.location || '', description: (ev.description || '') + (ev.org ? '\n\nOrganizer: ' + (ev.org.name || '') + ' <' + ev.org.email + '>' : ''), rrule: ev.rrule || '', status: st, selfEmail: self, calendarId: (parseInt(LS.get('wd_invcal_' + self, ''), 10) || -1) })));
        if (res && res.result === 'choose') { chooseCal(res.calendars, self, function (id) { LS.set('wd_invcal_' + self, String(id)); run(); }); return; }
        if (!res || res.result === 'error') { try { LS.set('wd_invcal_' + self, '-1'); } catch (e) {} toast((res && res.msg) || 'Could not update the calendar.', true); return; }
        set(st); LS.set(key, st);
        var verb0 = { accepted: 'Accepted', tentative: 'Marked tentative', declined: 'Declined' }[st] || 'Updated';
        var msg = { added: 'Added to your calendar', updated: verb0 + ' in your calendar' + (res.where ? ' (' + res.where + ')' : ''), removed: 'Removed from your calendar', none: 'Done' }[res.result] || 'Done';
        try { if (window.wdCalRefresh) window.wdCalRefresh(); } catch (e) {}
        if (st !== 'cancel' && !res.found && ev.org && ev.org.email && ev.org.email !== self) {
          var verb = { accepted: 'Accepted', tentative: 'Tentative', declined: 'Declined' }[st];
          window.wdCall('send_email', { req: { username: S().account, fromEmail: self !== (S().account || '').toLowerCase() ? self : null, to: ev.org.email, subject: verb + ': ' + (ev.title || ''), text: self + ' has ' + verb.toLowerCase() + ' the invitation "' + (ev.title || '') + '".', ics: icsReply(ev, self, st), icsMethod: 'REPLY' } })
            .then(function () { toast(msg + ' · reply sent to ' + (ev.org.name || ev.org.email)); }).catch(function (x) { toast(msg + ', but the reply email failed: ' + (x && x.message || x), true); });
        } else toast(msg);
      };
      if (!B.hasPerm('calendar')) { window.__perm = function () { if (B.hasPerm('calendar')) run(); }; B.askPerm('calendar'); } else run();
    });
  };

  /* ============================================================ Calendar */
  function buildCal() {
    var el = panel('Calendar', '<button id="calPrev" aria-label="Previous month">‹</button><button id="calToday">Today</button><button id="calNext" aria-label="Next month">›</button>');
    var body = el.querySelector('.wdp-body'), fab = mk('button', 'wdfab', '+', { 'aria-label': 'New event' }); el.appendChild(fab);
    var month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
    var sel = new Date(); sel.setHours(0, 0, 0, 0);
    var events = [];
    function dayOf(ev) { var s = new Date(ev.start), e = new Date(ev.end); if (ev.allDay) { s = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()); e = new Date(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate() - 1); } return [s, e < s ? s : e]; }
    function covers(ev, d) { var r = dayOf(ev), a = new Date(r[0].getFullYear(), r[0].getMonth(), r[0].getDate()), z = new Date(r[1].getFullYear(), r[1].getMonth(), r[1].getDate()); return d >= a && d <= z; }
    function off() { try { return JSON.parse(LS.get('wd_cal_off', '[]')) || []; } catch (e) { return []; } }
    function tint(c, a) { var m = /^#([0-9a-f]{6})$/i.exec(c || ''); if (!m) return ''; var n = parseInt(m[1], 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
    function load() {
      if (!need('calendar', body, load)) { fab.style.display = 'none'; return; }
      fab.style.display = '';
      var from = new Date(month.getFullYear(), month.getMonth(), 1 - 7), to = new Date(month.getFullYear(), month.getMonth() + 1, 8);
      var hid = off(); events = (J(B.calEvents(from.getTime(), to.getTime())) || []).filter(function (ev) { return hid.indexOf(ev.calId) < 0; }).sort(function (a, b) { return a.start - b.start; });
      draw();
    }
    function draw() {
      var first = new Date(month), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
      var today = new Date(); today.setHours(0, 0, 0, 0);
      var h = '<div class="wdh" style="text-align:center;font-size:16px;color:inherit;margin:2px 0 8px">' + month.toLocaleString(undefined, { month: 'long', year: 'numeric' }) + '</div><div class="calgrid">';
      ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach(function (d) { h += '<div class="dow">' + d + '</div>'; });
      for (var i = 0; i < 42; i++) {
        var d = new Date(start); d.setDate(start.getDate() + i);
        var has = events.some(function (ev) { return covers(ev, d); });
        h += '<button class="day' + (d.getMonth() !== month.getMonth() ? ' out' : '') + (+d === +today ? ' today' : '') + (+d === +sel ? ' sel' : '') + (has ? ' has' : '') + '" data-d="' + d.getTime() + '">' + d.getDate() + '<i></i></button>';
      }
      h += '</div><div class="wdh">' + sel.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) + '</div>';
      var list = events.filter(function (ev) { return covers(ev, sel); });
      if (!list.length) h += '<div class="wdp-msg" style="padding:18px">No events</div>';
      list.forEach(function (ev) {
        var when = ev.allDay ? 'All day' : hm(new Date(ev.start)) + ' – ' + hm(new Date(ev.end));
        h += '<button class="wdcard" data-e="' + ev.id + '" data-b="' + ev.start + '" style="' + (ev.color ? 'background:' + tint(ev.color, 0.16) + ';border-color:' + tint(ev.color, 0.35) : '') + '"><span class="bar" style="' + (ev.color ? 'background:' + esc(ev.color) : '') + '"></span><span><div class="t">' + esc(ev.title || '(no title)') + '</div><div class="s">' + when + (ev.loc ? ' · ' + esc(ev.loc) : '') + '</div></span></button>';
      });
      body.innerHTML = h;
    }
    body.addEventListener('click', function (e) {
      var d = e.target.closest('.day'), c = e.target.closest('.wdcard');
      if (d) { sel = new Date(+d.dataset.d); if (sel.getMonth() !== month.getMonth()) { month = new Date(sel.getFullYear(), sel.getMonth(), 1); load(); } else draw(); }
      if (c) detail(events.filter(function (x) { return String(x.id) === c.dataset.e && String(x.start) === c.dataset.b; })[0]);
    });
    el.querySelector('#calPrev').onclick = function () { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); load(); };
    el.querySelector('#calNext').onclick = function () { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); load(); };
    el.querySelector('#calToday').onclick = function () { sel = new Date(); sel.setHours(0, 0, 0, 0); month = new Date(sel.getFullYear(), sel.getMonth(), 1); load(); };
    fab.onclick = function () { form(); };
    function detail(ev) {
      if (!ev) return;
      var r = dayOf(ev), when = ev.allDay ? r[0].toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' · all day' : new Date(ev.start).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' – ' + hm(new Date(ev.end));
      var s = sheet('<h3>' + esc(ev.title || '(no title)') + '</h3><div>' + when + '</div>' + (ev.loc ? '<div style="margin-top:6px">📍 ' + esc(ev.loc) + '</div>' : '') + (ev.desc ? '<div style="margin-top:10px;white-space:pre-wrap;font-size:14px">' + esc(ev.desc) + '</div>' : '') + '<div style="margin-top:8px;font-size:12px;color:var(--muted)">' + esc(ev.cal || '') + '</div><div class="acts"><button class="wdbtn danger" id="evDel">Delete</button><button class="wdbtn" id="evOpen">Open in Google Calendar</button></div>');
      s.querySelector('#evOpen').onclick = function () { B.calOpen(ev.id, ev.start, ev.end); };
      s.querySelector('#evDel').onclick = function () { if (confirm('Delete this event?')) { var r = B.calDelete(ev.id); if (r === 'ok') { s.remove(); load(); } else alert(r); } };
    }
    function form() {
      var cals = (J(B.calCalendars()) || []).filter(function (c) { return c.writable; });
      if (!cals.length) { alert('No writable calendar found on this phone. Add your Google account in Android Settings > Accounts, and turn on Calendar sync.'); return; }
      var now = new Date(); now.setMinutes(0, 0, 0); now.setHours(now.getHours() + 1); var end = new Date(+now + 3600000);
      var base = ymd(sel);
      var s = sheet('<h3>New event</h3><label>Title</label><input id="fT" autocomplete="off"><label>Calendar</label><select id="fC">' + cals.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + (c.account ? ' — ' + esc(c.account) : '') + '</option>'; }).join('') + '</select><div class="chk"><input type="checkbox" id="fA"><span>All day</span></div><label>Date</label><input type="date" id="fD" value="' + base + '"><div id="fTimes"><label>From</label><input type="time" id="fS" value="' + hm(now) + '"><label>To</label><input type="time" id="fE" value="' + hm(end) + '"></div><label>Location</label><input id="fL"><label>Notes</label><textarea id="fN" rows="3"></textarea><div class="acts"><button class="wdbtn ghost" id="fX">Cancel</button><button class="wdbtn" id="fOK">Save</button></div>');
      s.querySelector('#fA').onchange = function () { s.querySelector('#fTimes').style.display = this.checked ? 'none' : ''; };
      s.querySelector('#fX').onclick = function () { s.remove(); };
      s.querySelector('#fOK').onclick = function () {
        var t = s.querySelector('#fT').value.trim(), d = s.querySelector('#fD').value, all = s.querySelector('#fA').checked;
        if (!t) { s.querySelector('#fT').focus(); return; }
        var p = d.split('-').map(Number), st, en;
        if (all) { st = Date.UTC(p[0], p[1] - 1, p[2]); en = st + 86400000; }
        else { var a = s.querySelector('#fS').value.split(':').map(Number), z = s.querySelector('#fE').value.split(':').map(Number); st = new Date(p[0], p[1] - 1, p[2], a[0], a[1]).getTime(); en = new Date(p[0], p[1] - 1, p[2], z[0], z[1]).getTime(); if (en <= st) en = st + 3600000; }
        var r = B.calAdd(JSON.stringify({ calendarId: +s.querySelector('#fC').value, title: t, start: st, end: en, allDay: all, location: s.querySelector('#fL').value, description: s.querySelector('#fN').value }));
        if (r === 'ok') { s.remove(); load(); } else alert(r);
      };
      setTimeout(function () { s.querySelector('#fT').focus(); }, 50);
    }
    panels.cal = { el: el, open: load };
    window.wdCalRefresh = function () { setTimeout(function () { try { load(); } catch (e) {} }, 1500); };
    ptr(body, function (done) { try { B.calSync && B.calSync(); } catch (e) {} setTimeout(function () { load(); done(); }, 2000); });
  }

  /* ============================================================ Contacts */
  function buildCon() {
    var el = panel('Contacts', ''); var body = el.querySelector('.wdp-body');
    var fab = mk('button', 'wdfab', '+', { 'aria-label': 'New contact' }); el.appendChild(fab);
    var all = [], q = '';
    ptr(body, function (done) { setTimeout(function () { load(); done(); }, 400); });
    function load() {
      if (!need('contacts', body, load)) { fab.style.display = 'none'; return; }
      fab.style.display = ''; all = J(B.contacts()) || []; draw(true);
    }
    function draw(full) {
      if (full) body.innerHTML = '<input class="wdsearch" id="conQ" placeholder="Search ' + all.length + ' contacts" autocomplete="off" value="' + esc(q) + '"><div id="conList"></div>';
      var qq = q.toLowerCase(), list = all.filter(function (c) { return !qq || (c.name + ' ' + c.emails.join(' ') + ' ' + c.phones.join(' ')).toLowerCase().indexOf(qq) >= 0; });
      var h = '', last = '';
      list.forEach(function (c) {
        var L = (c.name || '#').charAt(0).toUpperCase(); if (!/[A-Z]/i.test(L)) L = '#';
        if (L !== last) { h += '<div class="wdletter">' + L + '</div>'; last = L; }
        h += '<button class="wdcard" data-i="' + all.indexOf(c) + '" style="align-items:center"><span class="wdav">' + esc((c.name || c.emails[0] || '?').charAt(0).toUpperCase()) + '</span><span style="min-width:0"><div class="t">' + esc(c.name || c.emails[0] || c.phones[0]) + '</div><div class="s">' + esc(c.emails[0] || c.phones[0] || '') + '</div></span></button>';
      });
      $('conList').innerHTML = h || '<div class="wdp-msg">No contacts</div>';
    }
    body.addEventListener('input', function (e) { if (e.target.id === 'conQ') { q = e.target.value; draw(false); } });
    body.addEventListener('click', function (e) { var c = e.target.closest('.wdcard'); if (c) detail(all[+c.dataset.i]); });
    function detail(c) {
      var h = '<h3>' + esc(c.name || '(no name)') + '</h3>';
      c.emails.forEach(function (m) { h += '<button class="item" data-mail="' + esc(m) + '">✉️ <span>' + esc(m) + '<br><small style="color:var(--muted)">Write with WorkDesk</small></span></button>'; });
      c.phones.forEach(function (p) { h += '<button class="item" data-tel="' + esc(p) + '">📞 <span>' + esc(p) + '</span></button>'; });
      h += '<div class="acts"><button class="wdbtn ghost" id="cEdit">Edit in Contacts</button></div>';
      var s = sheet(h);
      s.addEventListener('click', function (e) {
        var m = e.target.closest('[data-mail]'), t = e.target.closest('[data-tel]');
        if (m) { s.remove(); composeTo(m.dataset.mail); }
        if (t) B.dial(t.dataset.tel);
      });
      s.querySelector('#cEdit').onclick = function () { B.contactOpen(c.id, c.lookup || ''); };
    }
    fab.onclick = function () {
      var s = sheet('<h3>New contact</h3><label>Name</label><input id="nN" autocomplete="off"><label>Email</label><input id="nE" type="email" autocomplete="off"><label>Phone</label><input id="nP" type="tel" autocomplete="off"><div style="font-size:12px;color:var(--muted);margin-top:10px">Saved to your Google account (' + esc(B.contactAccount() || 'phone') + ') and synced by Android.</div><div class="acts"><button class="wdbtn ghost" id="nX">Cancel</button><button class="wdbtn" id="nOK">Save</button></div>');
      s.querySelector('#nX').onclick = function () { s.remove(); };
      s.querySelector('#nOK').onclick = function () {
        var n = s.querySelector('#nN').value.trim(), m = s.querySelector('#nE').value.trim(), p = s.querySelector('#nP').value.trim();
        if (!n && !m && !p) return;
        var r = B.contactAdd(n, m, p); if (r === 'ok') { s.remove(); load(); } else alert(r);
      };
      setTimeout(function () { s.querySelector('#nN').focus(); }, 50);
    };
    panels.con = { el: el, open: load };
  }
  function composeTo(addr) {
    hidePanels(); $('composeBtn').click();
    var n = 0, t = setInterval(function () {
      var f = $('toField'); n++;
      if (f && $('composeView').classList.contains('active')) { clearInterval(t); f.value = addr; f.dispatchEvent(new Event('input', { bubbles: true })); f.focus(); }
      else if (n > 20) clearInterval(t);
    }, 100);
  }
  window.wdDeviceContacts = function () {
    if (!B.hasPerm('contacts')) return [];
    var out = []; (J(B.contacts()) || []).forEach(function (c) { c.emails.forEach(function (m) { out.push({ name: c.name || '', email: m, score: 60 }); }); }); return out;
  };
})();
