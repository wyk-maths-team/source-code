// charge.js —— 用 token 換時間；reduce 依遊玩 streak T 動態扣時
//
// 左邊：滑條選要花多少 token（每 10,000 = 1 分鐘，沿用 count 的購買倍率），綠色 Confirm 兌換。
// 右邊：時間顯示 + 下一次 charge 的動態扣費 + 紅色 Charge 按鈕。
// reduce 每次成功呼叫扣 chargeCostMinutes(T_before) 分鐘，成功後 T++；冷卻 5 分鐘。
(function () {
  'use strict';

  Page.boot({ title: 'Charge', requireAuth: true, skeleton: true });

  const COST_PER_MINUTE = 10000;

  const $ = (id) => document.getElementById(id);

  const buySlider = $('buySlider');
  const buyTokens = $('buyTokens');
  const buyPreview = $('buyPreview');
  const buyNote = $('buyNote');
  const buyBtn = $('buyBtn');

  const timeDisplay = $('timeDisplay');
  const timeSub = $('timeSub');
  const reduceLabel = $('reduceLabel');
  const reduceT = $('reduceT');
  const reduceNote = $('reduceNote');
  const reduceBtn = $('reduceBtn');

  let state = null;
  let busy = false;

  // 「？小時 ？分鐘 ？秒」：值為 0 的部分不顯示
  function fmtDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const parts = [];
    if (h) parts.push(h + 'h');
    if (m) parts.push(m + 'm');
    if (sec || !parts.length) parts.push(sec + 's');
    return parts.join(' ');
  }

  function fmtTokens(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtMinutes(n) {
    return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
  }

  // ── 渲染 ──

  function renderTime() {
    timeDisplay.textContent = fmtDuration(state.seconds);
    timeSub.textContent = 'Your banked time';
  }

  function renderBuy() {
    const maxTokens = Math.floor((Number(state.global) || 0) / COST_PER_MINUTE) * COST_PER_MINUTE;
    buySlider.max = String(maxTokens);
    buySlider.step = String(COST_PER_MINUTE);
    buySlider.disabled = maxTokens < COST_PER_MINUTE;
    if (Number(buySlider.value) > maxTokens) buySlider.value = maxTokens;

    buyNote.textContent = state.global < COST_PER_MINUTE
      ? 'Not enough global tokens yet (need ' + fmtTokens(COST_PER_MINUTE) + ').'
      : 'Next purchase ×' + state.nextMultiplier.toFixed(2) +
        ' · ' + fmtTokens(COST_PER_MINUTE) + ' tokens = ' +
        fmtDuration(COST_PER_MINUTE / COST_PER_MINUTE * state.nextMultiplier * 60);

    updateBuyPreview();
  }

  function renderReduce() {
    const t = Number(state.playTime) || 0;
    const cost = Number(state.nextCostMinutes) || 1;
    const enough = Number(state.seconds || 0) + 1e-6 >= Number(state.nextCostSeconds || cost * 60);
    reduceT.textContent = 'Play streak T = ' + t;
    reduceLabel.textContent = '-' + fmtMinutes(cost) + ' min';
    reduceNote.textContent = 'Cost grows 10% per consecutive play minute and accelerates after T = 30. Idle for more than 5 minutes resets T to 0 before the next charge.';
    reduceBtn.disabled = busy || !enough;
  }

  function render() {
    renderTime();
    renderBuy();
    renderReduce();
  }

  function updateBuyPreview() {
    const tokens = Number(buySlider.value) || 0;
    const seconds = (tokens / COST_PER_MINUTE) * (state.nextMultiplier || 1) * 60;

    buyTokens.textContent = fmtTokens(tokens) + ' / ' + fmtTokens(state.global) + ' tokens';
    buyPreview.textContent = '+' + fmtDuration(seconds);
    buyBtn.disabled = busy || tokens < COST_PER_MINUTE;
  }

  // ── 動作 ──

  async function load() {
    try {
      const data = await API.get('/api/charge');
      if (!data.success) throw new Error(data.message || 'Failed to load');
      state = data;
      render();
    } catch (e) {
      if (window.DSHUI) DSHUI.toast(e.message || 'Failed to load', 'err');
      buyNote.textContent = 'Failed to load. Try refreshing.';
    } finally {
      Page.hideSkeleton();
    }
  }

  async function buy() {
    if (busy) return;
    const tokens = Number(buySlider.value) || 0;
    if (tokens < COST_PER_MINUTE) return;

    busy = true;
    buyBtn.disabled = true;
    buyBtn.textContent = 'Confirming…';

    try {
      const res = await API.post('/api/charge', { action: 'buy', tokens });
      if (!res.success) throw new Error(res.message || 'Failed');

      state = Object.assign({}, state, res);
      buySlider.value = '0';
      render();

      // 頂欄餘額同步
      try {
        const t = await API.get('/api/token');
        if (window.updateTopbarTokens) window.updateTopbarTokens(t.daily, t.global);
      } catch (e) { /* 不影響 */ }

      if (window.DSHUI) DSHUI.toast(res.message || 'Time added', 'ok');
    } catch (e) {
      if (window.DSHUI) DSHUI.toast(e.message || 'Failed to buy', 'err');
    } finally {
      busy = false;
      buyBtn.textContent = 'Confirm';
      updateBuyPreview();
      renderReduce();
    }
  }

  async function reduce() {
    if (busy) return;
    const before = Number(state.seconds) || 0;
    const delta = Number(state.nextCostSeconds) || 60;
    if (delta > before + 1e-6) {
      if (window.DSHUI) DSHUI.toast('Not enough time', 'err');
      renderReduce();
      return;
    }

    // 樂觀更新：先扣 UI，金額由伺服器下一次回應校正
    state.seconds = Math.max(0, before - delta);
    renderTime();

    busy = true;
    reduceBtn.disabled = true;
    reduceBtn.textContent = 'Charging…';

    try {
      const res = await API.post('/api/charge', { action: 'reduce' });
      if (!res.success) throw new Error(res.message || 'Failed');
      state = Object.assign({}, state, res);
      render();
      if (window.DSHUI) DSHUI.toast(res.message || 'Time removed', 'ok');
    } catch (e) {
      // 失敗回滾
      state.seconds = before;
      renderTime();
      if (window.DSHUI) DSHUI.toast(e.message || 'Failed to charge', 'err');
    } finally {
      busy = false;
      reduceBtn.textContent = 'Charge';
      renderReduce();
      updateBuyPreview();
    }
  }

  // ── 綁定 ──

  buySlider.addEventListener('input', updateBuyPreview);
  buyBtn.addEventListener('click', buy);
  reduceBtn.addEventListener('click', reduce);

  Page.ready(async () => {
    await load();
  });
})();
