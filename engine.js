(function (global) {
  'use strict';

  const STORAGE_KEYS = {
    ACTIVE: 'work_sw_active_v1',
    SEGMENTS: 'work_sw_segments_v1',
    CATEGORIES: 'work_sw_categories_v1',
    SETTINGS: 'work_sw_settings_v1'
  };

  const GROUP_LABELS = {
    WORK: '稼働',
    BREAK: '休憩',
    OTHER: 'その他'
  };

  const DEFAULT_CATEGORIES = [
    { id: 'work_job', name: '仕事', group: 'WORK', color: '#2563eb', emoji: '💼', builtIn: true },
    { id: 'work_study', name: '勉強', group: 'WORK', color: '#0d9488', emoji: '📚', builtIn: true },
    { id: 'work_focus', name: '作業・研究', group: 'WORK', color: '#4f46e5', emoji: '🛠️', builtIn: true },
    { id: 'break_rest', name: '休憩', group: 'BREAK', color: '#d97706', emoji: '☕', builtIn: true },
    { id: 'break_meal', name: '食事・仮眠', group: 'BREAK', color: '#16a34a', emoji: '🍙', builtIn: true },
    { id: 'other_misc', name: 'その他・移動', group: 'OTHER', color: '#7c3aed', emoji: '📌', builtIn: true }
  ];

  const DEFAULT_SETTINGS = {
    pipCoexistAudio: true,     // true = muted video-only stream (won't pause YouTube/Spotify)
    pipDisplayFormat: 'LAP_AND_TOTAL', // LAP_ONLY | LAP_AND_TOTAL | LAP_AND_DAILY_WORK
    pipAspect: 'SLIM',         // SLIM (476x200) | COMPACT (360x200)
    wakeLockEnabled: false
  };

  function createMemoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    };
  }

  function makeId(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDateKey(wallMs) {
    const d = new Date(wallMs);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function formatYearMonth(wallMs) {
    const d = new Date(wallMs);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function formatYearMonthDisplay(ym) {
    const parts = String(ym).split('-').map(Number);
    if (parts.length !== 2 || parts.some(isNaN)) return ym;
    return `${parts[0]}年${pad2(parts[1])}月`;
  }

  function shiftYearMonth(ym, deltaMonths) {
    const parts = String(ym).split('-').map(Number);
    const d = new Date(parts[0], (parts[1] - 1) + deltaMonths, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function formatTinyDuration(ms) {
    const totalMin = Math.floor(Math.max(0, ms) / 60000);
    if (totalMin <= 0) {
      return ms >= 1000 ? `${Math.floor(ms / 1000)}s` : '';
    }
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h > 0) return m > 0 ? `${h}h${pad2(m)}` : `${h}h`;
    return `${m}m`;
  }

  function formatDateDisplay(dateKey) {
    const parts = String(dateKey).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return dateKey;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const days = ['日', '月', '火', '水', '木', '金', '土'];
    return `${parts[0]}/${pad2(parts[1])}/${pad2(parts[2])} (${days[d.getDay()]})`;
  }

  function shiftDateKey(dateKey, deltaDays) {
    const parts = String(dateKey).split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    d.setDate(d.getDate() + deltaDays);
    return formatDateKey(d.getTime());
  }

  function formatWallTime(wallMs) {
    const d = new Date(wallMs);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatDurationHms(ms, includeTenths) {
    const safe = Math.max(0, Math.floor(ms));
    const totalSec = Math.floor(safe / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const tenths = Math.floor((safe % 1000) / 100);
    const base = `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    return includeTenths ? `${base}.${tenths}` : base;
  }

  function formatCompactTime(ms) {
    const safe = Math.max(0, Math.floor(ms));
    const totalSec = Math.floor(safe / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  }

  function formatDurationJa(ms) {
    const safe = Math.max(0, Math.floor(ms));
    const totalSec = Math.floor(safe / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}時間${pad2(m)}分${pad2(s)}秒`;
    if (m > 0) return `${m}分${pad2(s)}秒`;
    return `${s}秒`;
  }

  function splitIntervalByMidnight(startWallMs, endWallMs) {
    if (endWallMs <= startWallMs) return [];
    const slices = [];
    let cursor = startWallMs;
    while (cursor < endWallMs) {
      const curDate = new Date(cursor);
      const dayStart = new Date(curDate.getFullYear(), curDate.getMonth(), curDate.getDate()).getTime();
      const nextDayStart = new Date(curDate.getFullYear(), curDate.getMonth(), curDate.getDate() + 1).getTime();
      const sliceEnd = Math.min(endWallMs, nextDayStart);
      slices.push({
        dateKey: formatDateKey(cursor),
        sliceStartWallMs: cursor,
        sliceEndWallMs: sliceEnd,
        durationMs: sliceEnd - cursor,
        startMinuteOfDay: Math.max(0, Math.min(1440, (cursor - dayStart) / 60000)),
        endMinuteOfDay: Math.max(0, Math.min(1440, (sliceEnd - dayStart) / 60000))
      });
      cursor = sliceEnd;
    }
    return slices;
  }

  function createIdbMirror() {
    const hasIdb = typeof indexedDB !== 'undefined';
    let dbPromise = null;

    function getDb() {
      if (!hasIdb) return Promise.resolve(null);
      if (!dbPromise) {
        dbPromise = new Promise((resolve) => {
          try {
            const req = indexedDB.open('work_stopwatch_idb', 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('kv')) {
                db.createObjectStore('kv', { keyPath: 'key' });
              }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch (_) {
            resolve(null);
          }
        });
      }
      return dbPromise;
    }

    async function put(key, val) {
      const db = await getDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put({ key, val });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    }

    async function get(key) {
      const db = await getDb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('kv', 'readonly');
          const req = tx.objectStore('kv').get(key);
          req.onsuccess = () => resolve(req.result ? req.result.val : null);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }

    return { put, get };
  }

  function createEngine(storageOverride) {
    const storage = storageOverride || (typeof localStorage !== 'undefined' ? localStorage : createMemoryStorage());
    const idb = storageOverride ? null : createIdbMirror();
    let storagePersisted = false;

    function loadJson(key, fallback) {
      try {
        const raw = storage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) {
        return fallback;
      }
    }

    function saveJson(key, val) {
      storage.setItem(key, JSON.stringify(val));
      if (idb) {
        idb.put(key, val);
      }
    }

    let categories = loadJson(STORAGE_KEYS.CATEGORIES, null);
    if (!Array.isArray(categories) || categories.length === 0) {
      categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
      saveJson(STORAGE_KEYS.CATEGORIES, categories);
    }

    let segments = loadJson(STORAGE_KEYS.SEGMENTS, []);
    if (!Array.isArray(segments)) segments = [];

    let settings = { ...DEFAULT_SETTINGS, ...loadJson(STORAGE_KEYS.SETTINGS, {}) };

    let activeState = loadJson(STORAGE_KEYS.ACTIVE, null);
    if (!activeState || typeof activeState !== 'object') {
      activeState = {
        isRunning: false,
        isPaused: false,
        sessionId: '',
        lapNumber: 1,
        currentCategoryId: 'work_job',
        lastWorkCategoryId: 'work_job',
        lapAccumulatedMs: 0,
        totalSessionAccumulatedMs: 0,
        continuousWorkAccumulatedMs: 0,
        activeSliceStartWallMs: 0
      };
    }

    function getCategoryById(id) {
      return categories.find((c) => c.id === id) || categories[0] || DEFAULT_CATEGORIES[0];
    }

    function persistActive() {
      saveJson(STORAGE_KEYS.ACTIVE, activeState);
    }

    function persistSegments() {
      saveJson(STORAGE_KEYS.SEGMENTS, segments);
    }

    function getSnapshot(nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      const cat = getCategoryById(activeState.currentCategoryId);
      const runningDelta = activeState.isRunning && activeState.activeSliceStartWallMs > 0
        ? Math.max(0, now - activeState.activeSliceStartWallMs)
        : 0;
      const workDelta = activeState.isRunning && cat.group === 'WORK' ? runningDelta : 0;
      const totalElapsed = activeState.totalSessionAccumulatedMs + runningDelta;

      return {
        isRunning: activeState.isRunning,
        isPaused: activeState.isPaused,
        hasActiveSession: activeState.isRunning || activeState.isPaused || totalElapsed > 0,
        sessionId: activeState.sessionId,
        lapNumber: activeState.lapNumber,
        currentCategory: cat,
        lastWorkCategoryId: activeState.lastWorkCategoryId,
        currentLapElapsedMs: activeState.lapAccumulatedMs + runningDelta,
        totalSessionElapsedMs: totalElapsed,
        continuousWorkElapsedMs: activeState.continuousWorkAccumulatedMs + workDelta,
        activeSliceStartWallMs: activeState.activeSliceStartWallMs
      };
    }

    function commitSliceIfRunning(now) {
      if (!activeState.isRunning || activeState.activeSliceStartWallMs <= 0) return null;
      const delta = Math.max(0, now - activeState.activeSliceStartWallMs);
      if (delta < 200) return null;
      const cat = getCategoryById(activeState.currentCategoryId);
      const seg = {
        id: makeId('seg'),
        sessionId: activeState.sessionId,
        lapNumber: activeState.lapNumber,
        categoryId: cat.id,
        categoryName: cat.name,
        group: cat.group,
        color: cat.color,
        emoji: cat.emoji,
        startWallMs: activeState.activeSliceStartWallMs,
        endWallMs: now,
        durationMs: delta,
        note: ''
      };
      segments.push(seg);
      persistSegments();
      return seg;
    }

    function startOrResume(nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      if (activeState.isRunning) return getSnapshot(now);
      const cat = getCategoryById(activeState.currentCategoryId);
      if (!activeState.sessionId) activeState.sessionId = makeId('sess');
      if (cat.group === 'WORK') activeState.lastWorkCategoryId = cat.id;
      activeState.isRunning = true;
      activeState.isPaused = false;
      activeState.activeSliceStartWallMs = now;
      persistActive();
      return getSnapshot(now);
    }

    function pause(nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      if (!activeState.isRunning) return getSnapshot(now);
      const delta = Math.max(0, now - activeState.activeSliceStartWallMs);
      const cat = getCategoryById(activeState.currentCategoryId);
      commitSliceIfRunning(now);
      activeState.isRunning = false;
      activeState.isPaused = true;
      activeState.lapAccumulatedMs += delta;
      activeState.totalSessionAccumulatedMs += delta;
      if (cat.group === 'WORK') {
        activeState.continuousWorkAccumulatedMs += delta;
      }
      activeState.activeSliceStartWallMs = 0;
      persistActive();
      return getSnapshot(now);
    }

    function toggleStartPause(nowWallMs) {
      return activeState.isRunning ? pause(nowWallMs) : startOrResume(nowWallMs);
    }

    function lap(nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      if (!activeState.isRunning && !activeState.isPaused && activeState.totalSessionAccumulatedMs === 0) {
        return getSnapshot(now);
      }
      const delta = activeState.isRunning ? Math.max(0, now - activeState.activeSliceStartWallMs) : 0;
      const cat = getCategoryById(activeState.currentCategoryId);
      if (activeState.isRunning) {
        commitSliceIfRunning(now);
      }
      activeState.lapNumber += 1;
      activeState.lapAccumulatedMs = 0;
      activeState.totalSessionAccumulatedMs += delta;
      if (activeState.isRunning && cat.group === 'WORK') {
        activeState.continuousWorkAccumulatedMs += delta;
      }
      activeState.activeSliceStartWallMs = activeState.isRunning ? now : 0;
      persistActive();
      return getSnapshot(now);
    }

    function switchCategory(newCategoryId, nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      const nextCat = getCategoryById(newCategoryId);
      if (nextCat.id === activeState.currentCategoryId) return getSnapshot(now);

      const prevCat = getCategoryById(activeState.currentCategoryId);
      const delta = activeState.isRunning ? Math.max(0, now - activeState.activeSliceStartWallMs) : 0;
      if (activeState.isRunning) {
        commitSliceIfRunning(now);
      }
      const hadProgress = activeState.isRunning || activeState.isPaused || activeState.totalSessionAccumulatedMs > 0;
      if (hadProgress && activeState.lapAccumulatedMs + delta > 0) {
        activeState.lapNumber += 1;
      }
      activeState.totalSessionAccumulatedMs += delta;
      activeState.lapAccumulatedMs = 0;

      if (nextCat.group !== 'WORK') {
        activeState.continuousWorkAccumulatedMs = 0;
      } else if (prevCat.group === 'WORK') {
        activeState.continuousWorkAccumulatedMs += delta;
      } else {
        activeState.continuousWorkAccumulatedMs = 0;
      }

      activeState.currentCategoryId = nextCat.id;
      if (nextCat.group === 'WORK') {
        activeState.lastWorkCategoryId = nextCat.id;
      }
      activeState.activeSliceStartWallMs = activeState.isRunning ? now : 0;
      persistActive();
      return getSnapshot(now);
    }

    function toggleBreak(nowWallMs) {
      const cur = getCategoryById(activeState.currentCategoryId);
      if (cur.group === 'BREAK') {
        const lastWork = categories.find((c) => c.id === activeState.lastWorkCategoryId && c.group === 'WORK')
          || categories.find((c) => c.group === 'WORK')
          || DEFAULT_CATEGORIES[0];
        return switchCategory(lastWork.id, nowWallMs);
      }
      const firstBreak = categories.find((c) => c.group === 'BREAK') || DEFAULT_CATEGORIES[3];
      return switchCategory(firstBreak.id, nowWallMs);
    }

    function stopAndResetSession(nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      if (activeState.isRunning) {
        commitSliceIfRunning(now);
      }
      activeState = {
        isRunning: false,
        isPaused: false,
        sessionId: '',
        lapNumber: 1,
        currentCategoryId: activeState.currentCategoryId,
        lastWorkCategoryId: activeState.lastWorkCategoryId,
        lapAccumulatedMs: 0,
        totalSessionAccumulatedMs: 0,
        continuousWorkAccumulatedMs: 0,
        activeSliceStartWallMs: 0
      };
      persistActive();
      return getSnapshot(now);
    }

    function addCategory(name, group, color, emoji) {
      const clean = String(name || '').trim();
      if (!clean) return null;
      const cat = {
        id: makeId('cat'),
        name: clean,
        group: GROUP_LABELS[group] ? group : 'WORK',
        color: color || '#0ea5e9',
        emoji: (emoji || '🏷️').trim(),
        builtIn: false
      };
      categories.push(cat);
      saveJson(STORAGE_KEYS.CATEGORIES, categories);
      return cat;
    }

    function updateSegment(segmentId, newCategoryId, note) {
      const idx = segments.findIndex((s) => s.id === segmentId);
      if (idx === -1) return false;
      const cat = getCategoryById(newCategoryId);
      segments[idx] = {
        ...segments[idx],
        categoryId: cat.id,
        categoryName: cat.name,
        group: cat.group,
        color: cat.color,
        emoji: cat.emoji,
        note: String(note || '')
      };
      persistSegments();
      return true;
    }

    function deleteSegment(segmentId) {
      const before = segments.length;
      segments = segments.filter((s) => s.id !== segmentId);
      if (segments.length !== before) {
        persistSegments();
        return true;
      }
      return false;
    }

    function getCurrentSessionSegments() {
      if (!activeState.sessionId) return [];
      return segments
        .filter((s) => s.sessionId === activeState.sessionId)
        .slice()
        .sort((a, b) => b.startWallMs - a.startWallMs);
    }

    function computeDailySummary(dateKey, nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      let totalWorkMs = 0;
      let totalBreakMs = 0;
      let totalOtherMs = 0;
      const catTotalsMap = new Map();
      const timelineBlocks = [];

      function addBlock(seg, isLive) {
        const slices = splitIntervalByMidnight(seg.startWallMs, seg.endWallMs);
        for (const sl of slices) {
          if (sl.dateKey !== dateKey) continue;
          if (seg.group === 'WORK') totalWorkMs += sl.durationMs;
          else if (seg.group === 'BREAK') totalBreakMs += sl.durationMs;
          else totalOtherMs += sl.durationMs;

          const existing = catTotalsMap.get(seg.categoryId);
          if (existing) {
            existing.durationMs += sl.durationMs;
          } else {
            catTotalsMap.set(seg.categoryId, {
              categoryId: seg.categoryId,
              categoryName: seg.categoryName,
              group: seg.group,
              color: seg.color,
              emoji: seg.emoji,
              durationMs: sl.durationMs
            });
          }

          timelineBlocks.push({
            segmentId: seg.id,
            lapNumber: seg.lapNumber,
            categoryId: seg.categoryId,
            categoryName: seg.categoryName,
            group: seg.group,
            color: seg.color,
            emoji: seg.emoji,
            startWallMs: sl.sliceStartWallMs,
            endWallMs: sl.sliceEndWallMs,
            durationMs: sl.durationMs,
            startMinuteOfDay: sl.startMinuteOfDay,
            endMinuteOfDay: sl.endMinuteOfDay,
            note: seg.note || '',
            isLive
          });
        }
      }

      for (const seg of segments) {
        addBlock(seg, false);
      }

      if (activeState.isRunning && activeState.activeSliceStartWallMs > 0 && now > activeState.activeSliceStartWallMs) {
        const cat = getCategoryById(activeState.currentCategoryId);
        addBlock(
          {
            id: 'live',
            lapNumber: activeState.lapNumber,
            categoryId: cat.id,
            categoryName: cat.name,
            group: cat.group,
            color: cat.color,
            emoji: cat.emoji,
            startWallMs: activeState.activeSliceStartWallMs,
            endWallMs: now,
            note: ''
          },
          true
        );
      }

      timelineBlocks.sort((a, b) => a.startWallMs - b.startWallMs);
      const categoryTotals = Array.from(catTotalsMap.values()).sort((a, b) => b.durationMs - a.durationMs);

      return {
        dateKey,
        totalWorkMs,
        totalBreakMs,
        totalOtherMs,
        totalTrackedMs: totalWorkMs + totalBreakMs + totalOtherMs,
        categoryTotals,
        timelineBlocks
      };
    }

    function getRecentDateKeys(nowWallMs) {
      const today = formatDateKey(nowWallMs != null ? nowWallMs : Date.now());
      const set = new Set([today]);
      for (const seg of segments) {
        set.add(formatDateKey(seg.startWallMs));
        set.add(formatDateKey(Math.max(seg.startWallMs, seg.endWallMs - 1)));
      }
      return Array.from(set).sort().reverse();
    }

    function computeMonthlySummary(yearMonth, nowWallMs) {
      const now = nowWallMs != null ? nowWallMs : Date.now();
      const parts = String(yearMonth).split('-').map(Number);
      const year = parts[0];
      const month = parts[1];
      const daysInMonth = new Date(year, month, 0).getDate();
      const firstWeekday = new Date(year, month - 1, 1).getDay();
      const prefix = `${year}-${pad2(month)}-`;

      const dayBuckets = new Map();
      for (let d = 1; d <= daysInMonth; d++) {
        const dk = `${prefix}${pad2(d)}`;
        dayBuckets.set(dk, { dateKey: dk, day: d, workMs: 0, breakMs: 0, otherMs: 0, totalMs: 0 });
      }

      let totalWorkMs = 0;
      let totalBreakMs = 0;
      let totalOtherMs = 0;
      const catTotalsMap = new Map();

      function accumulateSeg(seg) {
        const slices = splitIntervalByMidnight(seg.startWallMs, seg.endWallMs);
        for (const sl of slices) {
          if (!sl.dateKey.startsWith(prefix)) continue;
          const bucket = dayBuckets.get(sl.dateKey);
          if (!bucket) continue;

          if (seg.group === 'WORK') {
            bucket.workMs += sl.durationMs;
            totalWorkMs += sl.durationMs;
          } else if (seg.group === 'BREAK') {
            bucket.breakMs += sl.durationMs;
            totalBreakMs += sl.durationMs;
          } else {
            bucket.otherMs += sl.durationMs;
            totalOtherMs += sl.durationMs;
          }
          bucket.totalMs += sl.durationMs;

          const existing = catTotalsMap.get(seg.categoryId);
          if (existing) {
            existing.durationMs += sl.durationMs;
          } else {
            catTotalsMap.set(seg.categoryId, {
              categoryId: seg.categoryId,
              categoryName: seg.categoryName,
              group: seg.group,
              color: seg.color,
              emoji: seg.emoji,
              durationMs: sl.durationMs
            });
          }
        }
      }

      for (const seg of segments) {
        accumulateSeg(seg);
      }

      if (activeState.isRunning && activeState.activeSliceStartWallMs > 0 && now > activeState.activeSliceStartWallMs) {
        const cat = getCategoryById(activeState.currentCategoryId);
        accumulateSeg({
          categoryId: cat.id,
          categoryName: cat.name,
          group: cat.group,
          color: cat.color,
          emoji: cat.emoji,
          startWallMs: activeState.activeSliceStartWallMs,
          endWallMs: now
        });
      }

      const days = Array.from(dayBuckets.values());
      const activeWorkDays = days.filter((d) => d.workMs > 0).length;
      const averageWorkMsPerActiveDay = activeWorkDays > 0 ? Math.round(totalWorkMs / activeWorkDays) : 0;
      const categoryTotals = Array.from(catTotalsMap.values()).sort((a, b) => b.durationMs - a.durationMs);

      return {
        yearMonth: `${year}-${pad2(month)}`,
        daysInMonth,
        firstWeekday,
        days,
        totalWorkMs,
        totalBreakMs,
        totalOtherMs,
        totalTrackedMs: totalWorkMs + totalBreakMs + totalOtherMs,
        activeWorkDays,
        averageWorkMsPerActiveDay,
        categoryTotals
      };
    }

    function exportCsv(yearMonthFilter) {
      const lines = ['\uFEFFID,SessionID,Lap,Group,Category,StartDateTime,EndDateTime,DurationSec,DurationFormatted,Note'];
      const sorted = segments
        .filter((s) => {
          if (!yearMonthFilter) return true;
          return formatYearMonth(s.startWallMs) === yearMonthFilter ||
            formatYearMonth(Math.max(s.startWallMs, s.endWallMs - 1)) === yearMonthFilter;
        })
        .slice()
        .sort((a, b) => a.startWallMs - b.startWallMs);
      for (const s of sorted) {
        const startStr = `${formatDateKey(s.startWallMs)} ${formatWallTime(s.startWallMs)}`;
        const endStr = `${formatDateKey(s.endWallMs)} ${formatWallTime(s.endWallMs)}`;
        const durSec = Math.floor(s.durationMs / 1000);
        const durFmt = formatDurationHms(s.durationMs, false);
        const safeCat = String(s.categoryName).replace(/"/g, '""');
        const safeNote = String(s.note || '').replace(/"/g, '""');
        lines.push(
          `${s.id},${s.sessionId},${s.lapNumber},${GROUP_LABELS[s.group] || s.group},"${safeCat}",${startStr},${endStr},${durSec},${durFmt},"${safeNote}"`
        );
      }
      return lines.join('\r\n');
    }

    async function hydrateFromPersistentStorage() {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
        try {
          storagePersisted = await navigator.storage.persist();
        } catch (_) {}
      }
      if (!idb) return false;
      let changed = false;
      try {
        const idbSegments = await idb.get(STORAGE_KEYS.SEGMENTS);
        if (segments.length === 0 && Array.isArray(idbSegments) && idbSegments.length > 0) {
          segments = idbSegments;
          storage.setItem(STORAGE_KEYS.SEGMENTS, JSON.stringify(segments));
          changed = true;
        } else if (segments.length > 0 && (!Array.isArray(idbSegments) || idbSegments.length < segments.length)) {
          await idb.put(STORAGE_KEYS.SEGMENTS, segments);
        }

        const idbCats = await idb.get(STORAGE_KEYS.CATEGORIES);
        if (Array.isArray(idbCats) && idbCats.length > categories.length) {
          categories = idbCats;
          storage.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(categories));
          changed = true;
        } else {
          await idb.put(STORAGE_KEYS.CATEGORIES, categories);
        }

        const idbActive = await idb.get(STORAGE_KEYS.ACTIVE);
        if (!activeState.sessionId && idbActive && idbActive.sessionId) {
          activeState = idbActive;
          storage.setItem(STORAGE_KEYS.ACTIVE, JSON.stringify(activeState));
          changed = true;
        } else {
          await idb.put(STORAGE_KEYS.ACTIVE, activeState);
        }
      } catch (_) {}
      return changed;
    }

    function getStorageStats(nowWallMs) {
      const recordedDays = new Set();
      for (const seg of segments) {
        recordedDays.add(formatDateKey(seg.startWallMs));
        recordedDays.add(formatDateKey(Math.max(seg.startWallMs, seg.endWallMs - 1)));
      }
      return {
        totalSegments: segments.length,
        recordedDays: recordedDays.size,
        storagePersisted
      };
    }

    function exportJsonBackup() {
      return JSON.stringify(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          categories,
          segments
        },
        null,
        2
      );
    }

    function importJsonBackup(rawText) {
      const parsed = JSON.parse(rawText);
      if (!parsed || !Array.isArray(parsed.segments)) {
        throw new Error('有効なバックアップJSONではありません。');
      }
      if (Array.isArray(parsed.categories) && parsed.categories.length > 0) {
        categories = parsed.categories;
        saveJson(STORAGE_KEYS.CATEGORIES, categories);
      }
      const existingIds = new Set(segments.map((s) => s.id));
      for (const seg of parsed.segments) {
        if (seg && seg.id && !existingIds.has(seg.id)) {
          segments.push(seg);
          existingIds.add(seg.id);
        }
      }
      persistSegments();
      return segments.length;
    }

    function getCategories() {
      return categories.slice();
    }

    function getSettings() {
      return { ...settings };
    }

    function updateSettings(patch) {
      settings = { ...settings, ...patch };
      saveJson(STORAGE_KEYS.SETTINGS, settings);
      return getSettings();
    }

    return {
      getCategories,
      getSettings,
      updateSettings,
      getSnapshot,
      startOrResume,
      pause,
      toggleStartPause,
      lap,
      switchCategory,
      toggleBreak,
      stopAndResetSession,
      addCategory,
      updateSegment,
      deleteSegment,
      getCurrentSessionSegments,
      computeDailySummary,
      computeMonthlySummary,
      getRecentDateKeys,
      getStorageStats,
      hydrateFromPersistentStorage,
      exportCsv,
      exportJsonBackup,
      importJsonBackup
    };
  }

  global.WorkStopwatchEngine = {
    GROUP_LABELS,
    DEFAULT_CATEGORIES,
    createMemoryStorage,
    createEngine,
    formatDateKey,
    formatYearMonth,
    formatYearMonthDisplay,
    shiftYearMonth,
    formatTinyDuration,
    formatDateDisplay,
    shiftDateKey,
    formatWallTime,
    formatDurationHms,
    formatCompactTime,
    formatDurationJa,
    splitIntervalByMidnight
  };
})(typeof window !== 'undefined' ? window : globalThis);
