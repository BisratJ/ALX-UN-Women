// Anon-key-only check of a deployed project. Usage:
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/verify-deployment.mjs   (needs: npm i @supabase/supabase-js)
import { createClient } from '@supabase/supabase-js';
const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_ANON_KEY'); process.exit(2); }
const c = createClient(url, key, { auth: { persistSession: false } });
let bad = 0;
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) bad++; };

const su = await c.auth.signUp({ email: `probe-${Date.now()}@example.invalid`, password: 'Probe-' + Math.random().toString(36).slice(2) + '!1' });
check(!!su.error || !su.data.session, 'public sign-up is refused (no session issued)');
const snaps = await c.from('snapshots').select('id,kpis').limit(1);
check(!snaps.error, 'anonymous visitors can read aggregate KPIs');
const data = await c.from('snapshot_data').select('learners').limit(1);
check(!!data.error || (data.data || []).length === 0, 'anonymous visitors cannot read learner rows');
const cb = await c.from('snapshots').select('created_by').limit(1);
check(!!cb.error, 'created_by is not exposed');
const csf = await c.from('cs_final').select('learners').limit(1);
check(!csf.data || csf.data.length === 0, 'anonymous visitors cannot read the Cybersecurity learner list');
const pub = await c.rpc('publish_snapshot', { p_label: 'probe', p_source: 'probe', p_registered: {}, p_kpis: {}, p_learners: [] });
check(!!pub.error, 'anonymous visitors cannot publish');
const adm = await c.rpc('am_i_admin');
check(!!adm.error, 'anonymous visitors cannot call admin functions');
process.exit(bad ? 1 : 0);
