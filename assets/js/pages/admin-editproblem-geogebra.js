// assets/js/pages/admin-editproblem-geogebra.js
// GeoGebra drawing panel for the problem editor.
// - deployggb.js / the applet are loaded lazily only when the editor opens GeoGebra.
// - "Upload SVG & insert" exports the active Graphics view as SVG, uploads it to the
//   GitHub images repo through adminUploadImage (returns a jsDelivr URL), then inserts
//   an <img src="...svg"> tag into the statement at the saved cursor position.
(function () {
  'use strict';

  var DEPLOY_URL = 'https://www.geogebra.org/apps/deployggb.js';
  var state = {
    problemId: '',
    textarea: null,
    selection: { start: 0, end: 0 },
    modal: null,
    host: null,
    launchBtn: null,
    loadingEl: null,
    loadingText: null,
    errorEl: null,
    errorText: null,
    retryBtn: null,
    statusEl: null,
    uploadBtn: null,
    uploadLabel: null,
    closeBtn: null,
    cancelBtn: null,
    api: null,
    applet: null,
    deployPromise: null,
    starting: false,
    uploading: false,
    loadTimer: null,
    resizeTimer: null,
    keyHandler: null,
  };

  function setStatus(text, kind) {
    if (!state.statusEl) return;
    state.statusEl.textContent = text || '';
    state.statusEl.className = 'ggb-status' + (kind ? ' ggb-status--' + kind : '');
  }

  function showLoading(text) {
    if (state.loadingText) state.loadingText.textContent = text || 'Loading GeoGebra…';
    if (state.loadingEl) state.loadingEl.hidden = false;
    if (state.errorEl) state.errorEl.hidden = true;
  }

  function hideLoading() {
    if (state.loadingEl) state.loadingEl.hidden = true;
  }

  function showError(message) {
    clearTimeout(state.loadTimer);
    state.starting = false;
    state.api = null;
    hideLoading();
    if (state.errorEl) state.errorEl.hidden = false;
    if (state.errorText) state.errorText.textContent = message || 'GeoGebra failed to load.';
    setUploadReady(false);
  }

  function setUploadReady(ready) {
    if (!state.uploadBtn) return;
    state.uploadBtn.disabled = !ready || state.uploading;
  }

  function loadDeployScript() {
    if (window.GGBApplet) return Promise.resolve();
    if (state.deployPromise) return state.deployPromise;
    state.deployPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = DEPLOY_URL;
      script.async = true;
      var timer = setTimeout(function () {
        reject(new Error('GeoGebra is taking too long to respond. Check your connection and try again.'));
      }, 20000);
      script.onload = function () {
        clearTimeout(timer);
        if (window.GGBApplet) resolve();
        else reject(new Error('GeoGebra loaded, but the GGBApplet API is missing.'));
      };
      script.onerror = function () {
        clearTimeout(timer);
        reject(new Error('Could not load GeoGebra (www.geogebra.org unreachable). Check the network and try again.'));
      };
      document.head.appendChild(script);
    }).catch(function (err) {
      state.deployPromise = null;
      throw err;
    });
    return state.deployPromise;
  }

  function onAppletReady(api) {
    clearTimeout(state.loadTimer);
    state.api = api;
    state.starting = false;
    hideLoading();
    if (state.errorEl) state.errorEl.hidden = true;
    setUploadReady(true);
    setStatus('Ready. Draw your figure, then upload the SVG.', 'ok');
  }

  function ensureApplet() {
    if (state.api) {
      hideLoading();
      if (state.errorEl) state.errorEl.hidden = true;
      setUploadReady(true);
      return;
    }
    if (state.starting) return;
    state.starting = true;
    showLoading('Loading GeoGebra…');
    setUploadReady(false);
    setStatus('Loading GeoGebra — the first load can take a few seconds.', '');
    loadDeployScript().then(function () {
      var host = state.host;
      if (!host) return;
      var rect = host.getBoundingClientRect();
      var width = Math.max(320, Math.floor(rect.width || 900));
      var height = Math.max(340, Math.floor(rect.height || 560));
      host.innerHTML = '';
      var params = {
        appName: 'classic',
        width: width,
        height: height,
        showToolBar: true,
        showAlgebraInput: true,
        showMenuBar: false,
        showResetIcon: true,
        showFullscreenButton: false,
        enableLabelDrags: true,
        enableShiftDragZoom: true,
        enableRightClick: true,
        language: 'en',
        appletOnLoad: function (api) { onAppletReady(api); },
      };
      try {
        state.applet = new window.GGBApplet(params, true);
        state.applet.inject('ggbHost');
        clearTimeout(state.loadTimer);
        state.loadTimer = setTimeout(function () {
          if (!state.api) showError('GeoGebra took too long to load. Check your connection and press Try again.');
        }, 35000);
      } catch (err) {
        showError((err && err.message) || 'Could not start GeoGebra.');
      }
    }).catch(function (err) {
      showError((err && err.message) || 'Could not load GeoGebra.');
    });
  }

  function openModal() {
    if (!state.modal) return;
    state.modal.hidden = false;
    document.body.classList.add('ggb-modal-open');
    ensureApplet();
    if (state.closeBtn) {
      setTimeout(function () { try { state.closeBtn.focus(); } catch (e) {} }, 0);
    }
  }

  function closeModal() {
    if (!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove('ggb-modal-open');
    if (state.launchBtn) {
      try { state.launchBtn.focus(); } catch (e) {}
    }
  }

  function exportSvg() {
    return new Promise(function (resolve, reject) {
      if (!state.api || typeof state.api.exportSVG !== 'function') {
        reject(new Error('GeoGebra is not ready yet.'));
        return;
      }
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('GeoGebra SVG export timed out. Draw a diagram first, then try again.'));
      }, 15000);
      try {
        state.api.exportSVG(function (svg) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (svg === null || svg === undefined) {
            reject(new Error('The active view cannot be exported as SVG (3D views are not supported).'));
            return;
          }
          var text = String(svg).trim();
          if (!text || text.indexOf('<svg') === -1) {
            reject(new Error('Nothing to export yet — draw something in the Graphics view first.'));
            return;
          }
          resolve(text);
        });
      } catch (err) {
        clearTimeout(timer);
        if (!settled) { settled = true; reject(err); }
      }
    });
  }

  function svgToDataUrl(svg) {
    var text = String(svg);
    // Defensive: exported SVGs should be static. Strip scripts / inline event handlers before publishing.
    text = text.replace(/<script[\s\S]*?<\/script>/gi, '');
    text = text.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
    if (!/\bxmlns\s*=/.test(text)) {
      text = text.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    // GeoGebra's exported SVG has a transparent background; add a white plate so diagrams stay
    // readable in dark / scifi problem themes as well (consistent with uploaded raster diagrams).
    text = text.replace(/(<svg\b[^>]*>)/i, '$1<rect data-ggb-background="1" x="0" y="0" width="100%" height="100%" fill="#ffffff"/>');
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return 'data:image/svg+xml;base64,' + btoa(binary);
  }

  function buildSvgHtml(url) {
    var safe = String(url).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return '<img src="' + safe + '" alt="GeoGebra diagram" loading="lazy" style="max-width:66.67%;width:100%;height:auto;display:block;margin:.6rem auto;" />';
  }

  function insertSvgIntoStatement(url) {
    var ta = state.textarea || document.getElementById('editStatement');
    if (!ta) return;
    var start = state.selection && Number.isInteger(state.selection.start) ? state.selection.start : ta.value.length;
    var end = state.selection && Number.isInteger(state.selection.end) ? state.selection.end : start;
    if (start < 0 || start > ta.value.length) start = ta.value.length;
    if (end < start || end > ta.value.length) end = start;
    var html = buildSvgHtml(url);
    var before = ta.value.substring(0, start);
    var after = ta.value.substring(end);
    var needsNL = before.length > 0 && !before.endsWith('\n');
    var insertText = (needsNL ? '\n' : '') + html + '\n';
    ta.value = before + insertText + after;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    var newPos = start + insertText.length;
    state.selection.start = newPos;
    state.selection.end = newPos;
    try { ta.focus({ preventScroll: true }); } catch (e) { try { ta.focus(); } catch (e2) {} }
    try { ta.setSelectionRange(newPos, newPos); } catch (e) {}
    try { ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { try { ta.scrollIntoView(); } catch (e2) {} }
  }

  async function handleUpload() {
    if (state.uploading) return;
    state.uploading = true;
    setUploadReady(false);
    if (state.uploadLabel) state.uploadLabel.textContent = 'Exporting SVG…';
    setStatus('Exporting the current Graphics view…', '');
    try {
      var svg = await exportSvg();
      var dataUrl = svgToDataUrl(svg);
      var approxBytes = Math.floor((dataUrl.length - 'data:image/svg+xml;base64,'.length) * 3 / 4);
      if (approxBytes > 10 * 1024 * 1024) throw new Error('SVG is too large to upload (max 10 MB).');
      if (typeof window.apiCall !== 'function') throw new Error('API client is not available.');
      if (state.uploadLabel) state.uploadLabel.textContent = 'Uploading to GitHub…';
      setStatus('Uploading SVG to GitHub…', '');
      var res = await window.apiCall('/api/problem?action=adminUploadImage', 'POST', {
        image: dataUrl,
        problemId: state.problemId,
      });
      if (!res || !res.success || !res.url) throw new Error((res && res.message) || 'Upload failed');
      if (state.uploadLabel) state.uploadLabel.textContent = 'Inserting…';
      insertSvgIntoStatement(res.url);
      setStatus('SVG uploaded and inserted into the statement.', 'ok');
      if (window.DSHUI && typeof window.DSHUI.toast === 'function') {
        try { window.DSHUI.toast('SVG uploaded to GitHub and inserted into the statement.', 'ok'); } catch (e) {}
      }
      closeModal();
    } catch (err) {
      var message = (err && err.message) || 'Upload failed';
      setStatus(message, 'err');
      if (window.DSHUI && typeof window.DSHUI.toast === 'function') {
        try { window.DSHUI.toast('GeoGebra: ' + message, 'err'); } catch (e) {}
      }
    } finally {
      state.uploading = false;
      if (state.uploadLabel) state.uploadLabel.textContent = 'Upload SVG & insert';
      setUploadReady(!!state.api);
      if (!state.api && state.modal && !state.modal.hidden) { showError('GeoGebra is not ready. Press Try again.'); }
    }
  }

  function onResize() {
    if (!state.api || !state.modal || state.modal.hidden || !state.host) return;
    clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(function () {
      try {
        var r = state.host.getBoundingClientRect();
        if (typeof state.api.setWidth === 'function') state.api.setWidth(Math.floor(r.width));
        if (typeof state.api.setHeight === 'function') state.api.setHeight(Math.floor(r.height));
      } catch (e) {}
    }, 180);
  }

  function cleanup() {
    clearTimeout(state.loadTimer);
    clearTimeout(state.resizeTimer);
    document.body.classList.remove('ggb-modal-open');
    if (state.modal && state.modal.parentNode) state.modal.parentNode.removeChild(state.modal);
    var oldCard = document.getElementById('ggbLaunchCard');
    if (oldCard && oldCard.parentNode) oldCard.parentNode.removeChild(oldCard);
    state.modal = null; state.host = null; state.launchBtn = null; state.loadingEl = null; state.loadingText = null;
    state.errorEl = null; state.errorText = null; state.retryBtn = null; state.statusEl = null;
    state.uploadBtn = null; state.uploadLabel = null; state.closeBtn = null; state.cancelBtn = null;
    state.api = null; state.applet = null; state.starting = false; state.uploading = false;
    try { window.removeEventListener('resize', onResize); } catch (e) {}
    if (state.keyHandler) { try { document.removeEventListener('keydown', state.keyHandler); } catch (e) {} state.keyHandler = null; }
    if (state.textarea && state.track) {
      var evs = ['keyup', 'click', 'select', 'input', 'blur', 'mouseup'];
      evs.forEach(function (ev) { try { state.textarea.removeEventListener(ev, state.track); } catch (e) {} });
    }
  }

  function buildUi() {
    var textarea = state.textarea;
    var selection = { start: textarea.value.length, end: textarea.value.length };
    state.selection = selection;
    function track() {
      if (Number.isInteger(textarea.selectionStart)) selection.start = textarea.selectionStart;
      if (Number.isInteger(textarea.selectionEnd)) selection.end = textarea.selectionEnd;
    }
    state.track = track;
    ['keyup', 'click', 'select', 'input', 'blur', 'mouseup'].forEach(function (ev) {
      textarea.addEventListener(ev, track);
    });

    var card = document.createElement('div');
    card.id = 'ggbLaunchCard';
    card.className = 'ggb-launch-card';
    card.innerHTML = '<div class="ggb-launch-text"><span class="ggb-launch-icon"><i class="fa-solid fa-compass-drafting"></i></span>'
      + '<div><strong>GeoGebra diagram</strong>'
      + '<small>Draw geometry or graphs in GeoGebra, then upload the SVG to GitHub and insert it into the statement in one click.</small></div></div>'
      + '<button type="button" class="pe-btn pe-btn--soft" id="ggbOpenBtn"><i class="fa-solid fa-compass-drafting"></i> Open GeoGebra</button>';
    var panel = document.getElementById('imgUpPanel');
    if (panel && panel.parentNode) panel.insertAdjacentElement('afterend', card);
    else {
      var host = document.querySelector('.pe-card--statement .pe-card-body') || document.getElementById('mainContent');
      if (host) host.appendChild(card);
    }

    var modal = document.createElement('div');
    modal.id = 'ggbModal';
    modal.className = 'ggb-modal';
    modal.hidden = true;
    modal.innerHTML = '<div class="ggb-dialog" role="dialog" aria-modal="true" aria-labelledby="ggbModalTitle">'
      + '<div class="ggb-dialog-head"><div class="ggb-dialog-title"><span class="ggb-logo"><i class="fa-solid fa-compass-drafting"></i></span>'
      + '<div><strong id="ggbModalTitle">GeoGebra diagram</strong>'
      + '<small>Draw your figure, then upload the SVG to GitHub and insert it into the statement.</small></div></div>'
      + '<button type="button" class="ggb-close" id="ggbCloseBtn" aria-label="Close GeoGebra"><i class="fa-solid fa-xmark"></i></button></div>'
      + '<div class="ggb-stage"><div class="ggb-host" id="ggbHost"></div>'
      + '<div class="ggb-overlay" id="ggbLoading"><span class="ggb-spinner" aria-hidden="true"></span><span id="ggbLoadingText">Loading GeoGebra…</span></div>'
      + '<div class="ggb-overlay ggb-overlay--error" id="ggbError" hidden><i class="fa-solid fa-triangle-exclamation"></i><span id="ggbErrorText"></span><button type="button" class="pe-btn pe-btn--sm pe-btn--soft" id="ggbRetryBtn">Try again</button></div></div>'
      + '<div class="ggb-dialog-foot"><span class="ggb-status" id="ggbStatus" role="status" aria-live="polite"></span>'
      + '<div class="ggb-foot-actions"><button type="button" class="pe-btn pe-btn--ghost" id="ggbCancelBtn">Cancel</button>'
      + '<button type="button" class="pe-btn pe-btn--primary" id="ggbUploadBtn" disabled><i class="fa-solid fa-cloud-arrow-up"></i> <span id="ggbUploadLabel">Upload SVG &amp; insert</span></button></div></div>'
      + '</div>';
    document.body.appendChild(modal);

    state.modal = modal;
    state.host = modal.querySelector('#ggbHost');
    state.launchBtn = card.querySelector('#ggbOpenBtn');
    state.loadingEl = modal.querySelector('#ggbLoading');
    state.loadingText = modal.querySelector('#ggbLoadingText');
    state.errorEl = modal.querySelector('#ggbError');
    state.errorText = modal.querySelector('#ggbErrorText');
    state.retryBtn = modal.querySelector('#ggbRetryBtn');
    state.statusEl = modal.querySelector('#ggbStatus');
    state.uploadBtn = modal.querySelector('#ggbUploadBtn');
    state.uploadLabel = modal.querySelector('#ggbUploadLabel');
    state.closeBtn = modal.querySelector('#ggbCloseBtn');
    state.cancelBtn = modal.querySelector('#ggbCancelBtn');

    state.launchBtn.addEventListener('click', openModal);
    state.closeBtn.addEventListener('click', closeModal);
    state.cancelBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    state.retryBtn.addEventListener('click', function () {
      state.api = null;
      state.starting = false;
      if (state.errorEl) state.errorEl.hidden = true;
      ensureApplet();
    });
    state.uploadBtn.addEventListener('click', handleUpload);
    if (state.keyHandler) document.removeEventListener('keydown', state.keyHandler);
    state.keyHandler = function (e) {
      if (e.key === 'Escape' && state.modal && !state.modal.hidden) {
        e.preventDefault();
        closeModal();
      }
    };
    document.addEventListener('keydown', state.keyHandler);
    window.addEventListener('resize', onResize);
  }

  function mount(opts) {
    opts = opts || {};
    var textarea = opts.textarea || document.getElementById('editStatement');
    var problemId = String(opts.problemId || '');
    if (!textarea || !problemId) return;
    if (state.modal && state.problemId === problemId && document.getElementById('ggbModal')) return;
    cleanup();
    state.problemId = problemId;
    state.textarea = textarea;
    buildUi();
  }

  window.MojGeogebraEditor = { mount: mount, _state: state };
})();
