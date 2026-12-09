/**
 * Data access layer. The only module that talks to the backend (Supabase).
 * Everything else in the app calls Store.*, so the backend can be swapped
 * without touching the UI.
 */
(function (root) {
  'use strict';

  const cfg = root.APP_CONFIG || {};
  const SNAP_COLS = 'id,week_label,source,registered,kpis,learner_count,created_at,updated_at';
  let client = null;
  let adminFlag = false;
  let session = null;

  function configured() {
    return !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !/YOUR_/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY) && root.supabase);
  }

  function friendly(error) {
    if (!error) return null;
    const m = String(error.message || error);
    if (error.code === '42501' || /forbidden/i.test(m)) return new Error('You do not have permission to do that.');
    if (/snapshots_label_uq|duplicate key/i.test(m)) return new Error('A version with that name already exists.');
    if (/Failed to fetch|NetworkError|network/i.test(m)) return new Error('Cannot reach the server. Check your connection and try again.');
    return new Error(m);
  }
  async function unwrap(promise) {
    const { data, error } = await promise;
    if (error) throw friendly(error);
    return data;
  }

  async function refreshRole() {
    adminFlag = false;
    if (!session) return;
    try { adminFlag = (await client.rpc('am_i_admin')).data === true; } catch (e) { adminFlag = false; }
  }

  const Store = {
    configured,

    async init(onAuthChange) {
      if (!configured()) return { ok: false };
      client = root.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      });
      const { data } = await client.auth.getSession();
      session = data.session;
      await refreshRole();
      // Never await Supabase calls inside this callback (documented deadlock risk): defer the follow-up work.
      client.auth.onAuthStateChange((_event, s) => {
        const changed = (s && s.user && s.user.id) !== (session && session.user && session.user.id);
        session = s;
        if (changed) setTimeout(async () => { await refreshRole(); if (onAuthChange) onAuthChange(); }, 0);
      });
      return { ok: true };
    },

    isSignedIn: () => !!session,
    isAdmin: () => adminFlag,
    userEmail: () => (session && session.user && session.user.email) || null,

    async signIn(email, password) {
      if (!client) throw new Error('The dashboard is not connected to its database yet.');
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw new Error('Invalid email or password.');
      session = data.session;
      await refreshRole();
    },
    async signOut() { if (client) await client.auth.signOut(); session = null; adminFlag = false; },

    // Public: aggregate KPIs only
    async listSnapshots() {
      return unwrap(client.from('snapshots').select(SNAP_COLS).order('created_at', { ascending: false }));
    },
    async getPublishedId() {
      const row = await unwrap(client.from('app_state').select('published_snapshot_id').eq('id', 1).maybeSingle());
      return row ? row.published_snapshot_id : null;
    },
    // Signed-in only
    async getLearners(id) {
      const row = await unwrap(client.from('snapshot_data').select('learners').eq('snapshot_id', id).maybeSingle());
      return row ? row.learners : [];
    },

    // Signed-in only: the fixed Cybersecurity learner list (finished programme)
    async getCsFinalLearners() {
      const row = await unwrap(client.from('cs_final').select('learners').eq('id', 1).maybeSingle());
      return row && Array.isArray(row.learners) ? row.learners : [];
    },

    // Admin only (enforced again by the database)
    async publish({ label, source, registered, kpis, learners, publish = true, createdAt = null }) {
      return unwrap(client.rpc('publish_snapshot', {
        p_label: label, p_source: source, p_registered: registered, p_kpis: kpis,
        p_learners: learners, p_publish: publish, p_created_at: createdAt,
      }));
    },
    async rename(id, label) { return unwrap(client.rpc('rename_snapshot', { p_id: id, p_label: label })); },
    async setPublished(id) { return unwrap(client.rpc('set_published', { p_id: id })); },
    async remove(id) { return unwrap(client.rpc('delete_snapshot', { p_id: id })); },
  };

  root.Store = Store;
})(window);
