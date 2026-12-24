// charge.js —— 用 token 換時間；reduce 依遊玩 streak T 的增長比率乘上呼叫要求時長
//
// 左邊：滑條選要花多少 token（每 10,000 = 1 分鐘，沿用 count 的購買倍率），綠色 Confirm 兌換。
// 右邊：時間顯示 + 要求扣除分鐘數滑條（換算實扣）+ 紅色 Confirm。
// reduce：要求 X 秒 → 實扣 X × (1 + growthRate(T_before)) 秒，成功後 T++；冷卻 5 分鐘。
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
  const reduceSlider = $('reduceSlider');
  const reduceLabel = $('reduceLabel');
  const reduceT = $('reduceT');
  const reduceNote = $('reduceNote');
  const reduceBtn = $('reduceBtn');

  let state = null;
  let busy = false;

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
    return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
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
    // state.nextCostSeconds 是目前 T 下「要求 1 分鐘」的實扣秒數。
    const actualPerMinute = Number(state.nextCostSeconds) || 60;
    const maxMin = Math.floor((Number(state.seconds || 0) + 1e-6) / actualPerMinute);
    reduceSlider.max = String(maxMin);
    reduceSlider.disabled = maxMin < 1;
    let current = Number(reduceSlider.value) || 0;
    if (current < 1 && maxMin >= 1) current = 1;
    if (current > maxMin) current = maxMin;
    reduceSlider.value = String(current);
    updateReducePreview();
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

  function updateReducePreview() {
    const requestedMinutes = Number(reduceSlider.value) || 0;
    const multiplier = Number(state.nextChargeMultiplier) || 1;
    const actualMinutes = requestedMinutes * multiplier;
    const actualSeconds = actualMinutes * 60;
    const t = Number(state.playTime) || 0;
    reduceT.textContent = 'T = ' + t + ' · ×' + multiplier.toFixed(2);
    reduceLabel.textContent = requestedMinutes > 0
      ? '-' + fmtMinutes(requestedMinutes) + ' min requested → -' + fmtMinutes(actualMinutes) + ' min'
      : '-0 min';
    reduceNote.textContent = 'Actual deduction = requested time × (1 + ' + (Number(state.nextGrowthRate) || 0).toFixed(2) + '). Growth accelerates after T = 30; more than 5 minutes idle resets T before the next call.';
    reduceBtn.disabled = busy || requestedMinutes < 1 || actualSeconds > Number(state.seconds || 0) + 1e-6;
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
      try {
        const t = await API.get('/api/token');
        if (window.updateTopbarTokens) window.updateTopbarTokens(t.daily, t.global);
      } catch (e) { /* non-critical */ }
      if (window.DSHUI) DSHUI.toast(res.message || 'Time added', 'ok');
    } catch (e) {
      if (window.DSHUI) DSHUI.toast(e.message || 'Failed to buy', 'err');
    } finally {
      busy = false;
      buyBtn.textContent = 'Confirm';
      updateBuyPreview();
      updateReducePreview();
    }
  }

  async function reduce() {
    if (busy) return;
    const requestedMinutes = Number(reduceSlider.value) || 0;
    if (requestedMinutes < 1) return;
    const before = Number(state.seconds) || 0;
    const multiplier = Number(state.nextChargeMultiplier) || 1;
    const actualSeconds = requestedMinutes * 60 * multiplier;
    if (actualSeconds > before + 1e-6) {
      if (window.DSHUI) DSHUI.toast('Not enough time', 'err');
      updateReducePreview();
      return;
    }

    // 樂觀更新：先按目前倍率扣 UI，最終數字以伺服器回應為準。
    state.seconds = Math.max(0, before - actualSeconds);
    reduceSlider.value = '0';
    renderTime();
    busy = true;
    reduceBtn.disabled = true;
    reduceBtn.textContent = 'Confirming…';

    try {
      const res = await API.post('/api/charge', { action: 'reduce', minutes: requestedMinutes });
      if (!res.success) throw new Error(res.message || 'Failed');
      state = Object.assign({}, state, res);
      render();
      if (window.DSHUI) DSHUI.toast(res.message || 'Time removed', 'ok');
    } catch (e) {
      state.seconds = before;
      renderTime();
      if (window.DSHUI) DSHUI.toast(e.message || 'Failed to charge', 'err');
    } finally {
      busy = false;
      reduceBtn.textContent = 'Confirm';
      renderReduce();
      updateBuyPreview();
    }
  }

  // ── 綁定 ──

  buySlider.addEventListener('input', updateBuyPreview);
  reduceSlider.addEventListener('input', updateReducePreview);
  buyBtn.addEventListener('click', buy);
  reduceBtn.addEventListener('click', reduce);

  Page.ready(async () => {
    await load();
  });
})();
