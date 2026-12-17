// assets/js/core/api.js
//
// 统一的 API 请求封装（新代码请用这个，不要再裸写 fetch）。
//
//   const data = await API.get('/api/problem?id=HA0001');
//   const res  = await API.post('/api/submit', { problemId, answer });
//
// 失败时抛 API.ApiError，字段：status / code / message / detail / requestId / url
// 5xx 的提示由 core/net.js 自动弹出，这里不重复弹。
//
// 注意：旧的 window.apiCall() 仍然保留（auth.js 里），不要混用。

(function () {
  'use strict';
  if (window.API) return;
  var inflightGet = Object.create(null);
  var DEFAULT_GET_TIMEOUT_MS = 20000;

  function getToken() {
    try {
      if (typeof window.getToken === 'function') return window.getToken();
      return localStorage.getItem('auth_token') || '';
    } catch (e) { return ''; }
  }

  function ApiError(info) {
    this.name = 'ApiError';
    this.status = info.status;
    this.code = info.code || ('HTTP_' + info.status);
    this.message = info.message || '请求失败';
    this.detail = info.detail || '';
    this.requestId = info.requestId || '';
    this.url = info.url || '';
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;
  ApiError.prototype.toString = function () {
    return this.code + ' (HTTP ' + this.status + '): ' + this.message;
  };

  function buildError(res, body, url) {
    return new ApiError({
      status: res.status,
      code: body && body.code,
      message: (body && (body.message || body.error)) || ('请求失败 (HTTP ' + res.status + ')'),
      detail: (body && body.detail) || '',
      requestId: (body && body.requestId) || '',
      url: url.split('?')[0]
    });
  }

  async function call(path, opts) {
    opts = opts || {};
    var method = String(opts.method || 'GET').toUpperCase();
    var headers = Object.assign({}, opts.headers || {});
    var token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;

    var init = {
      method: method,
      headers: headers,
      credentials: opts.credentials || 'same-origin'
    };

    // 只读请求默认 20 秒超时，防止数据库/上游卡死时调用方永久等待；写请求默认不限时。
    // opts.timeoutMs 可覆盖（0 表示关闭），opts.signal 可用于页面切换/输入取消。
    var timeoutMs = opts.timeoutMs === undefined ? (method === 'GET' ? DEFAULT_GET_TIMEOUT_MS : 0) : Number(opts.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) timeoutMs = 0;
    var controller = null, timer = null, timedOut = false, external = opts.signal || null, onAbort = null;
    if (typeof AbortController === 'function' && (timeoutMs > 0 || external)) {
      controller = new AbortController();
      if (timeoutMs > 0) timer = setTimeout(function () { timedOut = true; controller.abort(); }, timeoutMs);
      if (external) {
        onAbort = function () { try { controller.abort(); } catch (e) {} };
        if (external.aborted) onAbort(); else if (external.addEventListener) external.addEventListener('abort', onAbort, { once: true });
      }
      init.signal = controller.signal;
    }

    if (opts.body !== undefined && opts.body !== null) {
      if (opts.raw) {
        init.body = opts.body;
      } else {
        headers['Content-Type'] = headers['Content-Type'] || 'application/json';
        init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      }
    }

    var res;
    try {
      try {
        res = await fetch(path, init);
      } catch (e) {
        var aborted = !!(e && e.name === 'AbortError');
        var code = timedOut ? 'TIMEOUT' : (aborted ? 'ABORTED' : 'NETWORK');
        throw new ApiError({
          status: code, code: code,
          message: timedOut ? '请求超时，请稍后重试' : (aborted ? '请求已取消' : '网络请求失败'),
          detail: String(e && e.message || e), url: path
        });
      }

    var text = '';
    try { text = await res.text(); } catch (e) {
      if (timedOut || (external && external.aborted)) {
        var readCode = timedOut ? 'TIMEOUT' : 'ABORTED';
        throw new ApiError({ status: readCode, code: readCode, message: timedOut ? '请求超时，请稍后重试' : '请求已取消', detail: String(e && e.message || e), url: path });
      }
      /* 读取失败但未超时：保留旧行为，交给上层按空响应处理 */
    }
    var body = null;
    if (text) { try { body = JSON.parse(text); } catch (e) { body = null; } }

    if (!res.ok) throw buildError(res, body, path);
    if (body === null) {
      // 非 JSON 响应（少见），返回原文本，交给调用方判断
      return text;
    }

    // 功课闸门：手上有未完成的强制作业时，提交别的题会拿到这个码。
    // 在这里统一拦，是因为提交通路有五六处调用点，逐个加会漏。
    if (body && body.code === 'MUST_DO') {
      try {
        var hw = body.homework || {};
        var go = hw.redirect || '/homework';
        // 给用户看一眼再跳，否则会以为页面抽风了
        if (typeof window.showToast === 'function') {
          window.showToast(body.message || 'Finish your assignment first', 'warn');
        }
        setTimeout(function () { window.location.href = go; }, 900);
      } catch (e) { /* 跳转失败就让调用方自己去处理 */ }
    }

      return body;
    } finally {
      if (timer) clearTimeout(timer);
      if (external && onAbort && external.removeEventListener) external.removeEventListener('abort', onAbort);
    }
  }

  function get(path, opts) {
    opts = opts || {};
    if (opts.dedupe === false || opts.signal || opts.raw) return call(path, Object.assign({}, opts, { method: 'GET' }));
    var token = getToken();
    var key = (token ? token.slice(-12) : 'anon') + '|' + path;
    if (inflightGet[key]) return inflightGet[key];
    var pending = call(path, Object.assign({}, opts, { method: 'GET' }));
    inflightGet[key] = pending;
    var clear = function () { if (inflightGet[key] === pending) delete inflightGet[key]; };
    pending.then(clear, clear);
    return pending;
  }

  window.API = {
    ApiError: ApiError,
    call: call,
    get: get,
    post: function (p, body, o) { return call(p, Object.assign({ method: 'POST', body: body }, o || {})); },
    put: function (p, body, o) { return call(p, Object.assign({ method: 'PUT', body: body }, o || {})); },
    del: function (p, o) { return call(p, Object.assign({ method: 'DELETE' }, o || {})); },
    token: getToken
  };
})();
