/**
 * ALX Enterprise x UN Women: Learner Operations & Analytics Dashboard (v4.0)
 * ==========================================================================
 * - Dual CSV upload workflow (CS & DA summary ingestion)
 * - File validation with strict schema checks
 * - Dataset version snapshots and restore (localStorage)
 * - Program filtering (Combined / CS / DA views)
 * - Accessible, fast UI (DocumentFragment rendering, Chart.js, Motion One)
 */

(function () {
  'use strict';

  // Shared (server-side) state. Every device reads the same published snapshot.
  let publishedId = null;   // snapshot shown to everyone by default
  let viewingId = null;     // snapshot displayed on THIS device (may be an older one)
  let snapshotsMeta = [];   // public aggregate metadata for all snapshots
  let visibilityBound = false;
  let learnersLocked = false; // true when learner rows are hidden (not signed in)
  const LEGACY_KEYS = { snapshots: 'alx_unwomen_snapshots_v4' };
  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

  // Global Dashboard State
  let DATA = null; // Active dataset object
  let filteredLearners = [];
  let currentPage = 1;
  const PAGE_SIZE = 25;

  let activeProgramView = 'all'; // 'all', 'cs', 'da'
  let activeActivationFilter = '';
  let activePerformanceFilter = '';
  let activeTrackFilter = '';

  let sortColumn = 'full_name';
  let sortDirection = 'asc';

  let healthChartInstance = null;
  let searchDebounceTimer = null;

  // Staged Upload Slots State
  let stagedDA = null; // { filename, rows }

  // SVG Icons Registry
  const ICONS = {
    target: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    zap: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    monitor: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
    check: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
    alert: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    minus: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`,
    moon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
    sun: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M18.36 5.64l1.41-1.41"/></svg>`,
  };

  // Motion Animation Helper Wrappers
  const Motion = (() => {
    const lib = window.Motion || null;
    const animate = lib ? lib.animate : null;
    const stagger = lib ? lib.stagger : (delay) => delay || 0;

    function fadeUp(els, opts = {}) {
      if (!animate || !els) return;
      const targets = typeof els === 'string' ? document.querySelectorAll(els) : els;
      if (!targets || targets.length === 0) return;
      animate(
        targets,
        { opacity: [0, 1], y: [16, 0] },
        { duration: opts.duration || 0.35, delay: stagger(opts.stagger || 0.04), easing: [0.22, 1, 0.36, 1] }
      );
    }

    function slideDown(els, opts = {}) {
      if (!animate || !els) return;
      const targets = typeof els === 'string' ? document.querySelectorAll(els) : els;
      if (!targets || targets.length === 0) return;
      animate(
        targets,
        { opacity: [0, 1], y: [-16, 0] },
        { duration: opts.duration || 0.35, easing: [0.22, 1, 0.36, 1] }
      );
    }

    function springIn(els, opts = {}) {
      if (!animate || !els) return;
      const targets = typeof els === 'string' ? document.querySelectorAll(els) : els;
      if (!targets || targets.length === 0) return;
      animate(
        targets,
        { opacity: [0, 1], scale: [0.95, 1], y: [8, 0] },
        { duration: opts.duration || 0.35, delay: stagger(opts.stagger || 0.04), easing: [0.22, 1, 0.36, 1] }
      );
    }

    return { fadeUp, slideDown, springIn, available: !!animate };
  })();

  // DOM Initialization
  document.addEventListener('DOMContentLoaded', async () => {
    try {
      setupThemeToggle();
      setupModeSwitch();
      setupMobileNav();
      setupDualUpload();
      setupProgramTabs();
      setupAuthModal();
      setupVersionHistoryModal();
      setupTableControls();
      await bootstrap();
    } catch (err) {
      // Never leave a visitor stuck behind the loading overlay
      console.error('Dashboard initialization failed', err);
      hideLoading();
      showToast(err && err.message ? err.message : 'Something went wrong while loading the dashboard. Please refresh the page.', 'error');
    }
  });

  // =========================================================================
  // DATA LOADING (shared backend)
  // =========================================================================

  async function bootstrap() {
    if (!window.Store || !Store.configured()) {
      hideLoading();
      const el = document.getElementById('setupNeeded');
      if (el) el.classList.remove('hidden');
      DATA = null;
      renderDashboard();
      return;
    }
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    try {
      await withTimeout(Store.init(onAuthChanged), 10000);
      updateAuthUi();
      await withTimeout(refreshSnapshots(), 10000);
      await withTimeout(loadSnapshot(publishedId || (snapshotsMeta[0] && snapshotsMeta[0].id) || null), 10000);
      document.getElementById('connectionError')?.classList.add('hidden');
    } catch (e) {
      console.error('Backend unreachable', e);
      document.getElementById('connectionError')?.classList.remove('hidden');
      DATA = null;
      renderDashboard();
    }
    hideLoading();

    // Another device may have published a new version: re-check when the tab regains focus.
    if (!visibilityBound) document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const wasPublished = viewingId === publishedId;
        const before = publishedId;
        await refreshSnapshots();
        if (wasPublished && publishedId !== before) await loadSnapshot(publishedId);
      } catch (e) { /* offline: keep what is on screen */ }
    });
    visibilityBound = true;
  }

  async function retryConnection() { document.getElementById('connectionError')?.classList.add('hidden'); await bootstrap(); }

  async function refreshSnapshots() {
    snapshotsMeta = await Store.listSnapshots();
    publishedId = await Store.getPublishedId();
    if (!publishedId && snapshotsMeta.length) publishedId = snapshotsMeta[0].id;
  }

  async function loadSnapshot(id) {
    const meta = snapshotsMeta.find(s => s.id === id) || null;
    learnersLocked = !Store.isSignedIn();
    let learners = [];
    if (!learnersLocked) {
      if (meta) {
        try { learners = (await Store.getLearners(id)).filter(l => l.track !== 'Cybersecurity'); } catch (e) { showToast(e.message, 'error'); }
      }
      try { learners = learners.concat(await Store.getCsFinalLearners()); } catch (e) { /* CS list not loaded: figures still show */ }
    }
    const zero = { total_registered: 0, total_onboarded: 0, total_activated: 0, total_not_activated: 0, total_on_track: 0, total_off_track: 0, activation_rate: '0.0', on_track_rate: '0.0' };
    DATA = meta ? {
      snapshot_id: meta.id,
      week_label: meta.week_label,
      generated_at: meta.updated_at,
      registered: meta.registered,
      kpis: withFrozenCs(meta.kpis),
      learners,
    } : {
      snapshot_id: null,
      week_label: 'No weekly update yet',
      generated_at: null,
      registered: { cs: csFinal().registered || 0, da: 0 },
      kpis: withFrozenCs({ da: zero }),
      learners,
    };
    viewingId = meta ? id : null;
    prefillUploadForm();
    renderDashboard();
    updateViewingBanner();
  }

  async function onAuthChanged() {
    updateAuthUi();
    try {
      await refreshSnapshots();
      await loadSnapshot(viewingId && snapshotsMeta.some(s => s.id === viewingId) ? viewingId : publishedId);
    } catch (e) { showToast(e.message, 'error'); }
  }

  function updateViewingBanner() {
    const banner = document.getElementById('viewingBanner');
    if (!banner) return;
    const old = DATA && viewingId && publishedId && viewingId !== publishedId;
    banner.classList.toggle('hidden', !old);
    const label = document.getElementById('viewingBannerLabel');
    if (label && DATA) label.textContent = DATA.week_label;
  }

  // Suggest the next week label and registered totals from the latest snapshot
  function prefillUploadForm() {
    const weekInput = document.getElementById('weekLabelInput');
    const today = new Date().toISOString().slice(0, 10);
    const latest = snapshotsMeta.map(x => /week\s*(\d+)/i.exec(x.week_label)).filter(Boolean).map(m => Number(m[1]));
    const nextWeek = latest.length ? Math.max(...latest) + 1 : snapshotsMeta.length + 1;
    if (weekInput && !weekInput.dataset.touched) weekInput.value = `Week ${nextWeek} - ${today}`;
    const ref = snapshotsMeta.find(s => s.id === publishedId) || snapshotsMeta[0];
    const da = document.getElementById('registeredDa');
    if (ref && ref.registered) {
      if (da && !da.dataset.touched) da.value = ref.registered.da;
    }
  }

  function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
      overlay.classList.add('hidden');
      setTimeout(() => overlay.remove(), 300);
    }
  }

  function renderDashboard() {
    renderTimestamp();
    renderCsNote();
    renderKPIs();
    renderFunnels();
    renderHealthChart();
    currentPage = 1;
    filterAndRender();
    setTimeout(() => {
      Motion.fadeUp('.section-block', { stagger: 0.08, duration: 0.4 });
    }, 50);
  }

  function renderCsNote() {
    const el = document.getElementById('csFinalNote');
    if (!el) return;
    const asOf = csFinal().as_of;
    el.classList.toggle('hidden', activeProgramView !== 'cs');
    el.textContent = 'The Cybersecurity programme has finished. These are the final figures' + (asOf ? ` (${asOf})` : '') + ' and are not updated weekly.';
  }

  function renderTimestamp() {
    if (!DATA) {
      const versionLabel = document.getElementById('versionLabel');
      if (versionLabel) versionLabel.textContent = 'No Data Loaded';
      const mobileVersionLabel = document.getElementById('mobileVersionLabel');
      if (mobileVersionLabel) mobileVersionLabel.textContent = 'No Data Loaded';
      return;
    }

    const date = DATA.generated_at ? new Date(DATA.generated_at) : null;
    const formatted = date ? date.toLocaleDateString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }) : 'no weekly data yet';
    
    const lastUpdatedEl = document.getElementById('lastUpdated');
    if (lastUpdatedEl) lastUpdatedEl.textContent = `Last Updated: ${formatted}`;

    const footerTs = document.getElementById('footerTimestamp');
    if (footerTs) footerTs.textContent = formatted;

    const versionTag = DATA.week_label || DATA.version || 'v1.0';
    const versionLabel = document.getElementById('versionLabel');
    if (versionLabel) versionLabel.textContent = `${versionTag}`;

    const mobileVersionLabel = document.getElementById('mobileVersionLabel');
    if (mobileVersionLabel) mobileVersionLabel.textContent = `${versionTag}`;

    const curVerTag = document.getElementById('currentVersionTag');
    if (curVerTag) curVerTag.textContent = `${versionTag}`;

    const curVerTime = document.getElementById('currentVersionTime');
    if (curVerTime) curVerTime.textContent = formatted;

    const kpiData = getActiveKpiData();
    const totalBadge = document.getElementById('totalLearnersBadge');
    if (totalBadge) totalBadge.textContent = kpiData.total_registered || 0;
  }

  // Cybersecurity is finished: its final figures come from js/cs-final.js, never from a weekly upload.
  function csFinal() { return window.CS_FINAL || {}; }
  function csFinalKpis() {
    const f = csFinal();
    const reg = f.registered;
    const pct = n => (reg > 0 && n != null ? ((n / reg) * 100).toFixed(1) : '0.0');
    return {
      total_registered: reg,
      total_onboarded: f.onboarded,
      total_activated: f.activated,
      total_not_activated: reg != null && f.activated != null ? Math.max(0, reg - f.activated) : null,
      total_on_track: f.on_track,
      total_off_track: f.off_track,
      activation_rate: pct(f.activated),
      on_track_rate: pct(f.on_track),
    };
  }
  function addNum(a, b) { return a == null || b == null ? null : a + b; }
  function withFrozenCs(kpis) {
    const da = (kpis && kpis.da) || {};
    const cs = csFinalKpis();
    const combined = {};
    ['total_registered', 'total_onboarded', 'total_activated', 'total_not_activated', 'total_on_track', 'total_off_track']
      .forEach(key => { combined[key] = addNum(cs[key], da[key]); });
    const pct = n => (combined.total_registered > 0 && n != null ? ((n / combined.total_registered) * 100).toFixed(1) : '0.0');
    combined.activation_rate = pct(combined.total_activated);
    combined.on_track_rate = pct(combined.total_on_track);
    return { combined, cs, da };
  }
  const show = v => (v == null ? '\u2014' : v);

  // Get KPIs based on currently selected Program View ('all', 'cs', 'da')
  function getActiveKpiData() {
    const zero = { total_registered: 0, total_onboarded: 0, total_activated: 0, total_not_activated: 0, total_on_track: 0, total_off_track: 0, activation_rate: 0, on_track_rate: 0 };
    const kp = DATA && DATA.kpis ? DATA.kpis : withFrozenCs({ da: zero });
    if (activeProgramView === 'cs') return kp.cs;
    if (activeProgramView === 'da') return kp.da || zero;
    return kp.combined;
  }

  // =========================================================================
  // DYNAMIC DASHBOARD RENDERERS
  // =========================================================================

  function renderKPIs() {
    const k = getActiveKpiData();
    const reg = k.total_registered || 0;
    const onboarded = k.total_onboarded;

    const pct = (num) => (reg > 0 && num != null ? ((num / reg) * 100).toFixed(1) + '%' : '\u2014');
    const activationRate = pct(k.total_activated);
    const onboardedRate = pct(onboarded);
    const onTrackRate = pct(k.total_on_track);
    const notActivatedRate = pct(k.total_not_activated);
    const offTrackRate = pct(k.total_off_track);

    const cohortLabel = activeProgramView === 'cs' ? 'Cybersecurity'
      : activeProgramView === 'da' ? 'Data Analytics'
      : 'all programs';

    const kpis = [
      {
        id: 'kpi-registered',
        label: 'Registered Learners',
        value: show(k.total_registered),
        detail: `Enrolled across ${cohortLabel}`,
        color: 'blue',
        icon: ICONS.target,
        filterActivation: '',
        filterPerformance: '',
      },
      {
        id: 'kpi-onboarded',
        label: 'Onboarded onto LMS',
        value: show(onboarded),
        detail: `${onboardedRate} of registered learners`,
        color: 'blue',
        icon: ICONS.monitor,
        filterActivation: '',
        filterPerformance: '',
      },
      {
        id: 'kpi-activated',
        label: 'Activated Learners',
        value: show(k.total_activated),
        detail: `${activationRate} of learners have started`,
        color: 'green',
        icon: ICONS.zap,
        filterActivation: 'Activated',
        filterPerformance: '',
      },
      {
        id: 'kpi-ontrack',
        label: 'On Track Learners',
        value: show(k.total_on_track),
        detail: `${onTrackRate} meeting their milestones`,
        color: 'blue',
        icon: ICONS.check,
        filterActivation: '',
        filterPerformance: 'On Track',
      },
      {
        id: 'kpi-not-activated',
        label: 'Pending Activation',
        value: show(k.total_not_activated),
        detail: `${notActivatedRate} yet to begin`,
        color: 'red',
        icon: ICONS.minus,
        filterActivation: 'Not Activated',
        filterPerformance: '',
      },
      {
        id: 'kpi-offtrack',
        label: 'Needs Attention',
        value: show(k.total_off_track),
        detail: `${offTrackRate} need support to catch up`,
        color: 'orange',
        icon: ICONS.alert,
        filterActivation: '',
        filterPerformance: 'Off Track',
      },
    ];

    if (activeProgramView === 'cs') {
      const g = csFinal().graduates;
      kpis.push({
        id: 'kpi-graduates',
        label: 'Graduates',
        value: show(g),
        detail: g != null && reg > 0 ? `${((g / reg) * 100).toFixed(1)}% of registered learners completed` : 'Completed the programme',
        color: 'green',
        icon: ICONS.check,
        filterActivation: '',
        filterPerformance: '',
        static: true,
      });
    }

    const grid = document.getElementById('kpiGrid');
    if (!grid) return;

    grid.innerHTML = kpis.map(kpi => `
      <div class="kpi-smart-card kpi-${kpi.color}" id="${kpi.id}" data-act="${kpi.filterActivation}" data-perf="${kpi.filterPerformance}">
        <div class="kpi-header-row">
          <span class="kpi-title-label">${kpi.label}</span>
          <div class="kpi-icon-bubble">${kpi.icon}</div>
        </div>
        <div class="kpi-value-num" data-target="${kpi.value}">${kpi.value}</div>
        <div class="kpi-foot-detail">${kpi.detail}</div>
      </div>
    `).join('');

    kpis.forEach(kpi => {
      const el = document.getElementById(kpi.id);
      if (el && !kpi.static) {
        el.addEventListener('click', () => {
          activeActivationFilter = kpi.filterActivation;
          activePerformanceFilter = kpi.filterPerformance;
          updateChipUI();
          currentPage = 1;
          filterAndRender();
          document.getElementById('tableSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    });

    requestAnimationFrame(() => {
      Motion.springIn('.kpi-smart-card', { stagger: 0.04, duration: 0.35 });
    });
    animateCounters();
  }

  function animateCounters() {
    document.querySelectorAll('.kpi-value-num[data-target]').forEach(el => {
      const target = parseInt(el.dataset.target, 10) || 0;
      const duration = 600;
      const start = performance.now();

      function step(now) {
        const elapsed = now - start;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = Math.round(eased * target);
        if (progress < 1) requestAnimationFrame(step);
      }

      requestAnimationFrame(step);
    });
  }

  function renderFunnels() {
    const funnelDisplay = document.getElementById('funnelDisplay');
    if (!funnelDisplay) return;

    const k = getActiveKpiData();
    const maxVal = k.total_registered || 1;

    const onboarded = k.total_onboarded != null ? k.total_onboarded : (DATA && DATA.learners ? DATA.learners.length : 0);
    const steps = [
      { label: 'Registered Learners', val: k.total_registered },
      { label: 'Onboarded onto LMS', val: onboarded },
      { label: 'Activated Learners', val: k.total_activated },
      { label: 'On Track Learners', val: k.total_on_track },
    ];

    funnelDisplay.innerHTML = steps.map(step => {
      const pct = maxVal > 0 ? ((step.val / maxVal) * 100).toFixed(1) : '0.0';
      return `
        <div class="funnel-row-item">
          <span class="funnel-label">${step.label}</span>
          <div class="funnel-track-bar-bg">
            <div class="funnel-track-bar-fill" style="width: 0%" data-width="${pct}%"></div>
          </div>
          <div class="funnel-val-box">
            <span class="funnel-count">${step.val}</span>
            <span class="funnel-pct">${pct}%</span>
          </div>
        </div>
      `;
    }).join('');

    requestAnimationFrame(() => {
      Motion.fadeUp(funnelDisplay.querySelectorAll('.funnel-row-item'), { stagger: 0.05, duration: 0.3 });
      setTimeout(() => {
        funnelDisplay.querySelectorAll('.funnel-track-bar-fill').forEach((bar, i) => {
          const targetWidth = bar.dataset.width;
          if (Motion.available) {
            window.Motion.animate(bar, { width: targetWidth }, {
              duration: 0.5,
              delay: i * 0.04,
              easing: [0.22, 1, 0.36, 1],
            });
          } else {
            bar.style.width = targetWidth;
          }
        });
      }, 50);
    });
  }

  function renderHealthChart() {
    const canvas = document.getElementById('healthChartOverall');
    const legendList = document.getElementById('healthLegendList');
    if (!canvas) return;

    const k = getActiveKpiData();
    const classObj = {
      'Activated': k.total_activated || 0,
      'Not Activated': k.total_not_activated || 0,
      'On Track': k.total_on_track || 0,
      'Off Track': k.total_off_track || 0,
    };

    const total = k.total_registered || 0;
    const centerEl = document.getElementById('chartCenterTotal');
    if (centerEl) centerEl.textContent = total;

    const labels = Object.keys(classObj);
    const dataValues = Object.values(classObj);
    
    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    const colors = isDark 
      ? ['#4ADE80', '#94A3B8', '#60A5FA', '#F59E0B']
      : ['#047857', '#475569', '#2563EB', '#D97706'];

    if (legendList) {
      legendList.innerHTML = labels.map((label, idx) => {
        const val = dataValues[idx];
        const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
        return `
          <div class="legend-item-row">
            <div class="legend-left">
              <span class="legend-dot" style="background: ${colors[idx]}"></span>
              <span>${label}</span>
            </div>
            <div class="legend-right">${val} (${pct}%)</div>
          </div>
        `;
      }).join('');
    }

    if (typeof Chart !== 'undefined') {
      if (healthChartInstance) healthChartInstance.destroy();

      healthChartInstance = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels: labels,
          datasets: [{
            data: dataValues,
            backgroundColor: colors,
            borderWidth: 0,
            hoverOffset: 6,
            cutout: '74%',
            spacing: 2,
            borderRadius: 3,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: isDark ? '#212124' : '#FFFFFF',
              titleColor: isDark ? '#FFFFFF' : '#1C1C1E',
              bodyColor: isDark ? '#9E9EA4' : '#636366',
              borderColor: isDark ? '#313135' : '#E3E3E8',
              borderWidth: 1,
              cornerRadius: 6,
              padding: 10,
              callbacks: {
                label: (ctx) => ` ${ctx.label}: ${ctx.raw} (${total > 0 ? ((ctx.raw / total) * 100).toFixed(1) : 0}%)`,
              },
            },
          },
          animation: { animateRotate: true, duration: 400 },
        },
      });
    }
  }

  // =========================================================================
  // PROGRAM VIEW FILTERING
  // =========================================================================

  function setupProgramTabs() {
    const tabsContainer = document.getElementById('programFilterTabs');
    if (!tabsContainer) return;

    tabsContainer.querySelectorAll('.pill-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        tabsContainer.querySelectorAll('.pill-tab').forEach(t => {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');

        activeProgramView = tab.dataset.program;
        renderDashboard();
      });
    });
  }

  // =========================================================================
  // DUAL CSV UPLOAD & STRICT VALIDATION ENGINE
  // =========================================================================

  function setupDualUpload() {
    const daFileInput = document.getElementById('daFileInput');
    const daDropzone = document.getElementById('daDropzone');
    const processBtn = document.getElementById('processCsvBtn');

    if (daFileInput && daDropzone) {
      setupSlotDropzone(daDropzone, daFileInput, (file) => handleSlotFile('DA', file));
    }

    if (processBtn) {
      processBtn.addEventListener('click', executeDualCsvProcess);
    }
  }

  function setupSlotDropzone(dropzoneEl, fileInputEl, onFileSelected) {
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(evt => {
      dropzoneEl.addEventListener(evt, preventDefaults, false);
    });

    ['dragenter', 'dragover'].forEach(evt => {
      dropzoneEl.addEventListener(evt, () => dropzoneEl.classList.add('dragover'), false);
    });

    ['dragleave', 'drop'].forEach(evt => {
      dropzoneEl.addEventListener(evt, () => dropzoneEl.classList.remove('dragover'), false);
    });

    dropzoneEl.addEventListener('drop', (e) => {
      const files = e.dataTransfer.files;
      if (files && files.length > 0) onFileSelected(files[0]);
    }, false);

    fileInputEl.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        onFileSelected(e.target.files[0]);
      }
    }, false);
  }

  function preventDefaults(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  function handleSlotFile(programType, file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext !== 'csv') {
      showSlotError(programType, `Invalid file format (${ext.toUpperCase()}). Please upload the .csv summary export.`);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      showSlotError(programType, 'File is larger than 5 MB. Upload the Summary sheet export, not the full workbook.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => showSlotError(programType, 'The file could not be read.');
    reader.onload = (e) => {
      try {
        const { headers, records } = Rules.parseCsv(String(e.target.result || ''));
        if (!records.length) { showSlotError(programType, 'File is empty or unreadable.'); return; }
        const headerErr = Rules.checkHeaders(programType, headers);
        if (headerErr) { showSlotError(programType, headerErr); return; }

        const parsed = Rules.normalizeRows(programType, records);
        if (!parsed.learners.length) { showSlotError(programType, 'No valid learner rows found.'); return; }

        const staged = { filename: file.name, parsed, rows: records.length };
        stagedDA = staged;

        const e1 = parsed.errors.length, w1 = parsed.warnings.length;
        setSlotValid(programType, file.name,
          `${parsed.learners.length} valid rows` + (e1 ? `, ${e1} rejected` : '') + (w1 ? `, ${w1} warnings` : ''));

        const weekInput = document.getElementById('weekLabelInput');
        const suggestion = Rules.suggestLabel(file.name);
        if (weekInput && suggestion && !weekInput.dataset.touched) weekInput.value = suggestion;

        renderValidationReport();
        checkAtomicProcessState();
      } catch (err) {
        showSlotError(programType, `Error parsing CSV: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }

  function renderValidationReport() {
    const box = document.getElementById('validationReport');
    if (!box) return;
    const parts = [];
    [['DA', stagedDA]].forEach(([name, st]) => {
      if (!st) return;
      const { errors, warnings } = st.parsed;
      if (!errors.length && !warnings.length) return;
      const list = (items, cls) => items.slice(0, 8).map(i => `<li class="${cls}">Line ${i.line}: ${escapeHtml(i.msg)}</li>`).join('');
      const more = (items) => items.length > 8 ? `<li class="vr-more">and ${items.length - 8} more</li>` : '';
      parts.push(`<div class="vr-block"><div class="vr-title">${name} file: ${errors.length} rejected, ${warnings.length} warnings</div><ul>${list(errors, 'vr-error')}${more(errors)}${list(warnings, 'vr-warn')}${more(warnings)}</ul></div>`);
    });
    if (parts.length) {
      parts.push('<div class="vr-note">Rejected rows are left out. Warnings are loaded as the sheet exported them: fix the Google Sheet and re-export if they look wrong.</div>');
    }
    box.innerHTML = parts.join('');
    box.classList.toggle('hidden', parts.length === 0);
  }

  function setSlotValid(programType, filename, msg) {
    const slotEl = document.getElementById('daDropzone');
    const nameEl = document.getElementById('daFileName');
    const statusEl = document.getElementById('daFileStatus');
    if (slotEl) { slotEl.classList.remove('invalid-error'); slotEl.classList.add('valid-loaded'); }
    if (nameEl) nameEl.textContent = filename;
    if (statusEl) statusEl.textContent = msg;
  }

  function showSlotError(programType, errMessage) {
    stagedDA = null;
    const slotEl = document.getElementById('daDropzone');
    const statusEl = document.getElementById('daFileStatus');
    if (slotEl) { slotEl.classList.remove('valid-loaded'); slotEl.classList.add('invalid-error'); }
    if (statusEl) statusEl.textContent = errMessage;
    renderValidationReport();
    checkAtomicProcessState();
    showStatus(`Validation error in ${programType} CSV: ${errMessage}`, 'error');
  }

  function readRegistered() {
    const da = Number(document.getElementById('registeredDa')?.value);
    return { da, ok: Number.isInteger(da) && da >= 0 };
  }

  function checkAtomicProcessState() {
    const processBtn = document.getElementById('processCsvBtn');
    const statusEl = document.getElementById('uploadStatus');
    if (!processBtn || !statusEl) return;
    let msg, cls = 'info', ready = false;
    if (!stagedDA) msg = 'Select the Data Analytics (DA) summary CSV to update the dashboard.';
    else {
      ready = true; cls = 'success';
      msg = `Ready: ${stagedDA.parsed.learners.length} DA learners.`;
    }
    processBtn.disabled = !ready;
    statusEl.className = `upload-feedback ${cls}`;
    statusEl.textContent = msg;
  }

  function learners0Count() { return stagedDA ? stagedDA.parsed.learners.length : 0; }

  async function executeDualCsvProcess() {
    if (!stagedDA) {
      showStatus('Select the DA summary CSV to continue.', 'error');
      return;
    }
    if (!Store.isAdmin()) { showToast('Only administrators can update the dashboard.', 'error'); return; }

    const label = (document.getElementById('weekLabelInput')?.value || '').trim();
    if (!label) { showStatus('Enter a week label for this version.', 'error'); return; }

    if (!(document.getElementById('registeredDa')?.value || '').trim()) { showStatus('Enter the Registered learners: Data Analytics number first (the master list total).', 'error'); document.getElementById('registeredDa')?.focus(); return; }
    const reg = readRegistered();
    if (!reg.ok) { showStatus('Registered learners must be whole numbers (0 or more).', 'error'); return; }
    const daN = stagedDA.parsed.learners.length;
    if (reg.da < daN) { showStatus(`Registered DA (${reg.da}) is lower than the ${daN} learners in the DA file. Enter the master list total.`, 'error'); return; }

    const prev = snapshotsMeta.find(x => x.id === publishedId);
    const prevDa = prev ? ((prev.kpis && prev.kpis.da && prev.kpis.da.total_onboarded) || 0) : 0;
    if (prev && prevDa > 20 && learners0Count() < prevDa * 0.8 &&
        !confirm(`This upload has ${learners0Count()} learners but the published version "${prev.week_label}" has ${prevDa} Data Analytics learners. A sharp drop usually means the Google Sheet lost rows. Publish anyway?`)) return;

    const exists = snapshotsMeta.some(s => s.week_label.trim().toLowerCase() === label.toLowerCase());
    if (exists && !confirm(`A version named "${label}" already exists. Replace its data and publish it?`)) return;

    const learners = stagedDA.parsed.learners;
    const registered = { cs: csFinal().registered || 0, da: reg.da };
    const kpis = withFrozenCs(Rules.computeKpis(learners, { cs: 0, da: reg.da }));

    const btn = document.getElementById('processCsvBtn');
    if (btn) { btn.disabled = true; btn.dataset.label = btn.innerHTML; btn.textContent = 'Publishing...'; }
    try {
      await Store.publish({ label, source: 'DA CSV Upload', registered, kpis, learners, publish: true });
      await refreshSnapshots();
      await loadSnapshot(publishedId);
      stagedDA = null;
      setTimeout(() => { if (confirm('Published. The free database plan has no automatic backups: download a backup file of this version now? (recommended)')) exportBackup(); }, 300);
      ['da'].forEach(p => {
        const slot = document.getElementById(`${p}Dropzone`);
        if (slot) slot.classList.remove('valid-loaded', 'invalid-error');
        const n = document.getElementById(`${p}FileName`); if (n) n.textContent = `W[X]_${p.toUpperCase()}_Summary_[MMDD].csv`;
        const s = document.getElementById(`${p}FileStatus`); if (s) s.textContent = 'Drag & drop or click to select .csv file';
        const f = document.getElementById(`${p}FileInput`); if (f) f.value = '';
      });
      document.getElementById('weekLabelInput')?.removeAttribute('data-touched');
      renderValidationReport();
      prefillUploadForm();
      showStatus(`Published "${label}" for everyone: ${learners.length} learners.`, 'success');
      showToast(`Published "${label}". All devices now see this version.`, 'success');
    } catch (e) {
      showStatus(e.message, 'error');
      showToast(e.message, 'error');
    } finally {
      if (btn) { btn.innerHTML = btn.dataset.label || 'Parse & Update Dashboard'; }
      checkAtomicProcessState();
    }
  }

  // =========================================================================
  // VERSION HISTORY (shared snapshots)
  // =========================================================================

  function escapeAttr(s) { return escapeHtml(s); }

  function setupVersionHistoryModal() {
    const modal = document.getElementById('versionHistoryModal');
    const closeBtn = document.getElementById('versionModalClose');
    const doneBtn = document.getElementById('closeVersionModalBtn');
    const createBtn = document.getElementById('createSnapshotBtn');
    const importBtn = document.getElementById('importLegacyBtn');
    const backupBtn = document.getElementById('exportBackupBtn');
    const backBtn = document.getElementById('backToPublishedBtn');
    const tbody = document.getElementById('snapshotsTableBody');
    if (!modal) return;

    const hide = () => { closeRowMenuPortal(); modal.classList.add('hidden'); };
    closeBtn?.addEventListener('click', hide);
    doneBtn?.addEventListener('click', hide);
    createBtn?.addEventListener('click', createManualSnapshot);
    importBtn?.addEventListener('click', importLegacySnapshots);
    backupBtn?.addEventListener('click', exportBackup);
    backBtn?.addEventListener('click', async () => { if (publishedId) await loadSnapshot(publishedId); });

    tbody?.addEventListener('click', (e) => {
      const kebab = e.target.closest('.row-menu-btn');
      if (kebab) { e.stopPropagation(); openRowMenuPortal(kebab, kebab.dataset.snapId); return; }
      const viewBtn = e.target.closest('[data-view-id]');
      if (viewBtn) viewSnapshot(viewBtn.dataset.viewId);
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) hide(); });
  }

  let currentPortalMenu = null;

  function closeRowMenuPortal() {
    if (!currentPortalMenu) return;
    const { el, cleanup } = currentPortalMenu;
    if (cleanup) cleanup();
    if (el && el.parentNode) { el.classList.remove('open'); el.parentNode.removeChild(el); }
    currentPortalMenu = null;
    document.querySelectorAll('.row-menu-btn.active').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-expanded', 'false'); });
  }

  function openRowMenuPortal(btn, snapId) {
    if (currentPortalMenu && currentPortalMenu.snapId === snapId) { closeRowMenuPortal(); return; }
    closeRowMenuPortal();
    const snap = snapshotsMeta.find(s => s.id === snapId);
    if (!snap) return;
    const admin = Store.isAdmin();
    const isPublished = snap.id === publishedId;
    const ico = (d) => `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${d}</svg>`;
    const item = (action, icon, text, extra = '') =>
      `<button class="row-menu-item ${extra}" data-menu-action="${action}" data-snap-id="${escapeAttr(snap.id)}" role="menuitem">${icon}${text}</button>`;

    const items = [item('view', ico('<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'), 'View')];
    if (admin) {
      if (!isPublished) items.push(item('publish', ico('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'), 'Publish for everyone'));
      items.push(item('rename', ico('<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/>'), 'Rename'));
      items.push(item('delete', ico('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'), 'Delete', 'row-menu-item-danger'));
    }

    const portalEl = document.createElement('div');
    portalEl.className = 'row-menu-dropdown-portal';
    portalEl.setAttribute('role', 'menu');
    portalEl.innerHTML = items.join('');
    document.body.appendChild(portalEl);
    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
    positionPortalMenu(portalEl, btn, items.length);
    requestAnimationFrame(() => portalEl.classList.add('open'));

    const handleItemClick = (e) => {
      const actionBtn = e.target.closest('[data-menu-action]');
      if (!actionBtn) return;
      const { menuAction, snapId: id } = actionBtn.dataset;
      closeRowMenuPortal();
      if (menuAction === 'view') viewSnapshot(id);
      else if (menuAction === 'publish') publishSnapshotById(id);
      else if (menuAction === 'rename') renameSnapshot(id);
      else if (menuAction === 'delete') deleteSnapshot(id);
    };
    const handlePointerDown = (e) => { if (!portalEl.contains(e.target) && !btn.contains(e.target)) closeRowMenuPortal(); };
    const handleKeyDown = (e) => { if (e.key === 'Escape') closeRowMenuPortal(); };
    portalEl.addEventListener('click', handleItemClick);
    setTimeout(() => document.addEventListener('pointerdown', handlePointerDown), 10);
    document.addEventListener('scroll', closeRowMenuPortal, true);
    window.addEventListener('resize', closeRowMenuPortal);
    document.addEventListener('keydown', handleKeyDown);
    const cleanup = () => {
      portalEl.removeEventListener('click', handleItemClick);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('scroll', closeRowMenuPortal, true);
      window.removeEventListener('resize', closeRowMenuPortal);
      document.removeEventListener('keydown', handleKeyDown);
    };
    currentPortalMenu = { snapId, el: portalEl, cleanup };
  }

  function positionPortalMenu(portalEl, btn, count) {
    const btnRect = btn.getBoundingClientRect();
    const width = 200;
    const height = 12 + (count || 4) * 36;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const spaceBelow = vh - btnRect.bottom;
    const spaceAbove = btnRect.top;
    let top;
    if (spaceBelow < height + 12 && spaceAbove > spaceBelow) {
      top = Math.max(8, btnRect.top - height - 6);
      portalEl.classList.add('flipped-up');
    } else {
      top = Math.min(vh - height - 8, btnRect.bottom + 6);
      portalEl.classList.remove('flipped-up');
    }
    let left = btnRect.right - width;
    if (left < 8) left = 8;
    if (left + width > vw - 8) left = vw - width - 8;
    portalEl.style.width = `${width}px`;
    portalEl.style.top = `${Math.round(top)}px`;
    portalEl.style.left = `${Math.round(left)}px`;
  }

  async function showVersionHistoryModal() {
    const modal = document.getElementById('versionHistoryModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    try { await refreshSnapshots(); } catch (e) { showToast(e.message, 'error'); }
    renderSnapshotTable();
  }

  function formatSnapDate(iso) {
    if (!iso) return '<span class="snap-date-day">-</span>';
    const d = new Date(iso);
    const day = d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return `<span class="snap-date-day">${day}</span><span class="snap-date-time">${time}</span>`;
  }

  function hasLegacyData() {
    try { const raw = localStorage.getItem(LEGACY_KEYS.snapshots); return !!raw && JSON.parse(raw).length > 0; } catch (e) { return false; }
  }

  function renderSnapshotTable() {
    closeRowMenuPortal();
    const tbody = document.getElementById('snapshotsTableBody');
    if (!tbody) return;
    const admin = Store.isAdmin();

    const pub = snapshotsMeta.find(s => s.id === publishedId);
    const tag = document.getElementById('currentVersionTag');
    if (tag) tag.textContent = pub ? pub.week_label : 'None yet';
    const time = document.getElementById('currentVersionTime');
    if (time) time.textContent = pub ? new Date(pub.updated_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet published';
    document.getElementById('createSnapshotBtn')?.classList.toggle('hidden', !admin);
    document.getElementById('exportBackupBtn')?.classList.toggle('hidden', !admin);
    document.getElementById('importLegacyBtn')?.classList.toggle('hidden', !(admin && hasLegacyData()));
    document.getElementById('backToPublishedBtn')?.classList.toggle('hidden', !(viewingId && publishedId && viewingId !== publishedId));

    if (snapshotsMeta.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="snapshot-empty-state">
        <div class="empty-title">No versions yet</div>
        <div class="empty-sub">${admin ? 'Upload the weekly DA summary CSV to publish the first version.' : 'The first version has not been published yet.'}</div>
      </div></td></tr>`;
      return;
    }

    tbody.innerHTML = snapshotsMeta.map(snap => {
      const isPub = snap.id === publishedId;
      const isViewing = snap.id === viewingId;
      const chip = isPub
        ? '<span class="status-chip status-chip-active"><span class="status-badge-dot"></span>Published</span>'
        : isViewing ? '<span class="status-chip status-chip-viewing">Viewing</span>'
        : '<span class="status-chip status-chip-idle">Saved</span>';
      return `
        <tr class="${isViewing ? 'snapshot-row-active' : ''}">
          <td>
            <button class="snap-name snap-name-btn" data-view-id="${escapeAttr(snap.id)}" title="View this version">${escapeHtml(snap.week_label)}</button>
            <div class="snap-source">${escapeHtml(snap.source || 'Upload')}</div>
          </td>
          <td class="snap-date">${formatSnapDate(snap.created_at)}</td>
          <td class="snap-date">${formatSnapDate(snap.updated_at)}</td>
          <td class="snap-count">${Number(snap.learner_count) || 0}</td>
          <td>${chip}</td>
          <td class="td-actions">
            <div class="row-menu">
              <button class="row-menu-btn" data-snap-id="${escapeAttr(snap.id)}" aria-label="Version actions" aria-haspopup="true" aria-expanded="false">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>
              </button>
            </div>
          </td>
        </tr>`;
    }).join('');
  }

  async function viewSnapshot(id) {
    try {
      await loadSnapshot(id);
      renderSnapshotTable();
      document.getElementById('versionHistoryModal')?.classList.add('hidden');
      showToast(id === publishedId ? 'Showing the published version.' : `Viewing "${DATA.week_label}". Only you see this; the published version is unchanged.`, 'info');
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function publishSnapshotById(id) {
    const snap = snapshotsMeta.find(s => s.id === id);
    if (!snap) return;
    if (!confirm(`Publish "${snap.week_label}" so every device shows it?`)) return;
    try {
      await Store.setPublished(id);
      await refreshSnapshots();
      await loadSnapshot(publishedId);
      renderSnapshotTable();
      showToast(`Published "${snap.week_label}" for everyone.`, 'success');
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function createManualSnapshot() {
    if (!DATA || !DATA.learners.length) { showToast('Load a version with learner data first.', 'error'); return; }
    const label = prompt('Name the new version (a copy of what you are viewing):', `${DATA.week_label} (copy)`);
    if (label === null) return;
    const name = label.trim();
    if (!name) { showToast('Version name cannot be empty.', 'error'); return; }
    if (snapshotsMeta.some(s => s.week_label.trim().toLowerCase() === name.toLowerCase())) {
      showToast(`A version named "${name}" already exists.`, 'error'); return;
    }
    try {
      await Store.publish({ label: name, source: 'Manual Save', registered: DATA.registered, kpis: DATA.kpis, learners: DATA.learners.filter(l => l.track !== 'Cybersecurity'), publish: false });
      await refreshSnapshots();
      renderSnapshotTable();
      showToast(`Saved version "${name}".`, 'success');
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function renameSnapshot(id) {
    const snap = snapshotsMeta.find(s => s.id === id);
    if (!snap) return;
    const next = prompt('Rename this version:', snap.week_label);
    if (next === null) return;
    const name = next.trim();
    if (!name) { showToast('Version name cannot be empty.', 'error'); return; }
    if (name === snap.week_label) return;
    try {
      await Store.rename(id, name);
      await refreshSnapshots();
      if (id === viewingId && DATA) { DATA.week_label = name; renderTimestamp(); updateViewingBanner(); }
      renderSnapshotTable();
      showToast(`Renamed version to "${name}".`, 'success');
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function deleteSnapshot(id) {
    const snap = snapshotsMeta.find(s => s.id === id);
    if (!snap) return;
    if (!confirm(`Delete version "${snap.week_label}" for everyone? It is hidden from all users and can only be recovered by the project owner.`)) return;
    try {
      await Store.remove(id);
      await refreshSnapshots();
      if (id === viewingId) await loadSnapshot(publishedId);
      renderSnapshotTable();
      showToast(`Deleted version "${snap.week_label}".`, 'success');
    } catch (e) { showToast(e.message, 'error'); }
  }

  // One-time move of versions saved in this browser by the old version of the dashboard.
  // The browser copy is never cleared by this code.
  async function importLegacySnapshots() {
    let legacy = [];
    try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEYS.snapshots) || '[]'); } catch (e) { legacy = []; }
    if (!legacy.length) { showToast('No older versions found in this browser.', 'info'); return; }
    if (!confirm(`Copy ${legacy.length} version(s) saved in this browser to the shared database? Existing versions with the same name are replaced.`)) return;
    const ordered = legacy.slice().sort((a, b) => new Date(a.created_at || a.timestamp) - new Date(b.created_at || b.timestamp));
    let ok = 0, failed = [];
    for (const snap of ordered) {
      try {
        const d = snap.data || {};
        const learners = (Array.isArray(d.learners) ? d.learners : []).filter(l => l.track !== 'Cybersecurity');
        const k = snap.kpis || d.kpis;
        if (!learners.length || !k || !k.cs || !k.da) throw new Error('incomplete data');
        const registered = { cs: k.cs.total_registered, da: k.da.total_registered };
        await Store.publish({
          label: snap.week_label, source: `Imported (${snap.source || 'Upload'})`, registered, kpis: k, learners,
          publish: false, createdAt: snap.created_at || snap.timestamp || null,
        });
        ok++;
      } catch (e) { failed.push(`${snap.week_label}: ${e.message}`); }
    }
    await refreshSnapshots();
    renderSnapshotTable();
    showToast(`Imported ${ok} version(s).` + (failed.length ? ` Skipped ${failed.length}: ${failed.join('; ')}` : ''), failed.length ? 'error' : 'success');
  }

  // Backup of the version being viewed (includes learner details: store it securely)
  function exportBackup() {
    if (!DATA) { showToast('Nothing to export.', 'error'); return; }
    const blob = new Blob([JSON.stringify({ week_label: DATA.week_label, registered: DATA.registered, kpis: DATA.kpis, learners: DATA.learners }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ALX_UN_Women_backup_${DATA.week_label.replace(/[^\w-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // =========================================================================
  // LEARNER DIRECTORY TABLE
  // =========================================================================

  // One-time wiring of the directory controls. Called once at startup so
  // re-renders never stack duplicate event listeners.
  function setupTableControls() {
    const searchInput = document.getElementById('searchInput');
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    const filterTrack = document.getElementById('filterTrack');
    const activationChips = document.getElementById('activationChips');
    const performanceChips = document.getElementById('performanceChips');
    const exportBtn = document.getElementById('exportCsvBtn');

    if (searchInput) {
      searchInput.addEventListener('input', () => {
        if (clearSearchBtn) {
          if (searchInput.value.trim().length > 0) clearSearchBtn.classList.remove('hidden');
          else clearSearchBtn.classList.add('hidden');
        }
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          currentPage = 1;
          filterAndRender();
        }, 120);
      });
    }

    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        clearSearchBtn.classList.add('hidden');
        currentPage = 1;
        filterAndRender();
      });
    }

    if (filterTrack) {
      filterTrack.addEventListener('change', () => {
        activeTrackFilter = filterTrack.value;
        currentPage = 1;
        filterAndRender();
      });
    }

    if (activationChips) {
      activationChips.querySelectorAll('.chip').forEach(chip => {
        chip.addEventListener('click', () => {
          activeActivationFilter = chip.dataset.activation;
          updateChipUI();
          currentPage = 1;
          filterAndRender();
        });
      });
    }

    if (performanceChips) {
      performanceChips.querySelectorAll('.chip').forEach(chip => {
        chip.addEventListener('click', () => {
          activePerformanceFilter = chip.dataset.performance;
          updateChipUI();
          currentPage = 1;
          filterAndRender();
        });
      });
    }

    document.querySelectorAll('.smart-table th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (sortColumn === col) {
          sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
        } else {
          sortColumn = col;
          sortDirection = 'asc';
        }
        document.querySelectorAll('.smart-table th').forEach(h => {
          h.classList.remove('sorted');
          h.setAttribute('aria-sort', 'none');
        });
        th.classList.add('sorted');
        th.setAttribute('aria-sort', sortDirection === 'asc' ? 'ascending' : 'descending');
        const icon = th.querySelector('.sort-icon');
        if (icon) icon.innerHTML = sortDirection === 'asc' ? '&#8593;' : '&#8595;';
        filterAndRender();
      });
    });

    if (exportBtn) exportBtn.addEventListener('click', exportCSV);
  }

  function updateChipUI() {
    document.querySelectorAll('#activationChips .chip').forEach(chip => {
      const match = chip.dataset.activation === activeActivationFilter;
      chip.classList.toggle('active', match);
      chip.setAttribute('aria-checked', match ? 'true' : 'false');
    });

    document.querySelectorAll('#performanceChips .chip').forEach(chip => {
      const match = chip.dataset.performance === activePerformanceFilter;
      chip.classList.toggle('active', match);
      chip.setAttribute('aria-checked', match ? 'true' : 'false');
    });
  }

  function filterAndRender() {
    if (!DATA || !DATA.learners) {
      filteredLearners = [];
      renderTable();
      renderPagination();
      return;
    }

    const search = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();

    filteredLearners = DATA.learners.filter(l => {
      if (activeProgramView === 'cs' && l.track !== 'Cybersecurity') return false;
      if (activeProgramView === 'da' && l.track !== 'Data Analytics') return false;

      if (activeTrackFilter && l.track !== activeTrackFilter) return false;
      if (activeActivationFilter && l.activation_status !== activeActivationFilter) return false;
      if (activePerformanceFilter && l.status !== activePerformanceFilter) return false;

      if (search) {
        const text = `${l.full_name || ''} ${l.email} ${l.phone || ''} ${l.track} ${l.detail}`.toLowerCase();
        if (!text.includes(search)) return false;
      }
      return true;
    });

    filteredLearners.sort((a, b) => {
      let va = a[sortColumn];
      let vb = b[sortColumn];

      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;

      va = String(va).toLowerCase();
      vb = String(vb).toLowerCase();
      if (va < vb) return sortDirection === 'asc' ? -1 : 1;
      if (va > vb) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });

    renderTable();
    renderPagination();
  }

  function renderTable() {
    const tbody = document.getElementById('learnerTableBody');
    if (!tbody) return;

    if (filteredLearners.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7">
            <div class="empty-state" style="padding: 40px; text-align: center; color: var(--text-muted);">
              <div style="margin-bottom: 8px; color: var(--text-sub);">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              </div>
              <div style="font-weight: 600; color: var(--text-main); font-size: 14px;">${learnersLocked ? 'Learner details are private' : DATA ? 'No matching learners found' : 'No dashboard data published yet'}</div>
              <div style="font-size: 12px; margin-top: 4px;">${learnersLocked ? 'Sign in with your authorised account to see names, contact details and the action matrix.' : DATA ? 'Try clearing search filters or selecting a different view' : 'An administrator needs to upload the weekly DA summary file.'}</div>
              ${learnersLocked ? '<button class="btn btn-brand btn-sm" id="tableSignInBtn" style="margin-top: 12px;">Sign in</button>' : ''}
            </div>
          </td>
        </tr>
      `;
      const rc = document.getElementById('resultCount');
      if (rc) rc.textContent = 'Showing 0 learners';
      return;
    }

    const start = (currentPage - 1) * PAGE_SIZE;
    const page = filteredLearners.slice(start, start + PAGE_SIZE);

    const fragment = document.createDocumentFragment();
    const tempContainer = document.createElement('tbody');

    tempContainer.innerHTML = page.map(l => {
      const actBadgeClass = l.activation_status === 'Activated' ? 'activated' : 'not-activated';
      const perfBadgeClass = l.status === 'On Track' ? 'on-track' : 'off-track';
      const trackClass = l.track === 'Cybersecurity' ? 'cs' : 'da';

      return `
        <tr>
          <td style="font-weight: 600; color: var(--text-main);">${escapeHtml(l.full_name || '-')}</td>
          <td>
            <a href="mailto:${escapeHtml(l.email)}" style="color: var(--text-accent); text-decoration: none; font-weight: 500;">${escapeHtml(l.email)}</a>
          </td>
          <td style="font-size: 12px; color: var(--text-sub); font-variant-numeric: tabular-nums;">${l.phone ? `<a href="tel:${escapeHtml(l.phone)}" style="color: inherit; text-decoration: none;">${escapeHtml(l.phone)}</a>` : '-'}</td>
          <td><span class="track-tag ${trackClass}">${l.track === 'Cybersecurity' ? 'CS' : 'DA'}</span></td>
          <td style="font-size: 12px; color: var(--text-sub);">${escapeHtml(l.detail)}</td>
          <td>
            <span class="status-pill-badge ${actBadgeClass}">
              <span class="status-badge-dot"></span>${escapeHtml(l.activation_status)}
            </span>
          </td>
          <td>
            <span class="status-pill-badge ${perfBadgeClass}">
              <span class="status-badge-dot"></span>${escapeHtml(l.status)}
            </span>
          </td>
        </tr>
      `;
    }).join('');

    while (tempContainer.firstChild) {
      fragment.appendChild(tempContainer.firstChild);
    }

    tbody.innerHTML = '';
    tbody.appendChild(fragment);

    const rc = document.getElementById('resultCount');
    if (rc) {
      rc.textContent = `Showing ${start + 1} to ${Math.min(start + PAGE_SIZE, filteredLearners.length)} of ${filteredLearners.length} learners`;
    }

    requestAnimationFrame(() => {
      Motion.fadeUp(tbody.querySelectorAll('tr'), { stagger: 0.02, duration: 0.2 });
    });
  }

  function renderPagination() {
    const totalPages = Math.ceil(filteredLearners.length / PAGE_SIZE);
    const pag = document.getElementById('pagination');
    if (!pag) return;

    if (totalPages <= 1) {
      pag.innerHTML = '';
      return;
    }

    let html = `<button ${currentPage === 1 ? 'disabled' : ''} data-page="${currentPage - 1}" aria-label="Previous page">‹</button>`;

    const maxButtons = 7;
    let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
    let endPage = Math.min(totalPages, startPage + maxButtons - 1);
    if (endPage - startPage < maxButtons - 1) {
      startPage = Math.max(1, endPage - maxButtons + 1);
    }

    for (let i = startPage; i <= endPage; i++) {
      html += `<button class="${i === currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
    }

    html += `<button ${currentPage === totalPages ? 'disabled' : ''} data-page="${currentPage + 1}" aria-label="Next page">›</button>`;

    pag.innerHTML = html;

    pag.querySelectorAll('button[data-page]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentPage = parseInt(btn.dataset.page, 10);
        renderTable();
        renderPagination();
        document.getElementById('tableSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function exportCSV() {
    if (!filteredLearners || filteredLearners.length === 0) {
      showStatus('No learners available to export.', 'error');
      return;
    }

    const headers = ['Full Name', 'Email', 'Phone Number', 'Track', 'Program Detail', 'Activation Status', 'Performance Status'];
    const rows = filteredLearners.map(l => [
      l.full_name || '',
      l.email,
      l.phone || '',
      l.track,
      l.detail,
      l.activation_status,
      l.status,
    ]);

    const csv = [
      headers.join(','),
      ...rows.map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ALX_UN_Women_Learners_${DATA ? DATA.week_label : 'export'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // =========================================================================
  // SIGN-IN & MODE SWITCHING (real server-side auth; no secrets in this file)
  // =========================================================================

  function setupModeSwitch() {
    const viewBtn = document.getElementById('viewModeBtn');
    const adminBtn = document.getElementById('adminModeBtn');
    const mobileViewBtn = document.getElementById('mobileViewModeBtn');
    const mobileAdminBtn = document.getElementById('mobileAdminModeBtn');
    const openVerBtn = document.getElementById('openVersionModalBtn');

    const goView = () => { setAdminMode(false); closeMobileNav(); };
    const goAdmin = () => { if (Store.isAdmin()) setAdminMode(true); closeMobileNav(); };
    viewBtn?.addEventListener('click', goView);
    mobileViewBtn?.addEventListener('click', goView);
    adminBtn?.addEventListener('click', goAdmin);
    mobileAdminBtn?.addEventListener('click', goAdmin);
    openVerBtn?.addEventListener('click', () => showVersionHistoryModal());
    document.getElementById('headerVersionPill')?.addEventListener('click', () => showVersionHistoryModal());

    ['authBtn', 'mobileAuthBtn'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', async () => {
        closeMobileNav();
        if (Store.isSignedIn()) {
          await Store.signOut();
          setAdminMode(false);
          await onAuthChanged();
          showToast('Signed out.', 'info');
        } else showLoginModal();
      });
    });
    document.getElementById('retryConnectionBtn')?.addEventListener('click', retryConnection);
    document.getElementById('backToPublishedBannerBtn')?.addEventListener('click', async () => { if (publishedId) await loadSnapshot(publishedId); });
    document.getElementById('tableSection')?.addEventListener('click', (e) => { if (e.target.closest('#tableSignInBtn')) showLoginModal(); });

    ['weekLabelInput', 'registeredDa'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
    });
  }

  function updateAuthUi() {
    const signedIn = Store.isSignedIn();
    const admin = Store.isAdmin();
    ['adminModeBtn', 'mobileAdminModeBtn'].forEach(id => document.getElementById(id)?.classList.toggle('hidden', !admin));
    ['authBtn', 'mobileAuthBtn'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.textContent = signedIn ? 'Sign out' : 'Sign in';
      b.title = signedIn ? `Signed in as ${Store.userEmail()}` : 'Sign in to see learner details';
    });
    if (!admin) setAdminMode(false);
  }

  function setAdminMode(isAdmin) {
    const viewBtn = document.getElementById('viewModeBtn');
    const adminBtn = document.getElementById('adminModeBtn');
    const mobileViewBtn = document.getElementById('mobileViewModeBtn');
    const mobileAdminBtn = document.getElementById('mobileAdminModeBtn');
    const adminBanner = document.getElementById('adminBanner');
    if (isAdmin) {
      viewBtn?.classList.remove('active'); mobileViewBtn?.classList.remove('active');
      adminBtn?.classList.add('active'); mobileAdminBtn?.classList.add('active');
      adminBanner?.classList.remove('hidden');
      adminBanner?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      adminBtn?.classList.remove('active'); mobileAdminBtn?.classList.remove('active');
      viewBtn?.classList.add('active'); mobileViewBtn?.classList.add('active');
      adminBanner?.classList.add('hidden');
    }
  }

  function setupAuthModal() {
    const modal = document.getElementById('adminLoginModal');
    const closeBtn = document.getElementById('loginModalClose');
    const cancelBtn = document.getElementById('loginCancelBtn');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const emailInput = document.getElementById('authEmail');
    const passwordInput = document.getElementById('authPassword');
    const errorEl = document.getElementById('loginError');
    if (!modal) return;

    function hideModal() {
      modal.classList.add('hidden');
      errorEl?.classList.add('hidden');
      if (passwordInput) passwordInput.value = '';
    }

    async function attemptLogin() {
      const email = (emailInput?.value || '').trim();
      const password = passwordInput?.value || '';
      if (!email || !password) {
        if (errorEl) { errorEl.textContent = 'Enter your email and password.'; errorEl.classList.remove('hidden'); }
        return;
      }
      if (submitBtn) submitBtn.disabled = true;
      try {
        await Store.signIn(email, password);
        hideModal();
        await onAuthChanged();
        showToast(Store.isAdmin() ? 'Signed in as administrator.' : 'Signed in.', 'success');
      } catch (e) {
        if (errorEl) { errorEl.textContent = e.message; errorEl.classList.remove('hidden'); }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    }

    closeBtn?.addEventListener('click', hideModal);
    cancelBtn?.addEventListener('click', hideModal);
    submitBtn?.addEventListener('click', attemptLogin);
    [emailInput, passwordInput].forEach(i => i?.addEventListener('keydown', (e) => { if (e.key === 'Enter') attemptLogin(); }));
    modal.addEventListener('click', (e) => { if (e.target === modal) hideModal(); });
  }

  function showLoginModal() {
    const modal = document.getElementById('adminLoginModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    setTimeout(() => document.getElementById('authEmail')?.focus(), 100);
  }

  // =========================================================================
  // MOBILE NAVIGATION & THEME TOGGLE
  // =========================================================================

  function setupMobileNav() {
    const toggleBtn = document.getElementById('hamburgerToggleBtn');
    const menu = document.getElementById('mobileNavMenu');
    const mobileVersionPill = document.getElementById('mobileHeaderVersionPill');
    if (!toggleBtn || !menu) return;

    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = menu.classList.contains('hidden');
      if (isHidden) {
        menu.classList.remove('hidden');
        toggleBtn.setAttribute('aria-expanded', 'true');
        toggleBtn.querySelector('.hamburger-icon-open')?.classList.add('hidden');
        toggleBtn.querySelector('.hamburger-icon-close')?.classList.remove('hidden');
      } else {
        closeMobileNav();
      }
    });

    if (mobileVersionPill) {
      mobileVersionPill.addEventListener('click', () => {
        showVersionHistoryModal();
        closeMobileNav();
      });
    }

    document.addEventListener('click', (e) => {
      if (!menu.classList.contains('hidden')) {
        const header = document.querySelector('.top-header');
        if (header && !header.contains(e.target)) closeMobileNav();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) closeMobileNav();
    });
  }

  function closeMobileNav() {
    const menu = document.getElementById('mobileNavMenu');
    const toggleBtn = document.getElementById('hamburgerToggleBtn');
    if (!menu) return;
    menu.classList.add('hidden');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', 'false');
      toggleBtn.querySelector('.hamburger-icon-open')?.classList.remove('hidden');
      toggleBtn.querySelector('.hamburger-icon-close')?.classList.add('hidden');
    }
  }

  function setupThemeToggle() {
    const toggle = document.getElementById('themeToggle');
    const container = document.getElementById('themeIconContainer');
    const html = document.documentElement;
    if (!toggle || !container) return;

    const saved = localStorage.getItem('dashboard-theme');
    if (saved) {
      html.setAttribute('data-theme', saved);
      container.innerHTML = saved === 'light' ? ICONS.sun : ICONS.moon;
    }

    toggle.addEventListener('click', () => {
      const current = html.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      html.setAttribute('data-theme', next);
      container.innerHTML = next === 'light' ? ICONS.sun : ICONS.moon;
      localStorage.setItem('dashboard-theme', next);

      renderHealthChart();
    });
  }

  function showStatus(msg, type) {
    const el = document.getElementById('uploadStatus');
    if (el) {
      el.className = `upload-feedback ${type}`;
      el.textContent = msg;
    }
    // Mirror upload feedback as a toast so it is visible outside the admin panel
    if (type === 'success' || type === 'error') showToast(msg, type);
  }

  // Lightweight toast notifications for action feedback (success / error / info)
  let toastTimer = null;
  function showToast(msg, type = 'info') {
    let host = document.getElementById('toastHost');
    if (!host) {
      host = document.createElement('div');
      host.id = 'toastHost';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    host.innerHTML = `
      <div class="toast toast-${type}">
        <span class="toast-dot"></span>
        <span class="toast-msg"></span>
      </div>`;
    host.querySelector('.toast-msg').textContent = msg;
    const toast = host.querySelector('.toast');
    requestAnimationFrame(() => toast.classList.add('toast-visible'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('toast-visible');
      setTimeout(() => { if (host.contains(toast)) host.innerHTML = ''; }, 250);
    }, 3200);
  }

  const _escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const _escapeRe = /[&<>"']/g;
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(_escapeRe, ch => _escapeMap[ch]);
  }

})();
