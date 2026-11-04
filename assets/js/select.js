/* ==========================================================================
   Paramorph — styled dropdowns
   Progressively enhances every <select>: the native element stays in the DOM
   (so forms, values and change events keep working) and a custom trigger +
   listbox is drawn on top. Supports keyboard, type-to-filter and dialogs.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function () {
  'use strict';
  const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const protoIdx = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
  const CHEV = '<svg class="ds__chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5"/></svg>';
  let open = null; // { select, trigger, pop, items, active }

  function labelOf(sel) {
    const o = sel.options[sel.selectedIndex];
    return o ? o.textContent : '';
  }

  function enhance(sel) {
    if (sel.__ds || sel.multiple || sel.size > 1 || sel.closest('[data-native-select]')) return;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ds' + (sel.classList.contains('select') ? ' select' : '');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    const aria = sel.getAttribute('aria-label') || (sel.id && document.querySelector(`label[for="${sel.id}"]`)?.textContent.trim());
    if (aria) trigger.setAttribute('aria-label', aria);
    trigger.innerHTML = `<span class="ds__label"></span>${CHEV}`;
    sel.after(trigger);
    sel.classList.add('ds-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.__ds = trigger;

    const sync = () => {
      trigger.querySelector('.ds__label').textContent = labelOf(sel);
      trigger.disabled = sel.disabled;
      trigger.title = labelOf(sel);
    };
    sel.__dsSync = sync;
    // keep the trigger in sync when code sets .value / .selectedIndex directly
    Object.defineProperty(sel, 'value', { configurable: true, get() { return proto.get.call(this); }, set(v) { proto.set.call(this, v); sync(); } });
    Object.defineProperty(sel, 'selectedIndex', { configurable: true, get() { return protoIdx.get.call(this); }, set(v) { protoIdx.set.call(this, v); sync(); } });
    new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
    sel.addEventListener('change', sync);
    sync();

    trigger.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); open && open.select === sel ? close() : show(sel); });
    trigger.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(sel); }
    });
  }

  function show(sel) {
    close();
    const trigger = sel.__ds;
    const host = trigger.closest('dialog[open]') || document.body;
    const pop = document.createElement('div');
    pop.className = 'ds-pop';
    pop.setAttribute('role', 'listbox');
    const many = sel.options.length > 10;
    pop.innerHTML = (many ? '<input class="ds-pop__filter" type="text" placeholder="Filter…" aria-label="Filter options">' : '') +
      '<div class="ds-pop__list"></div>';
    host.appendChild(pop);
    const list = pop.querySelector('.ds-pop__list');
    const opts = Array.from(sel.options);
    list.innerHTML = opts.map((o, i) => {
      const grp = o.parentElement.tagName === 'OPTGROUP' && o === o.parentElement.firstElementChild ? `<div class="ds-pop__group">${o.parentElement.label}</div>` : '';
      return `${grp}<div class="ds-opt${o.selected ? ' is-sel' : ''}${o.disabled ? ' is-dis' : ''}" role="option" data-i="${i}" aria-selected="${o.selected}"><span></span></div>`;
    }).join('');
    list.querySelectorAll('.ds-opt span').forEach((s, k) => { s.textContent = opts[+s.parentElement.dataset.i].textContent; });
    open = { select: sel, trigger, pop, active: sel.selectedIndex };
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('is-open');
    place();
    setActive(Math.max(0, sel.selectedIndex), true);

    pop.addEventListener('mousedown', (e) => e.preventDefault());
    pop.addEventListener('click', (e) => {
      const o = e.target.closest('.ds-opt'); if (!o || o.classList.contains('is-dis')) return;
      choose(+o.dataset.i);
    });
    pop.addEventListener('mousemove', (e) => { const o = e.target.closest('.ds-opt'); if (o) setActive(+o.dataset.i); });
    const filter = pop.querySelector('.ds-pop__filter');
    if (filter) {
      filter.addEventListener('input', () => {
        const q = filter.value.toLowerCase();
        let first = -1;
        list.querySelectorAll('.ds-opt').forEach((o) => {
          const hit = o.textContent.toLowerCase().includes(q);
          o.hidden = !hit; if (hit && first < 0) first = +o.dataset.i;
        });
        if (first >= 0) setActive(first, true);
      });
      filter.addEventListener('keydown', onKey);
      setTimeout(() => filter.focus({ preventScroll: true }), 0);
    } else {
      pop.tabIndex = -1;
      pop.addEventListener('keydown', onKey);
      setTimeout(() => pop.focus({ preventScroll: true }), 0);
    }
  }

  function visibleItems() { return Array.from(open.pop.querySelectorAll('.ds-opt:not([hidden]):not(.is-dis)')); }

  function setActive(i, scroll) {
    if (!open) return;
    open.active = i;
    open.pop.querySelectorAll('.ds-opt').forEach((o) => o.classList.toggle('is-active', +o.dataset.i === i));
    const el = open.pop.querySelector(`.ds-opt[data-i="${i}"]`);
    if (el && scroll) el.scrollIntoView({ block: 'nearest' });
  }

  let typed = '', typedT;
  function onKey(e) {
    if (!open) return;
    e.stopPropagation(); // keep app shortcuts (R, T, U…) from firing while the list is open
    const items = visibleItems();
    const pos = items.findIndex((o) => +o.dataset.i === open.active);
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = items[Math.min(items.length - 1, pos + 1)]; if (n) setActive(+n.dataset.i, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const n = items[Math.max(0, pos - 1)]; if (n) setActive(+n.dataset.i, true); }
    else if (e.key === 'Home') { e.preventDefault(); if (items[0]) setActive(+items[0].dataset.i, true); }
    else if (e.key === 'End') { e.preventDefault(); if (items.length) setActive(+items[items.length - 1].dataset.i, true); }
    else if (e.key === 'Enter') { e.preventDefault(); if (open.active >= 0) choose(open.active); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); const t = open.trigger; close(); t.focus(); }
    else if (e.key.length === 1 && !e.target.matches('input')) {
      clearTimeout(typedT); typed += e.key.toLowerCase(); typedT = setTimeout(() => { typed = ''; }, 600);
      const hit = items.find((o) => o.textContent.toLowerCase().startsWith(typed));
      if (hit) setActive(+hit.dataset.i, true);
    }
  }

  function choose(i) {
    const { select, trigger } = open;
    const changed = select.selectedIndex !== i;
    select.selectedIndex = i;
    close();
    trigger.focus({ preventScroll: true });
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function place() {
    if (!open) return;
    const r = open.trigger.getBoundingClientRect(), pop = open.pop;
    const w = Math.max(r.width, 200);
    pop.style.minWidth = w + 'px';
    pop.style.maxWidth = Math.max(w, Math.min(360, innerWidth - 16)) + 'px';
    const ph = Math.min(pop.scrollHeight, 340);
    const below = innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < ph && above > below;
    pop.style.maxHeight = Math.max(140, Math.min(340, up ? above : below)) + 'px';
    let left = r.left;
    const pw = pop.offsetWidth;
    if (left + pw > innerWidth - 8) left = Math.max(8, innerWidth - 8 - pw);
    pop.style.left = left + 'px';
    pop.style.top = up ? '' : (r.bottom + 4) + 'px';
    pop.style.bottom = up ? (innerHeight - r.top + 4) + 'px' : '';
    pop.classList.toggle('is-up', up);
  }

  function close() {
    if (!open) return;
    open.trigger.setAttribute('aria-expanded', 'false');
    open.trigger.classList.remove('is-open');
    open.pop.remove();
    open = null;
  }

  document.addEventListener('mousedown', (e) => { if (open && !open.pop.contains(e.target) && e.target !== open.trigger && !open.trigger.contains(e.target)) close(); }, true);
  window.addEventListener('resize', close);
  document.addEventListener('scroll', (e) => { if (open && !open.pop.contains(e.target)) place(); }, true);
  document.addEventListener('close', close, true); // a <dialog> closing

  function scan(root) { (root.querySelectorAll ? root.querySelectorAll('select') : []).forEach(enhance); if (root.tagName === 'SELECT') enhance(root); }
  function init() {
    scan(document);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); }))).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
