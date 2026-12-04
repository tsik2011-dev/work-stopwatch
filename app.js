(function () {
  'use strict';

  const E = window.WorkStopwatchEngine;
  const engine = E.createEngine();

  let selectedDateKey = E.formatDateKey(Date.now());
  let selectedYearMonth = E.formatYearMonth(Date.now());
  let wakeLockSentinel = null;
  let worker = null;

  // PiP state
  const pipCanvas = document.getElementById('pip-canvas');
  const pipCtx = pipCanvas.getContext('2d');
  const pipVideo = document.getElementById('pip-video');
  let pipStream = null;
  let pipVideoTrack = null;
  let pipAudioCtx = null;

  // Add Category Modal state
  let newCatGroup = 'WORK';
  let newCatEmoji = '📝';
  let newCatColor = '#0ea5e9';

  // Edit Segment Modal state
  let editingSegmentId = null;
  let editingSegmentCatId = null;

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function startWorkerTicker() {
    if (worker) return;
    const workerSrc = `
      let id = null;
      self.onmessage = function(e) {
        if (e.data === 'start' && !id) {
          id = setInterval(function() { self.postMessage('tick'); }, 250);
        } else if (e.data === 'stop' && id) {
          clearInterval(id);
          id = null;
        }
      };
    `;
    const blob = new Blob([workerSrc], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    worker = new Worker(url);
    worker.onmessage = () => renderLive();
    worker.postMessage('start');
  }

  function renderLive() {
    const now = Date.now();
    const snap = engine.getSnapshot(now);
    const todayKey = E.formatDateKey(now);
    const todaySummary = engine.computeDailySummary(todayKey, now);
    const settings = engine.getSettings();

    // Top 4 live metric tiles
    document.getElementById('val-today-work').textContent = E.formatDurationHms(todaySummary.totalWorkMs, false);
    document.getElementById('val-work-streak').textContent = E.formatDurationHms(snap.continuousWorkElapsedMs, false);
    document.getElementById('val-today-break').textContent = E.formatDurationHms(todaySummary.totalBreakMs, false);
    document.getElementById('val-today-other').textContent = E.formatDurationHms(todaySummary.totalOtherMs, false);

    const cWork = document.getElementById('card-today-work');
    const cStreak = document.getElementById('card-work-streak');
    const cBreak = document.getElementById('card-today-break');
    const cOther = document.getElementById('card-today-other');
    cWork.classList.toggle('active-work', snap.isRunning && snap.currentCategory.group === 'WORK');
    cStreak.classList.toggle('active-streak', snap.isRunning && snap.currentCategory.group === 'WORK');
    cBreak.classList.toggle('active-break', snap.isRunning && snap.currentCategory.group === 'BREAK');
    cOther.classList.toggle('active-other', snap.isRunning && snap.currentCategory.group === 'OTHER');

    // Main stopwatch card
    const swCard = document.getElementById('stopwatch-card');
    swCard.style.borderColor = snap.currentCategory.color;

    const badge = document.getElementById('active-cat-badge');
    badge.textContent = `${snap.currentCategory.emoji} ${snap.currentCategory.name} • ラップ #${snap.lapNumber}`;
    badge.style.backgroundColor = snap.currentCategory.color + '44';
    badge.style.border = `1px solid ${snap.currentCategory.color}`;

    const pill = document.getElementById('status-pill');
    if (snap.isRunning) {
      pill.textContent = '● 計測中';
      pill.classList.add('running');
    } else if (snap.isPaused) {
      pill.textContent = '⏸ 一時停止';
      pill.classList.remove('running');
    } else {
      pill.textContent = '待機中';
      pill.classList.remove('running');
    }

    document.getElementById('lap-readout').textContent = E.formatDurationHms(snap.currentLapElapsedMs, true);
    document.getElementById('total-readout').textContent = E.formatDurationHms(snap.totalSessionElapsedMs, false);

    const btnStartPause = document.getElementById('btn-start-pause');
    btnStartPause.textContent = snap.isRunning ? '⏸ 一時停止' : (snap.isPaused ? '▶ 再開' : '▶ スタート');
    btnStartPause.classList.toggle('btn-pause', snap.isRunning);
    btnStartPause.classList.toggle('btn-primary', !snap.isRunning);

    document.getElementById('btn-lap').disabled = !snap.hasActiveSession;
    document.getElementById('btn-stop-reset').disabled = !snap.hasActiveSession;

    const btnBreak = document.getElementById('btn-toggle-break');
    if (snap.currentCategory.group === 'BREAK') {
      btnBreak.textContent = '💼 稼働に戻る';
      btnBreak.classList.remove('btn-outline-amber');
      btnBreak.classList.add('btn-outline-blue');
    } else {
      btnBreak.textContent = '☕ 休憩に切替';
      btnBreak.classList.remove('btn-outline-blue');
      btnBreak.classList.add('btn-outline-amber');
    }

    // Document title live indicator
    document.title = snap.hasActiveSession
      ? `${snap.currentCategory.emoji} ${E.formatCompactTime(snap.currentLapElapsedMs)} | 稼働ログ時計`
      : '稼働ログ時計 - ストップウォッチ＆一日記録';

    // Update PiP Canvas
    drawPipCanvas(snap, todaySummary, settings);

    // Update History if History tab is active and viewing today
    if (document.getElementById('tab-history').classList.contains('active') && selectedDateKey === todayKey) {
      renderHistory(now);
    }
  }

  function renderCategories() {
    const snap = engine.getSnapshot();
    const container = document.getElementById('category-chips');
    container.innerHTML = '';
    for (const cat of engine.getCategories()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip' + (cat.id === snap.currentCategory.id ? ' selected' : '');
      btn.textContent = `${cat.emoji} ${cat.name}`;
      if (cat.id === snap.currentCategory.id) {
        btn.style.backgroundColor = cat.color + '44';
        btn.style.borderColor = cat.color;
      }
      btn.addEventListener('click', () => {
        engine.switchCategory(cat.id);
        renderAll();
      });
      container.appendChild(btn);
    }
  }

  function renderSessionLaps() {
    const laps = engine.getCurrentSessionSegments();
    document.getElementById('session-lap-heading').textContent = `今回セッションのラップ履歴 (${laps.length}件)`;
    const list = document.getElementById('session-laps-list');
    list.innerHTML = '';
    if (laps.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'log-sub';
      empty.textContent = 'まだ記録されたラップはありません。「ラップ (0へ)」またはカテゴリ切替で時刻付きで保存されます。';
      list.appendChild(empty);
      return;
    }
    for (const seg of laps) {
      const item = document.createElement('div');
      item.className = 'log-item';
      item.innerHTML = `
        <div class="log-left">
          <div class="dot" style="background:${seg.color}"></div>
          <div>
            <div class="log-title">#${seg.lapNumber} ${seg.emoji} ${escapeHtml(seg.categoryName)}</div>
            <div class="log-sub">${E.formatWallTime(seg.startWallMs)} 〜 ${E.formatWallTime(seg.endWallMs)}</div>
          </div>
        </div>
        <div class="log-dur">${E.formatDurationHms(seg.durationMs, false)}</div>
      `;
      list.appendChild(item);
    }
  }

  function renderMonthlySection(now) {
    const todayKey = E.formatDateKey(now);
    const currentYm = E.formatYearMonth(now);
    const mSummary = engine.computeMonthlySummary(selectedYearMonth, now);
    const stats = engine.getStorageStats(now);

    document.getElementById('month-title').textContent = E.formatYearMonthDisplay(selectedYearMonth);
    document.getElementById('month-current-badge').style.display = selectedYearMonth === currentYm ? 'block' : 'none';
    document.getElementById('storage-status-pill').textContent =
      `1ヶ月分以上 自動二重保存中${stats.storagePersisted ? ' (保護有効)' : ''} • 記録 ${stats.recordedDays}日 / ${stats.totalSegments}件`;

    document.getElementById('month-work').textContent = E.formatDurationHms(mSummary.totalWorkMs, false);
    document.getElementById('month-avg').textContent =
      `${mSummary.activeWorkDays}日 / ${E.formatCompactTime(mSummary.averageWorkMsPerActiveDay)}`;
    document.getElementById('month-break').textContent = E.formatDurationHms(mSummary.totalBreakMs, false);
    document.getElementById('month-other').textContent = E.formatDurationHms(mSummary.totalOtherMs, false);

    const mBarEl = document.getElementById('month-stacked-bar');
    const mBreakEl = document.getElementById('month-cat-breakdown');
    mBarEl.innerHTML = '';
    mBreakEl.innerHTML = '';

    if (mSummary.totalTrackedMs > 0) {
      for (const ct of mSummary.categoryTotals) {
        const pct = (ct.durationMs / mSummary.totalTrackedMs) * 100;
        const seg = document.createElement('div');
        seg.style.width = `${Math.max(1.5, pct)}%`;
        seg.style.backgroundColor = ct.color;
        mBarEl.appendChild(seg);

        const row = document.createElement('div');
        row.className = 'cat-row';
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="dot" style="background:${ct.color}"></span>
            <span>${ct.emoji} ${escapeHtml(ct.categoryName)}</span>
          </div>
          <div style="font-variant-numeric:tabular-nums;font-weight:700;">
            ${E.formatDurationHms(ct.durationMs, false)} (${Math.round(pct)}%)
          </div>
        `;
        mBreakEl.appendChild(row);
      }
    } else {
      mBreakEl.innerHTML = '<div class="log-sub">この月の記録はまだありません。</div>';
    }

    // 7-column calendar grid
    const gridEl = document.getElementById('month-calendar-grid');
    gridEl.innerHTML = '';
    for (let blank = 0; blank < mSummary.firstWeekday; blank++) {
      const emptyCell = document.createElement('div');
      emptyCell.className = 'cal-cell empty';
      gridEl.appendChild(emptyCell);
    }

    for (const dayInfo of mSummary.days) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cal-cell' +
        (dayInfo.dateKey === todayKey ? ' today' : '') +
        (dayInfo.dateKey === selectedDateKey ? ' selected' : '');

      const workLabel = dayInfo.workMs > 0 ? E.formatTinyDuration(dayInfo.workMs) : '';
      let barHtml = '';
      if (dayInfo.totalMs > 0) {
        const wPct = (dayInfo.workMs / dayInfo.totalMs) * 100;
        const bPct = (dayInfo.breakMs / dayInfo.totalMs) * 100;
        const oPct = (dayInfo.otherMs / dayInfo.totalMs) * 100;
        barHtml = `<div class="cal-mini-bar">` +
          (wPct > 0 ? `<div style="width:${wPct}%;background:#60a5fa"></div>` : '') +
          (bPct > 0 ? `<div style="width:${bPct}%;background:#fbbf24"></div>` : '') +
          (oPct > 0 ? `<div style="width:${oPct}%;background:#a78bfa"></div>` : '') +
          `</div>`;
      } else {
        barHtml = `<div class="cal-mini-bar"></div>`;
      }

      cell.innerHTML = `
        <span class="cal-day-num">${dayInfo.day}</span>
        <span class="cal-work-txt">${workLabel}</span>
        ${barHtml}
      `;
      cell.addEventListener('click', () => {
        selectedDateKey = dayInfo.dateKey;
        renderHistory();
      });
      gridEl.appendChild(cell);
    }
  }

  function renderHistory(nowOverride) {
    const now = nowOverride != null ? nowOverride : Date.now();
    const todayKey = E.formatDateKey(now);
    renderMonthlySection(now);

    const summary = engine.computeDailySummary(selectedDateKey, now);

    document.getElementById('history-date-title').textContent = E.formatDateDisplay(selectedDateKey);
    document.getElementById('history-today-badge').style.display = selectedDateKey === todayKey ? 'block' : 'none';
    const jumpInput = document.getElementById('input-jump-date');
    if (jumpInput && jumpInput.value !== selectedDateKey) {
      jumpInput.value = selectedDateKey;
    }

    // Recent date chips (up to 35 days = >1 month)
    const chipsEl = document.getElementById('recent-dates-chips');
    chipsEl.innerHTML = '';
    for (const dk of engine.getRecentDateKeys(now).slice(0, 35)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip' + (dk === selectedDateKey ? ' selected' : '');
      btn.textContent = dk === todayKey ? '今日' : dk.slice(5);
      if (dk === selectedDateKey) {
        btn.style.backgroundColor = '#1e3a8a';
        btn.style.borderColor = '#60a5fa';
      }
      btn.addEventListener('click', () => {
        selectedDateKey = dk;
        selectedYearMonth = dk.slice(0, 7);
        renderHistory();
      });
      chipsEl.appendChild(btn);
    }

    document.getElementById('hist-work').textContent = E.formatDurationHms(summary.totalWorkMs, false);
    document.getElementById('hist-break').textContent = E.formatDurationHms(summary.totalBreakMs, false);
    document.getElementById('hist-other').textContent = E.formatDurationHms(summary.totalOtherMs, false);

    // Stacked ratio bar & category breakdown
    const barEl = document.getElementById('hist-stacked-bar');
    const breakdownEl = document.getElementById('hist-cat-breakdown');
    barEl.innerHTML = '';
    breakdownEl.innerHTML = '';

    if (summary.totalTrackedMs > 0) {
      for (const ct of summary.categoryTotals) {
        const pct = (ct.durationMs / summary.totalTrackedMs) * 100;
        const seg = document.createElement('div');
        seg.style.width = `${Math.max(1.5, pct)}%`;
        seg.style.backgroundColor = ct.color;
        barEl.appendChild(seg);

        const row = document.createElement('div');
        row.className = 'cat-row';
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="dot" style="background:${ct.color}"></span>
            <span>${ct.emoji} ${escapeHtml(ct.categoryName)} (${E.GROUP_LABELS[ct.group] || ct.group})</span>
          </div>
          <div style="font-variant-numeric:tabular-nums;font-weight:700;">
            ${E.formatDurationHms(ct.durationMs, false)} (${Math.round(pct)}%)
          </div>
        `;
        breakdownEl.appendChild(row);
      }
    } else {
      breakdownEl.innerHTML = '<div class="log-sub">この日の記録はまだありません。</div>';
    }

    // 24h Canvas Timeline
    drawTimelineCanvas(summary.timelineBlocks);

    // Chronological segments list
    document.getElementById('history-log-heading').textContent =
      `時間帯別ログ (${summary.timelineBlocks.length}件 • タップで編集)`;
    const logList = document.getElementById('history-logs-list');
    logList.innerHTML = '';
    for (const blk of summary.timelineBlocks) {
      const item = document.createElement('div');
      item.className = 'log-item' + (blk.isLive ? ' live' : ' clickable');
      if (blk.isLive) item.style.borderColor = blk.color;
      item.innerHTML = `
        <div class="log-left">
          <div class="color-bar" style="background:${blk.color}"></div>
          <div>
            <div class="log-title">
              ${blk.emoji} ${escapeHtml(blk.categoryName)}
              <span style="font-size:10px;padding:1px 6px;border-radius:6px;background:${blk.color}33;margin-left:4px;">
                ${blk.isLive ? '計測中' : (E.GROUP_LABELS[blk.group] || blk.group)}
              </span>
            </div>
            <div class="log-sub">${E.formatWallTime(blk.startWallMs)} 〜 ${E.formatWallTime(blk.endWallMs)}</div>
            ${blk.note ? `<div class="log-note">${escapeHtml(blk.note)}</div>` : ''}
          </div>
        </div>
        <div class="log-dur">${E.formatDurationJa(blk.durationMs)}</div>
      `;
      if (!blk.isLive && blk.segmentId !== 'live') {
        item.addEventListener('click', () => openEditSegmentModal(blk));
      }
      logList.appendChild(item);
    }
  }

  function drawTimelineCanvas(blocks) {
    const canvas = document.getElementById('timeline-canvas');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);

    // 6h vertical guides
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    [360, 720, 1080].forEach((m) => {
      const x = (m / 1440) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    });

    for (const blk of blocks) {
      const x1 = (blk.startMinuteOfDay / 1440) * w;
      const x2 = (blk.endMinuteOfDay / 1440) * w;
      const bw = Math.max(3, x2 - x1);
      ctx.fillStyle = blk.color;
      ctx.fillRect(x1, 6, bw, h - 12);
    }
  }

  function drawPipCanvas(snap, todaySummary, settings) {
    const targetW = settings.pipAspect === 'COMPACT' ? 360 : 476;
    const targetH = 200;
    if (pipCanvas.width !== targetW || pipCanvas.height !== targetH) {
      pipCanvas.width = targetW;
      pipCanvas.height = targetH;
    }

    const w = pipCanvas.width;
    const h = pipCanvas.height;
    const ctx = pipCtx;
    const isBreak = snap.currentCategory.group === 'BREAK';

    // Background
    ctx.fillStyle = isBreak ? '#161106' : '#0b1120';
    ctx.fillRect(0, 0, w, h);

    // Colored top accent bar
    ctx.fillStyle = snap.currentCategory.color;
    ctx.fillRect(0, 0, w, 10);

    // Border
    ctx.strokeStyle = snap.currentCategory.color;
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);

    // Top Header: Category + Lap# + Status
    ctx.fillStyle = isBreak ? '#fde68a' : '#e2e8f0';
    ctx.font = 'bold 21px sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const stateIcon = snap.isRunning ? (isBreak ? '☕休憩中' : '●計測中') : (snap.isPaused ? '⏸停止' : '■待機');
    ctx.fillText(`${snap.currentCategory.emoji} ${snap.currentCategory.name} #${snap.lapNumber}`, 18, 20);

    ctx.textAlign = 'right';
    ctx.fillStyle = snap.isRunning ? (isBreak ? '#fbbf24' : '#34d399') : '#94a3b8';
    ctx.fillText(stateIcon, w - 18, 20);

    // Center Main Readout (Lap Time)
    const lapText = E.formatCompactTime(snap.currentLapElapsedMs);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isBreak ? '#fef3c7' : '#ffffff';
    if (settings.pipDisplayFormat === 'LAP_ONLY') {
      ctx.font = `bold ${w >= 440 ? 96 : 78}px monospace`;
      ctx.fillText(lapText, w / 2, h * 0.56);
    } else {
      ctx.font = `bold ${w >= 440 ? 74 : 60}px monospace`;
      ctx.fillText(lapText, w / 2, h * 0.48);

      // Bottom Line: Total + Work + Break color-coded
      const totalStr = E.formatCompactTime(snap.totalSessionElapsedMs);
      const workStr = E.formatCompactTime(todaySummary.totalWorkMs);
      const breakStr = E.formatCompactTime(todaySummary.totalBreakMs);
      ctx.font = 'bold 18px monospace';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#93c5fd';
      ctx.fillText(`総${totalStr}`, 18, h - 18);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(`稼${workStr}`, w / 2, h - 18);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(`☕休${breakStr}`, w - 18, h - 18);
    }

    // Bottom 3-color proportional bar
    const tracked = todaySummary.totalTrackedMs;
    if (tracked > 0) {
      const wW = (todaySummary.totalWorkMs / tracked) * w;
      const bW = (todaySummary.totalBreakMs / tracked) * w;
      const oW = (todaySummary.totalOtherMs / tracked) * w;
      ctx.fillStyle = '#60a5fa';
      ctx.fillRect(0, h - 6, wW, 6);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(wW, h - 6, bW, 6);
      ctx.fillStyle = '#a78bfa';
      ctx.fillRect(wW + bW, h - 6, oW, 6);
    }

    if (pipVideoTrack && typeof pipVideoTrack.requestFrame === 'function') {
      try {
        pipVideoTrack.requestFrame();
      } catch (_) {}
    }
  }

  function ensurePipStream(settings) {
    if (!pipStream) {
      pipStream = pipCanvas.captureStream(settings.pipCoexistAudio ? 4 : 4);
      pipVideoTrack = pipStream.getVideoTracks()[0] || null;
    }

    // Manage optional silent audio track for MediaSession controls
    const existingAudioTracks = pipStream.getAudioTracks();
    if (settings.pipCoexistAudio) {
      existingAudioTracks.forEach((t) => {
        pipStream.removeTrack(t);
        t.stop();
      });
      pipVideo.muted = true;
    } else {
      if (existingAudioTracks.length === 0) {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            pipAudioCtx = pipAudioCtx || new AC();
            if (pipAudioCtx.state === 'suspended') pipAudioCtx.resume();
            const osc = pipAudioCtx.createOscillator();
            const gain = pipAudioCtx.createGain();
            gain.gain.value = 0.00001;
            const dest = pipAudioCtx.createMediaStreamDestination();
            osc.connect(gain);
            gain.connect(dest);
            osc.start();
            dest.stream.getAudioTracks().forEach((t) => pipStream.addTrack(t));
          }
        } catch (_) {}
      }
      pipVideo.muted = false;
      setupMediaSessionHandlers();
    }

    if (pipVideo.srcObject !== pipStream) {
      pipVideo.srcObject = pipStream;
    }
  }

  function setupMediaSessionHandlers() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: '稼働ログ時計',
        artist: '⏮休憩切替 / ⏯停止再開 / ⏭ラップ0',
        album: 'WorkStopwatch'
      });
      navigator.mediaSession.setActionHandler('play', () => {
        engine.startOrResume();
        renderAll();
        try { pipVideo.play(); } catch (_) {}
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        engine.pause();
        renderAll();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        engine.lap();
        renderAll();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        engine.toggleBreak();
        renderAll();
      });
    } catch (_) {}
  }

  async function togglePictureInPicture() {
    const btn = document.getElementById('btn-toggle-pip');
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      btn.textContent = '🖼️ 時計横ミニ小窓 (PiP) を表示';
      btn.classList.remove('active');
      return;
    }

    if (!document.pictureInPictureEnabled || typeof pipVideo.requestPictureInPicture !== 'function') {
      showToast('このブラウザは小窓(PiP)に非対応です。AndroidのChromeでお試しください。');
      return;
    }

    const settings = engine.getSettings();
    renderLive();
    ensurePipStream(settings);

    try {
      await pipVideo.play();
      await pipVideo.requestPictureInPicture();
      btn.textContent = '🖼️ ミニ小窓 (PiP) を閉じる';
      btn.classList.add('active');
      showToast('小窓を開きました。ピンチ縮小して時計横へドラッグできます');
    } catch (err) {
      showToast('小窓を開けませんでした: ' + (err && err.message ? err.message : err));
    }
  }

  function renderSettings() {
    const s = engine.getSettings();
    document.querySelectorAll('input[name="pip-audio-mode"]').forEach((r) => {
      const checked = (r.value === 'coexist') === s.pipCoexistAudio;
      r.checked = checked;
      r.closest('.radio-row').classList.toggle('checked', checked);
    });
    document.querySelectorAll('input[name="pip-fmt"]').forEach((r) => {
      const checked = r.value === s.pipDisplayFormat;
      r.checked = checked;
      r.closest('.radio-row').classList.toggle('checked', checked);
    });
    document.querySelectorAll('input[name="pip-aspect"]').forEach((r) => {
      const checked = r.value === s.pipAspect;
      r.checked = checked;
      r.closest('.radio-row').classList.toggle('checked', checked);
    });
    document.getElementById('chk-wakelock').checked = Boolean(s.wakeLockEnabled);
  }

  async function syncWakeLock(enabled) {
    if (!('wakeLock' in navigator)) return;
    try {
      if (enabled && !wakeLockSentinel) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
      } else if (!enabled && wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch (_) {}
  }

  function openAddCategoryModal() {
    document.getElementById('input-cat-name').value = '';
    const groups = [
      { id: 'WORK', label: '稼働' },
      { id: 'BREAK', label: '休憩' },
      { id: 'OTHER', label: 'その他' }
    ];
    const gWrap = document.getElementById('add-cat-group-chips');
    gWrap.innerHTML = '';
    groups.forEach((g) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (newCatGroup === g.id ? ' selected' : '');
      b.textContent = g.label;
      if (newCatGroup === g.id) { b.style.backgroundColor = '#1e3a8a'; b.style.borderColor = '#60a5fa'; }
      b.onclick = () => { newCatGroup = g.id; openAddCategoryModal(); };
      gWrap.appendChild(b);
    });

    const emojis = ['📝', '💻', '📖', '🎓', '🏃', '☕', '🍱', '🚃', '🧹', '🎯'];
    const eWrap = document.getElementById('add-cat-emoji-chips');
    eWrap.innerHTML = '';
    emojis.forEach((em) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (newCatEmoji === em ? ' selected' : '');
      b.textContent = em;
      if (newCatEmoji === em) { b.style.backgroundColor = '#1e3a8a'; b.style.borderColor = '#60a5fa'; }
      b.onclick = () => { newCatEmoji = em; openAddCategoryModal(); };
      eWrap.appendChild(b);
    });

    const colors = ['#2563eb', '#0d9488', '#0ea5e9', '#d97706', '#16a34a', '#7c3aed', '#ec4899'];
    const cWrap = document.getElementById('add-cat-color-chips');
    cWrap.innerHTML = '';
    colors.forEach((col) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.width = '28px';
      b.style.height = '28px';
      b.style.borderRadius = '50%';
      b.style.backgroundColor = col;
      b.style.border = newCatColor === col ? '2.5px solid #fff' : '1px solid #475569';
      b.style.cursor = 'pointer';
      b.onclick = () => { newCatColor = col; openAddCategoryModal(); };
      cWrap.appendChild(b);
    });

    document.getElementById('modal-add-cat').classList.add('open');
  }

  function openEditSegmentModal(blk) {
    editingSegmentId = blk.segmentId;
    editingSegmentCatId = blk.categoryId;
    document.getElementById('edit-seg-time-range').textContent =
      `${E.formatWallTime(blk.startWallMs)} 〜 ${E.formatWallTime(blk.endWallMs)} (${E.formatDurationJa(blk.durationMs)})`;
    document.getElementById('input-edit-seg-note').value = blk.note || '';
    renderEditSegCats();
    document.getElementById('modal-edit-seg').classList.add('open');
  }

  function renderEditSegCats() {
    const wrap = document.getElementById('edit-seg-cat-chips');
    wrap.innerHTML = '';
    for (const cat of engine.getCategories()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (cat.id === editingSegmentCatId ? ' selected' : '');
      b.textContent = `${cat.emoji} ${cat.name}`;
      if (cat.id === editingSegmentCatId) {
        b.style.backgroundColor = cat.color + '44';
        b.style.borderColor = cat.color;
      }
      b.onclick = () => {
        editingSegmentCatId = cat.id;
        renderEditSegCats();
      };
      wrap.appendChild(b);
    }
  }

  function downloadTextFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderAll() {
    renderCategories();
    renderLive();
    renderSessionLaps();
    renderHistory();
    renderSettings();
  }

  function bindEvents() {
    // Bottom Navigation
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === target));
        if (target === 'tab-history') renderHistory();
      });
    });

    // Stopwatch controls
    document.getElementById('btn-start-pause').addEventListener('click', () => {
      engine.toggleStartPause();
      renderAll();
    });
    document.getElementById('btn-lap').addEventListener('click', () => {
      engine.lap();
      renderAll();
      showToast('ラップを記録し、区間時間を0から再スタートしました');
    });
    document.getElementById('btn-toggle-break').addEventListener('click', () => {
      engine.toggleBreak();
      renderAll();
    });
    document.getElementById('btn-stop-reset').addEventListener('click', () => {
      document.getElementById('modal-stop-confirm').classList.add('open');
    });
    document.getElementById('btn-cancel-stop').addEventListener('click', () => {
      document.getElementById('modal-stop-confirm').classList.remove('open');
    });
    document.getElementById('btn-confirm-stop').addEventListener('click', () => {
      document.getElementById('modal-stop-confirm').classList.remove('open');
      engine.stopAndResetSession();
      renderAll();
      showToast('セッションを保存してリセットしました');
    });

    // PiP button
    document.getElementById('btn-toggle-pip').addEventListener('click', togglePictureInPicture);
    pipVideo.addEventListener('leavepictureinpicture', () => {
      const btn = document.getElementById('btn-toggle-pip');
      btn.textContent = '🖼️ 時計横ミニ小窓 (PiP) を表示';
      btn.classList.remove('active');
    });

    // Add Category Modal
    document.getElementById('btn-open-add-cat').addEventListener('click', openAddCategoryModal);
    document.getElementById('btn-cancel-add-cat').addEventListener('click', () => {
      document.getElementById('modal-add-cat').classList.remove('open');
    });
    document.getElementById('btn-save-add-cat').addEventListener('click', () => {
      const name = document.getElementById('input-cat-name').value;
      if (engine.addCategory(name, newCatGroup, newCatColor, newCatEmoji)) {
        document.getElementById('modal-add-cat').classList.remove('open');
        renderAll();
      }
    });

    // Monthly Calendar & Date Nav & Exports
    document.getElementById('btn-prev-month').addEventListener('click', () => {
      selectedYearMonth = E.shiftYearMonth(selectedYearMonth, -1);
      selectedDateKey = selectedYearMonth + '-01';
      renderHistory();
    });
    document.getElementById('btn-next-month').addEventListener('click', () => {
      selectedYearMonth = E.shiftYearMonth(selectedYearMonth, 1);
      selectedDateKey = selectedYearMonth + '-01';
      renderHistory();
    });
    document.getElementById('btn-this-month').addEventListener('click', () => {
      const now = Date.now();
      selectedYearMonth = E.formatYearMonth(now);
      selectedDateKey = E.formatDateKey(now);
      renderHistory();
    });
    document.getElementById('input-jump-date').addEventListener('change', (ev) => {
      if (ev.target.value) {
        selectedDateKey = ev.target.value;
        selectedYearMonth = selectedDateKey.slice(0, 7);
        renderHistory();
      }
    });
    document.getElementById('btn-prev-day').addEventListener('click', () => {
      selectedDateKey = E.shiftDateKey(selectedDateKey, -1);
      selectedYearMonth = selectedDateKey.slice(0, 7);
      renderHistory();
    });
    document.getElementById('btn-next-day').addEventListener('click', () => {
      selectedDateKey = E.shiftDateKey(selectedDateKey, 1);
      selectedYearMonth = selectedDateKey.slice(0, 7);
      renderHistory();
    });
    document.getElementById('btn-export-month-csv').addEventListener('click', () => {
      downloadTextFile(`稼働ログ_${selectedYearMonth}.csv`, engine.exportCsv(selectedYearMonth), 'text/csv;charset=utf-8');
      showToast(`${E.formatYearMonthDisplay(selectedYearMonth)}のCSVをダウンロードしました`);
    });
    document.getElementById('btn-export-csv').addEventListener('click', () => {
      downloadTextFile(`稼働ログ_全期間_${E.formatDateKey(Date.now())}.csv`, engine.exportCsv(), 'text/csv;charset=utf-8');
      showToast('全期間のCSVをダウンロードしました');
    });
    document.getElementById('btn-export-json').addEventListener('click', () => {
      downloadTextFile(`work_stopwatch_backup_${E.formatDateKey(Date.now())}.json`, engine.exportJsonBackup(), 'application/json');
      showToast('バックアップJSONを保存しました');
    });
    document.getElementById('btn-import-json').addEventListener('click', () => {
      document.getElementById('file-import-json').click();
    });
    document.getElementById('file-import-json').addEventListener('change', (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const count = engine.importJsonBackup(reader.result);
          renderAll();
          showToast(`バックアップを読み込みました（全${count}件）`);
        } catch (err) {
          showToast('読込エラー: ' + err.message);
        }
      };
      reader.readAsText(file);
      ev.target.value = '';
    });

    // Edit Segment Modal
    document.getElementById('btn-cancel-edit-seg').addEventListener('click', () => {
      document.getElementById('modal-edit-seg').classList.remove('open');
    });
    document.getElementById('btn-save-edit-seg').addEventListener('click', () => {
      const note = document.getElementById('input-edit-seg-note').value;
      engine.updateSegment(editingSegmentId, editingSegmentCatId, note);
      document.getElementById('modal-edit-seg').classList.remove('open');
      renderAll();
    });
    document.getElementById('btn-delete-seg').addEventListener('click', () => {
      engine.deleteSegment(editingSegmentId);
      document.getElementById('modal-edit-seg').classList.remove('open');
      renderAll();
      showToast('記録を削除しました');
    });

    // Settings
    document.querySelectorAll('input[name="pip-audio-mode"]').forEach((r) => {
      r.addEventListener('change', () => {
        engine.updateSettings({ pipCoexistAudio: r.value === 'coexist' });
        if (pipStream) ensurePipStream(engine.getSettings());
        renderSettings();
      });
    });
    document.querySelectorAll('input[name="pip-fmt"]').forEach((r) => {
      r.addEventListener('change', () => {
        engine.updateSettings({ pipDisplayFormat: r.value });
        renderSettings();
        renderLive();
      });
    });
    document.querySelectorAll('input[name="pip-aspect"]').forEach((r) => {
      r.addEventListener('change', () => {
        engine.updateSettings({ pipAspect: r.value });
        renderSettings();
        renderLive();
      });
    });
    document.getElementById('chk-wakelock').addEventListener('change', (ev) => {
      const enabled = ev.target.checked;
      engine.updateSettings({ wakeLockEnabled: enabled });
      syncWakeLock(enabled);
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && engine.getSettings().wakeLockEnabled) {
        syncWakeLock(true);
      }
      renderLive();
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  bindEvents();
  renderAll();
  startWorkerTicker();
  registerServiceWorker();
  engine.hydrateFromPersistentStorage().then((restored) => {
    renderAll();
    if (restored) showToast('保存済みの履歴データを復元しました');
  });
  if (engine.getSettings().wakeLockEnabled) {
    syncWakeLock(true);
  }
})();
