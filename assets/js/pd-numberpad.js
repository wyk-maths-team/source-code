// assets/js/pd-numberpad.js — math numberpad always shown with the Text answer input.
// Markup lives in pd-script.js (#wbNumberpad inside the Text pane); this module hydrates the keys and
// inserts mathjs-compatible text at the answer input's caret. The input stays freely editable (keyboard/touch),
// and existing autosave + preview run via the input event.
(function () {
  'use strict';

  const KEYS = [
    { label: '7', insert: '7' }, { label: '8', insert: '8' }, { label: '9', insert: '9' },
    { label: '÷', insert: '/', title: 'Divide (/)', cls: 'wbn-key--op', aria: 'Divide' },
    { label: '⌫', action: 'backspace', title: 'Backspace', cls: 'wbn-key--sci', aria: 'Backspace' },

    { label: '4', insert: '4' }, { label: '5', insert: '5' }, { label: '6', insert: '6' },
    { label: '×', insert: '*', title: 'Multiply (*)', cls: 'wbn-key--op', aria: 'Multiply' },
    { label: 'C', action: 'clear', title: 'Clear answer', cls: 'wbn-key--clear', aria: 'Clear answer' },

    { label: '1', insert: '1' }, { label: '2', insert: '2' }, { label: '3', insert: '3' },
    { label: '−', insert: '-', title: 'Minus (-)', cls: 'wbn-key--op', aria: 'Minus' },
    { label: '√', insert: 'sqrt()', caretBack: 1, title: 'Square root — inserts sqrt()', cls: 'wbn-key--sci', aria: 'Square root' },

    { label: '0', insert: '0' }, { label: '.', insert: '.' },
    { label: '(', insert: '(' }, { label: ')', insert: ')' },
    { label: '+', insert: '+', title: 'Plus (+)', cls: 'wbn-key--op', aria: 'Plus' },

    { label: 'π', insert: 'pi', title: 'Pi — inserts pi', cls: 'wbn-key--sci', aria: 'Pi' },
    { label: '^', insert: '^', title: 'Power (^)', cls: 'wbn-key--op', aria: 'Power' },
    { label: 'sin', insert: 'sin()', caretBack: 1, title: 'Sine in radians — inserts sin()', cls: 'wbn-key--sci', aria: 'Sine' },
    { label: 'cos', insert: 'cos()', caretBack: 1, title: 'Cosine in radians — inserts cos()', cls: 'wbn-key--sci', aria: 'Cosine' },
    { label: 'tan', insert: 'tan()', caretBack: 1, title: 'Tangent in radians — inserts tan()', cls: 'wbn-key--sci', aria: 'Tangent' },

    { label: 'e', insert: 'e', title: "Euler's number — inserts e", cls: 'wbn-key--sci', aria: "Euler's number" },
    { label: 'ln', insert: 'ln()', caretBack: 1, title: 'Natural log — inserts ln()', cls: 'wbn-key--sci', aria: 'Natural log' },
    { label: 'log', insert: 'log()', caretBack: 1, title: 'Base-10 log — inserts log()', cls: 'wbn-key--sci', aria: 'Log base 10' },
    { label: '←', action: 'left', title: 'Move cursor left', cls: 'wbn-key--sci', aria: 'Move cursor left' },
    { label: '→', action: 'right', title: 'Move cursor right', cls: 'wbn-key--sci', aria: 'Move cursor right' },
  ];

  function buildHost(host) {
    if (!host || host.dataset.wbnReady === '1') return host;
    host.textContent = '';

    const head = document.createElement('div');
    head.className = 'wbn-head';
    const title = document.createElement('span');
    title.className = 'wbn-title';
    const icon = document.createElement('i');
    icon.className = 'fas fa-calculator';
    icon.setAttribute('aria-hidden', 'true');
    title.appendChild(icon);
    title.appendChild(document.createTextNode('Number pad'));
    const hint = document.createElement('span');
    hint.className = 'wbn-hint';
    hint.textContent = 'Tap keys to type maths — the preview converts it to a decimal for you.';
    head.appendChild(title);
    head.appendChild(hint);

    const grid = document.createElement('div');
    grid.className = 'wbn-grid';
    for (const k of KEYS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wbn-key' + (k.cls ? ' ' + k.cls : '');
      b.textContent = k.label;
      if (k.title) b.title = k.title;
      if (k.aria) b.setAttribute('aria-label', k.aria);
      if (k.action) {
        b.dataset.wbnAction = k.action;
      } else {
        b.dataset.wbnInsert = k.insert;
        if (k.caretBack) b.dataset.wbnCaretBack = String(k.caretBack);
      }
      grid.appendChild(b);
    }
    host.appendChild(head);
    host.appendChild(grid);
    host.dataset.wbnReady = '1';
    return host;
  }

  function hydrate() {
    const host = document.getElementById('wbNumberpad');
    if (host) buildHost(host);
  }

  function getInput() { return document.getElementById('answerInput'); }

  function notifyInput(input) {
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function placeCaret(input, pos, wasFocused) {
    if (wasFocused) {
      try { input.focus({ preventScroll: true }); } catch (e) { try { input.focus(); } catch (e2) {} }
    }
    const p = Math.max(0, Math.min(input.value.length, pos));
    try { input.setSelectionRange(p, p); } catch (e) {}
  }

  function applyKey(btn) {
    const input = getInput();
    if (!input || input.disabled) return;
    const wasFocused = document.activeElement === input;
    let start = Number.isInteger(input.selectionStart) ? input.selectionStart : input.value.length;
    let end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
    if (start > input.value.length) start = input.value.length;
    if (end > input.value.length) end = input.value.length;
    if (end < start) end = start;
    const action = btn.dataset.wbnAction;

    if (action === 'left' || action === 'right') {
      let pos;
      if (start !== end) pos = action === 'left' ? start : end;
      else pos = action === 'left' ? Math.max(0, start - 1) : Math.min(input.value.length, end + 1);
      placeCaret(input, pos, wasFocused);
      return;
    }
    if (action === 'clear') {
      if (!input.value) return;
      input.value = '';
      notifyInput(input);
      placeCaret(input, 0, wasFocused);
      return;
    }
    if (action === 'backspace') {
      if (start === end) {
        if (start === 0) return;
        start -= 1;
      }
      input.value = input.value.slice(0, start) + input.value.slice(end);
      notifyInput(input);
      placeCaret(input, start, wasFocused);
      return;
    }

    const insert = btn.dataset.wbnInsert;
    if (!insert) return;
    const caretBack = Number(btn.dataset.wbnCaretBack) || 0;
    input.value = input.value.slice(0, start) + insert + input.value.slice(end);
    notifyInput(input);
    placeCaret(input, start + insert.length - caretBack, wasFocused);
  }

  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('#wbNumberpad button') : null;
    if (!btn) return;
    e.preventDefault();
    applyKey(btn);
  });
  // Keep focus / caret inside the answer box while clicking the keypad with a mouse.
  document.addEventListener('mousedown', function (e) {
    if (e.target && e.target.closest && e.target.closest('#wbNumberpad button')) e.preventDefault();
  });

  window.MojNumberpad = { hydrate, applyKey };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hydrate);
  else hydrate();
  document.addEventListener('pd:page-rendered', hydrate);
})();
