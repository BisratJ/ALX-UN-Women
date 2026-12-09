/**
 * Classification rules, CSV parsing and upload validation.
 *
 * Source of truth for Data Analytics: the Google Sheet "Summary" formula
 * (W26_DA_Summary_1209). The sheet decides Status and Activation; this module
 * does not reclassify learners. It reads the Summary CSV exactly as exported,
 * then checks every row against the sheet's rule and reports disagreements.
 *
 * Sheet rule (DA):
 *   Class order  : WALX_C#1(1) DA-1(2) PF-1(3) DA-2(4) | PF-2(5) DA-3(6) DA-4(7) DA-5(8) PF-3(9) PF-4(10) PF-5(11)
 *   Status       : level 1-4 = Off Track, level 5+ = On Track  (highest class reached)
 *   Activation   : Activated when level >= 1 or any tracker row has "Is enrollment activated" = Yes
 * Cyber Security has no sheet formula available; the CSV Status/Activation are
 * taken as given and checked against the documented score rule (score > 0 activated, score >= 50 on track).
 */
(function (root) {
  'use strict';

  const DA_CLASS_LEVELS = {
    'WALX_C#1': 1, 'DA-1_rolling': 2, 'PF-1_rolling': 3, 'DA-2_rolling': 4,
    'PF-2_rolling': 5, 'DA-3_rolling': 6, 'DA-4_rolling': 7, 'DA-5_rolling': 8,
    'PF-3_rolling': 9, 'PF-4_rolling': 10, 'PF-5_rolling': 11,
  };
  const DA_ON_TRACK_FROM_LEVEL = 5;
  const CS_ACTIVATED_ABOVE = 0;
  const CS_ON_TRACK_AT_LEAST = 50;

  // ---------------------------------------------------------------- CSV
  // RFC 4180: quoted fields, "" escapes, embedded commas and newlines, BOM, CRLF.
  function parseCsv(text) {
    if (text && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
        } else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(v => v.trim() !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some(v => v.trim() !== '')) rows.push(row);
    if (!rows.length) return { headers: [], records: [] };
    const headers = rows[0].map(h => h.trim());
    const records = rows.slice(1).map((r, idx) => {
      const rec = { __line: idx + 2 };
      headers.forEach((h, k) => { rec[h] = r[k] != null ? r[k].trim() : ''; });
      return rec;
    });
    return { headers, records };
  }

  // ---------------------------------------------------------------- helpers
  function stripEmoji(s) { return String(s == null ? '' : s).replace(/[^\w\s%#.>-]/g, '').replace(/\s+/g, ' ').trim(); }
  function pick(rec, test) { const k = Object.keys(rec).find(h => test(h.trim().toLowerCase())); return k == null ? undefined : rec[k]; }
  function parseStatus(raw) {
    const v = stripEmoji(raw).toLowerCase();
    if (v === 'on track') return 'On Track';
    if (v === 'off track') return 'Off Track';
    return null;
  }
  function parseActivation(raw) {
    const v = stripEmoji(raw).toLowerCase();
    if (v === 'activated') return 'Activated';
    if (v === 'not activated') return 'Not Activated';
    return null;
  }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const cleanText = v => { const t = String(v == null ? '' : v).trim(); return !t || t.toLowerCase() === 'n/a' ? null : t; };

  // ---------------------------------------------------------------- headers
  function checkHeaders(program, headers) {
    const h = headers.map(x => x.toLowerCase());
    const need = ['email', 'status'];
    const missing = need.filter(n => !h.includes(n));
    if (!h.some(x => x.includes('activation'))) missing.push('Activation Status');
    if (program === 'DA' && !h.some(x => x.includes('latest class'))) missing.push('Latest Class');
    if (program === 'CS' && !h.some(x => x.includes('score'))) missing.push('LMS Overall Score');
    return missing.length ? `Missing required column(s): ${missing.join(', ')}.` : null;
  }

  // ---------------------------------------------------------------- normalise
  /**
   * @returns {{learners:Array, errors:Array, warnings:Array, invalidLines:Set}}
   * errors   : rows that cannot be used (bad email, unknown Status, duplicate...)
   * warnings : rows usable as given but contradicting the rule (shown, never silently changed)
   */
  function normalizeRows(program, records) {
    const learners = [], errors = [], warnings = [];
    const seen = new Map();
    const invalidLines = new Set();
    const err = (line, msg) => { errors.push({ line, msg }); invalidLines.add(line); };

    records.forEach(rec => {
      const line = rec.__line;
      const email = String(pick(rec, k => k === 'email') || '').trim().toLowerCase();
      if (!email) return err(line, 'Missing email.');
      if (!EMAIL_RE.test(email)) return err(line, `Invalid email "${email}".`);
      if (seen.has(email)) return err(line, `Duplicate email (first seen on line ${seen.get(email)}).`);
      seen.set(email, line);

      const status = parseStatus(pick(rec, k => k === 'status'));
      const activation = parseActivation(pick(rec, k => k.includes('activation')));
      const rawStatus = pick(rec, k => k === 'status');
      const rawAct = pick(rec, k => k.includes('activation'));
      if (!status) return err(line, `Unrecognised Status "${rawStatus}" (expected On Track or Off Track). The sheet could not classify this learner.`);
      if (!activation) return err(line, `Unrecognised Activation Status "${rawAct}" (expected Activated or Not Activated).`);

      const base = {
        email,
        full_name: cleanText(pick(rec, k => k.includes('full name') || k === 'name')),
        phone: cleanText(pick(rec, k => k.includes('phone'))),
        status, activation_status: activation, performance_status: status,
      };

      if (program === 'DA') {
        const latestClass = String(pick(rec, k => k.includes('latest class')) || '').trim();
        const levelRaw = String(pick(rec, k => k === 'level') || '').trim();
        const lvl = levelRaw === '' ? null : Number(levelRaw);
        const known = Object.prototype.hasOwnProperty.call(DA_CLASS_LEVELS, latestClass);
        if (lvl != null && (!Number.isFinite(lvl) || lvl < 0 || lvl > 11)) return err(line, `Invalid Level "${levelRaw}".`);
        if (latestClass && !known) warnings.push({ line, msg: `Class "${latestClass}" is not in the sheet's class list.` });
        if (known && lvl != null && DA_CLASS_LEVELS[latestClass] !== lvl) warnings.push({ line, msg: `Level ${lvl} does not match class ${latestClass}.` });
        const level = known ? DA_CLASS_LEVELS[latestClass] : lvl;
        if (level != null && level > 0) {
          const expect = level >= DA_ON_TRACK_FROM_LEVEL ? 'On Track' : 'Off Track';
          if (status !== expect) warnings.push({ line, msg: `Status ${status} contradicts the sheet rule for ${latestClass || 'level ' + level} (expected ${expect}).` });
          if (activation !== 'Activated') warnings.push({ line, msg: `Not Activated but already in ${latestClass || 'level ' + level}.` });
        }
        learners.push(Object.assign(base, {
          track: 'Data Analytics', lms_overall_score: null,
          latest_class: latestClass || null, level: level != null ? String(level) : null,
          detail: latestClass ? `${latestClass} (L${level != null ? level : '?'})` : '-',
        }));
      } else {
        const scoreRaw = String(pick(rec, k => k.includes('score')) || '').replace('%', '').trim();
        const score = scoreRaw === '' ? null : Number(scoreRaw);
        if (score != null && (!Number.isFinite(score) || score < 0 || score > 100)) return err(line, `Invalid LMS Overall Score "${scoreRaw}".`);
        if (score != null) {
          const expAct = score > CS_ACTIVATED_ABOVE ? 'Activated' : 'Not Activated';
          const expPerf = score >= CS_ON_TRACK_AT_LEAST ? 'On Track' : 'Off Track';
          if (activation !== expAct) warnings.push({ line, msg: `Activation ${activation} contradicts score ${score} (expected ${expAct}).` });
          if (status !== expPerf) warnings.push({ line, msg: `Status ${status} contradicts score ${score} (expected ${expPerf}).` });
        }
        const rounded = score != null ? Math.round(score * 100) / 100 : null;
        learners.push(Object.assign(base, {
          track: 'Cybersecurity', lms_overall_score: rounded, latest_class: null, level: null,
          detail: rounded != null ? `LMS Score: ${rounded}%` : '-',
        }));
      }
    });
    return { learners, errors, warnings, invalidLines };
  }

  // ---------------------------------------------------------------- KPIs
  /**
   * registered: enrolment size entered by the admin (the learners the sponsor paid for).
   * Pending Activation = registered - activated. It deliberately includes registered learners
   * who have not yet appeared in the tracker (not onboarded); activated learners are a subset
   * of registered, so the two populations are consistent.
   */
  function computeKpis(learners, registered) {
    const one = (list, total) => {
      const activated = list.filter(l => l.activation_status === 'Activated').length;
      const onTrack = list.filter(l => l.status === 'On Track').length;
      const offTrack = list.filter(l => l.status === 'Off Track').length;
      const pct = n => (total > 0 ? ((n / total) * 100).toFixed(1) : '0.0');
      return {
        total_registered: total,
        total_onboarded: list.length,
        total_activated: activated,
        total_not_activated: Math.max(0, total - activated),
        total_on_track: onTrack,
        total_off_track: offTrack,
        activation_rate: pct(activated),
        on_track_rate: pct(onTrack),
      };
    };
    const cs = learners.filter(l => l.track === 'Cybersecurity');
    const da = learners.filter(l => l.track === 'Data Analytics');
    return {
      combined: one(learners, registered.cs + registered.da),
      cs: one(cs, registered.cs),
      da: one(da, registered.da),
    };
  }

  // Suggest "Week 26 - 2026-12-09" from a name like W26_DA_Summary_1209.csv
  function suggestLabel(filename, today) {
    const m = /W(\d{1,2})[_\s-].*?[_\s-](\d{2})(\d{2})\.csv$/i.exec(filename || '');
    if (!m) return null;
    const year = (today || new Date()).getFullYear();
    return `Week ${Number(m[1])} - ${year}-${m[2]}-${m[3]}`;
  }

  const api = { DA_CLASS_LEVELS, parseCsv, checkHeaders, normalizeRows, computeKpis, suggestLabel, parseStatus, parseActivation };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof window !== 'undefined' ? window : globalThis);
