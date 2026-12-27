// Command palette for the docs: Ctrl/Cmd+K or "/". The index is built by tools/search_index.py.
(function () {
  'use strict';
  var nav = document.querySelector('.nav-right');
  if (!nav || !window.HTMLDialogElement) return;

  var isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
  var page = location.pathname.split('/').pop() || 'index.html';
  var entries = null, loading = null, shown = [], active = 0, scope = 'all';
  var SCOPES = [['all', 'All'], ['tool', 'Tools'], ['guide', 'Guides'], ['skill', 'Skills'], ['rule', 'Lint rules']];
  var KIND = { tool: 'tool', category: 'category', guide: 'guide', skill: 'skill', rule: 'rule' };
  // what people type -> what the docs call it
  var ALIASES = {
    block: ['filter rule', 'drop', 'address list'], allow: ['accept', 'filter'], 'port-forward': ['dstnat', 'nat'], forward: ['nat', 'dstnat'],
    masquerade: ['srcnat', 'nat'], wifi: ['wireless', 'capsman', 'wi-fi'], vpn: ['wireguard', 'ipsec', 'ppp'], ssl: ['certificate'],
    tls: ['certificate'], letsencrypt: ['acme'], time: ['ntp', 'clock'], bandwidth: ['queue', 'traffic'], limit: ['queue'],
    reboot: ['safe mode', 'package'], upgrade: ['package update'], delete: ['remove'], show: ['list', 'get'], new: ['create', 'add'],
    edit: ['update'], password: ['passphrase', 'secret'], pool: ['ip pool', 'connection reuse'], login: ['users', 'connection reuse'], setup: ['installation', 'configure'],
    install: ['installation'], docker: ['docker compose'], lldp: ['neighbor'], cdp: ['neighbor'], stp: ['bridge'], dhcp: ['lease']
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  var trigger = el('button', 'cp-open');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', 'Search the docs');
  trigger.setAttribute('aria-keyshortcuts', isMac ? 'Meta+K' : 'Control+K');
  trigger.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><span>Search tools and docs</span><kbd>' + (isMac ? '⌘K' : 'Ctrl K') + '</kbd>';
  nav.insertBefore(trigger, nav.firstChild);

  var dlg = el('dialog', 'cp');
  dlg.setAttribute('aria-label', 'Search the docs');
  dlg.innerHTML =
    '<div class="cp-head"><span class="cp-prompt" aria-hidden="true">&gt;</span>' +
    '<input type="text" role="combobox" aria-expanded="true" aria-controls="cp-list" aria-autocomplete="list" aria-label="Search tools, guides and skills" placeholder="Search a tool, task or keyword…" autocomplete="off" spellcheck="false">' +
    '<button type="button" class="cp-esc">Esc</button></div>' +
    '<div class="cp-scopes" role="group" aria-label="Filter results"></div>' +
    '<div class="cp-body"><div class="cp-list" id="cp-list" role="listbox" aria-label="Results"></div><aside class="cp-side" aria-label="About the selected result"></aside></div>' +
    '<div class="cp-foot"><span><kbd>↑</kbd><kbd>↓</kbd> select</span><span><kbd>Enter</kbd> open</span><span><kbd>Tab</kbd> filter</span><span class="cp-count" role="status"></span></div>';
  document.body.appendChild(dlg);
  var input = dlg.querySelector('input'), list = dlg.querySelector('.cp-list'), side = dlg.querySelector('.cp-side'),
      scopes = dlg.querySelector('.cp-scopes'), count = dlg.querySelector('.cp-count');

  SCOPES.forEach(function (s) {
    var b = el('button', null, s[1]);
    b.type = 'button';
    b.dataset.s = s[0];
    b.addEventListener('click', function () { setScope(s[0]); input.focus(); });
    scopes.appendChild(b);
  });
  function setScope(s) {
    scope = s;
    [].forEach.call(scopes.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.s === s)); });
    search();
  }

  function load() {
    if (!loading) {
      loading = fetch('search-index.json', { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (data) {
          data.forEach(function (e) {
            e.lt = e.t.toLowerCase();
            e.words = e.lt.replace(/[_/-]/g, ' ');
            e.hay = (e.words + ' ' + e.lt + ' ' + e.s + ' ' + e.d + ' ' + (e.p || []).join(' ') + ' ' + (e.x || '')).toLowerCase();
          });
          entries = data;
          search();
        })
        .catch(function () {
          loading = null;
          list.textContent = 'The search index could not be loaded. Close this and try again.';
        });
    }
  }

  // a letter or two missing or skipped: "crt vlan" still finds create_vlan_interface
  function subsequence(needle, hay) {
    var i = 0;
    for (var j = 0; j < hay.length && i < needle.length; j++) if (hay[j] === needle[i]) i++;
    return i === needle.length;
  }

  function scoreTerm(e, term) {
    var best = 0;
    if (e.words.split(' ').indexOf(term) >= 0) best = 40;
    else if (e.words.indexOf(term) === 0) best = 34;
    else if (term.length < 3) best = new RegExp('(^|[^a-z0-9])' + term.replace(/\W/g, '\\$&') + '($|[^a-z0-9])').test(e.hay) ? 6 : 0; // "ip" is not "skip"
    else if ((' ' + e.words).indexOf(' ' + term) >= 0) best = 28;
    else if (e.lt.indexOf(term) >= 0) best = 20;
    else if (e.s.toLowerCase().indexOf(term) >= 0) best = 12;
    else if ((' ' + e.hay).indexOf(' ' + term) >= 0) best = 6;
    else if (e.hay.indexOf(term) >= 0) best = 3;
    else if (term.length > 2 && subsequence(term, e.lt)) best = 2;
    return best;
  }

  function rank(q) {
    var terms = q.toLowerCase().replace(/port[\s-]+forward(ing)?/g, 'port-forward').split(/\s+/).filter(Boolean);
    var whole = terms.join(' '), out = [];
    entries.forEach(function (e) {
      var total = 0;
      for (var i = 0; i < terms.length; i++) {
        var s = scoreTerm(e, terms[i].replace(/_/g, ' '));
        (ALIASES[terms[i]] || []).forEach(function (a) { s = Math.max(s, scoreTerm(e, a) * 0.7); });
        if (!s) return;
        total += terms[i].length < 3 && terms.length > 1 ? s * 0.4 : s; // "ip" narrows, it does not lead
      }
      if (e.lt === whole || e.words === whole || e.lt === whole.replace(/ /g, '_')) total += 100;
      else if (e.words.indexOf(whole) >= 0) total += 25;
      if (e.k === 'category') total += 4;
      if (e.k === 'tool') total += 2;
      if (terms.length > 1 && ALIASES[terms[0]] && /^(create|add)_/.test(e.t)) total += 6; // a task: offer the tool that does it
      out.push([total - e.t.length / 100, e]);
    });
    out.sort(function (a, b) { return b[0] - a[0]; });
    return out.map(function (o) { return o[1]; });
  }

  // nothing typed yet: what is on this page, then the usual starting points
  function suggestions() {
    var here = entries.filter(function (e) { return e.u.split('#')[0] === page && e.k !== 'tool'; }).slice(0, 8);
    var hash = location.hash.slice(1);
    if (page === 'reference.html' && hash) {
      var cat = entries.filter(function (e) { return e.k === 'category' && e.u === page + '#' + hash; })[0];
      if (cat) here = [cat].concat(entries.filter(function (e) { return e.k === 'tool' && e.s === cat.t; }));
    }
    var starts = ['index.html#client', 'index.html#connection-reuse', 'configure.html#claude-code', 'reference.html#safe-mode', 'reference.html#firewall', 'examples.html#workflows'];
    var popular = starts.map(function (u) { return entries.filter(function (e) { return e.u === u; })[0]; }).filter(Boolean);
    return [['On this page', here], ['Start here', popular.filter(function (e) { return here.indexOf(e) < 0; })]];
  }

  function mark(node, text, terms) {
    var lower = text.toLowerCase(), at = -1, len = 0;
    terms.some(function (t) { at = lower.indexOf(t); len = t.length; return at >= 0; });
    if (at < 0) { node.textContent = text; return; }
    node.append(text.slice(0, at), el('mark', null, text.slice(at, at + len)), text.slice(at + len));
  }

  function search() {
    if (!entries) return;
    var q = input.value.trim(), terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    var fits = function (e) { return scope === 'all' || e.k === scope || (scope === 'tool' && e.k === 'category'); };
    var groups;
    if (q) groups = [['', rank(q).filter(fits)]];
    else if (scope === 'all') groups = suggestions();
    else groups = [['', entries.filter(fits)]];

    list.textContent = '';
    shown = [];
    var total = groups.reduce(function (n, g) { return n + g[1].length; }, 0);
    groups.forEach(function (g) {
      var rows = g[1].slice(0, 60 - shown.length);
      if (!rows.length) return;
      if (g[0]) list.appendChild(el('div', 'cp-group', g[0])).setAttribute('role', 'presentation');
      rows.forEach(function (e) {
        var i = shown.push(e) - 1;
        var a = el('a', 'cp-item');
        a.href = e.u;
        a.id = 'cp-' + i;
        a.tabIndex = -1;
        a.setAttribute('role', 'option');
        var name = el('span', 'cp-name');
        mark(name, e.t, terms);
        a.append(el('span', 'cp-kind k-' + e.k, KIND[e.k]), name, el('span', 'cp-where', e.s));
        a.addEventListener('mousemove', function () { select(i, false); });
        a.addEventListener('click', function (ev) { if (!ev.ctrlKey && !ev.metaKey && !ev.shiftKey) dlg.close(); });
        list.appendChild(a);
      });
    });
    count.textContent = !q && scope === 'all' ? '' : total + (total === 1 ? ' result' : ' results') + (total > shown.length ? ', first ' + shown.length + ' shown' : '');
    if (!shown.length) {
      list.appendChild(el('p', 'cp-none', 'Nothing matches “' + q + '”. Try a RouterOS word such as vlan, nat or lease, or a verb such as list or create.'));
    }
    list.scrollTop = 0;
    select(0, false);
  }

  // the context of the highlighted result, and what goes with it
  function describe(e) {
    side.textContent = '';
    if (!e) return;
    side.append(el('div', 'cp-crumb', PATH(e)), el('h2', null, e.t));
    if (e.d) side.appendChild(el('p', null, e.d));
    if (e.p && e.p.length) {
      var p = el('div', 'cp-params');
      e.p.forEach(function (n) { p.appendChild(el('code', null, n)); });
      side.append(el('h3', null, 'Parameters'), p);
    }
    var seen = [e];
    var group = function (title, items) {
      items = items.filter(function (r) { return r && seen.indexOf(r) < 0; }).slice(0, 6);
      if (!items.length) return;
      side.appendChild(el('h3', null, title));
      items.forEach(function (r) {
        seen.push(r);
        var a = el('a', 'cp-rel');
        a.href = r.u;
        a.append(el('span', 'cp-kind k-' + r.k, KIND[r.k]), el('span', null, r.t));
        a.addEventListener('click', function () { dlg.close(); });
        side.appendChild(a);
      });
    };
    var related = (e.r || []).map(function (i) { return entries[i]; });
    if (e.k === 'tool') {
      var noun = e.t.replace(/^[a-z]+_/, '').replace(/s$/, '');
      var same = entries.filter(function (o) { return o.k === 'tool' && o.s === e.s; });
      same.sort(function (a, b) { return (b.t.indexOf(noun) >= 0) - (a.t.indexOf(noun) >= 0); });
      group('Often used with it', same);
      group('Read next', related);
    } else if (e.k === 'category') {
      group('Tools', entries.filter(function (o) { return o.k === 'tool' && o.s === e.t; }));
      group('Read next', related);
    } else {
      group('Also on this page', entries.filter(function (o) { return o.k === e.k && o.s === e.s; }));
    }
  }
  function PATH(e) {
    if (e.k === 'tool') return 'API reference › ' + e.s;
    if (e.k === 'category') return 'API reference › ' + e.s;
    return e.s;
  }

  function select(i, scroll) {
    var old = list.querySelector('[aria-selected="true"]');
    if (old) old.removeAttribute('aria-selected');
    active = shown.length ? (i + shown.length) % shown.length : 0;
    var node = document.getElementById('cp-' + active);
    if (node) {
      node.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', node.id);
      if (scroll) node.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
    describe(shown[active]);
  }

  function open() {
    if (dlg.open) return;
    dlg.showModal();
    input.value = '';
    setScope('all');
    input.focus();
    load();
  }

  trigger.addEventListener('click', open);
  trigger.addEventListener('pointerenter', load);
  dlg.querySelector('.cp-esc').addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  input.addEventListener('input', search);
  input.addEventListener('keydown', function (e) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); select(active + 1, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(active - 1, true); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      var i = SCOPES.map(function (s) { return s[0]; }).indexOf(scope);
      setScope(SCOPES[(i + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length][0]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var a = document.getElementById('cp-' + active);
      if (a) a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: e.ctrlKey, metaKey: e.metaKey }));
    }
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if (dlg.open) dlg.close(); else open(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); open(); }
  });
})();
