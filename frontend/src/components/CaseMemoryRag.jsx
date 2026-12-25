import { useEffect, useState } from 'react';
import { Cpu, Database, Search, Sparkles } from 'lucide-react';
import { api } from '../api.js';
import EvidencePanel from './EvidencePanel.jsx';

const SAMPLE_QUERIES = [
  {
    label: 'Semantic Paraphrase: Dry Tap (No Water)',
    query: 'My tap has been completely dry for three days with zero pressure in the ward',
    taluka: '',
    category_id: '',
  },
  {
    label: 'Marathi Voice: Burst Water Pipeline',
    query: 'माझ्या भागात Kinwat Town येथे पाण्याचा पाईप फुटला आहे आणि रस्त्यावर पाणी वाहत आहे',
    taluka: 'Kinwat',
    category_id: '',
  },
  {
    label: 'Electrical Hazard: Sparking Cable',
    query: 'Live power cable hanging near school gate and sparking dangerously',
    taluka: '',
    category_id: '',
  },
  {
    label: 'Overflowing Gutter & Stagnant Rainwater',
    query: 'Roadside sewer gutter is clogged and dirty water is stagnating near houses',
    taluka: 'Mukhed',
    category_id: '',
  },
];

export default function CaseMemoryRag({ categories, talukas, refreshSignal }) {
  const [stats, setStats] = useState(null);
  const [queryText, setQueryText] = useState(SAMPLE_QUERIES[0].query);
  const [categoryId, setCategoryId] = useState('');
  const [taluka, setTaluka] = useState('');
  const [topK, setTopK] = useState(5);
  const [historyOnly, setHistoryOnly] = useState(true);
  const [publicMode, setPublicMode] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const runSearch = async (overrides = null) => {
    const q = overrides?.query ?? queryText;
    const cat = overrides?.category_id ?? categoryId;
    const tal = overrides?.taluka ?? taluka;
    if (!q.trim() || q.trim().length < 2) {
      setError('Enter at least 2 characters to embed and retrieve similar cases.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await api.ragSearch({
        query_text: q,
        category_id: cat || null,
        taluka: tal || null,
        top_k: Number(topK),
        public_mode: publicMode,
        history_only: historyOnly,
      });
      setResult(res);
      if (res.vector_store_stats) {
        setStats(res.vector_store_stats);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch();
  }, [refreshSignal]);

  const handlePreset = (preset) => {
    setQueryText(preset.query);
    setTaluka(preset.taluka);
    setCategoryId(preset.category_id);
    runSearch(preset);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>Similar Grievances Reference</h1>
        <p className="card-subtitle" style={{ marginTop: 2 }}>
          Review past grievances and resolution notes as supporting context.
        </p>
      </div>
      <div className="kpi-grid">
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--cyan)' }}>
          <div className="kpi-label">Historical Precedents</div>
          <div className="kpi-val mono" style={{ color: 'var(--accent-cyan)' }}>
            {stats?.mock_history_vectors ?? 800}
          </div>
          <div className="kpi-sub">Archived resolved &amp; active cases</div>
        </div>
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--primary)' }}>
          <div className="kpi-label">New Submissions Indexed</div>
          <div className="kpi-val mono">
            {stats?.live_submission_vectors ?? 0}
          </div>
          <div className="kpi-sub">Recent portal submissions</div>
        </div>
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--green)' }}>
          <div className="kpi-label">Total Searchable Cases</div>
          <div className="kpi-val mono" style={{ color: 'var(--accent-green)' }}>
            {stats?.total_vectors ?? 800}
          </div>
          <div className="kpi-sub">Semantic &amp; regional index</div>
        </div>
      </div>

      <div className="grid-2-rag">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Database size={18} color="var(--accent-blue)" />
              Similar Case Search
            </h3>
            <span className="badge badge-purple">Reference Only</span>
          </div>

          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
            Search historical grievances in English, Marathi, Hindi, or Hinglish to review past resolutions and department actions.
          </div>

          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginBottom: 6 }}>
              Quick Search Examples:
            </div>
            <div className="kv-grid" style={{ padding: 0, border: 'none', background: 'transparent' }}>
              {SAMPLE_QUERIES.map((sq) => (
                <button
                  key={sq.label}
                  type="button"
                  className="scenario-btn"
                  style={{ padding: '7px 9px' }}
                  onClick={() => handlePreset(sq)}
                >
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent-blue)' }}>{sq.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                    {sq.query.slice(0, 62)}...
                  </div>
                </button>
              ))}
            </div>
          </div>

          <label htmlFor="rag-query-text" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
            Inbound Complaint / Semantic Query Text
          </label>
          <textarea
            id="rag-query-text"
            name="query_text"
            className="textarea"
            rows={3}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Describe complaint in English, Marathi, Hindi, or Hinglish..."
          />

          <div className="grid-3-rag" style={{ marginTop: 10 }}>
            <div>
              <label htmlFor="rag-category-id" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>
                Category Hint (Optional)
              </label>
              <select id="rag-category-id" name="category_id" className="select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Pure Semantic (No Hint)</option>
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.subcategory}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rag-taluka" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>
                Taluka Filter (Optional)
              </label>
              <select id="rag-taluka" name="taluka" className="select" value={taluka} onChange={(e) => setTaluka(e.target.value)}>
                <option value="">All 16 Talukas</option>
                {Object.keys(talukas).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rag-top-k" style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>
                Top-K Results
              </label>
              <select id="rag-top-k" name="top_k" className="select" value={topK} onChange={(e) => setTopK(Number(e.target.value))}>
                <option value={3}>Top 3</option>
                <option value={5}>Top 5</option>
                <option value={8}>Top 8</option>
                <option value={10}>Top 10</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 14, marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
            <label htmlFor="rag-history-only" style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input id="rag-history-only" name="history_only" type="checkbox" checked={historyOnly} onChange={(e) => setHistoryOnly(e.target.checked)} />
              Historical Cases Only
            </label>
            <label htmlFor="rag-public-mode" style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input id="rag-public-mode" name="public_mode" type="checkbox" checked={publicMode} onChange={(e) => setPublicMode(e.target.checked)} />
              Privacy Redaction Mode
            </label>
          </div>

          {error && (
            <div className="alert-box alert-dup" style={{ marginTop: 10 }}>
              {error}
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 12, width: '100%' }}
            onClick={() => runSearch()}
            disabled={loading}
          >
            <Search size={15} />
            {loading ? 'Searching Similar Cases...' : 'Search Similar Cases'}
          </button>

          {result?.query_embedding?.top_activated_concepts?.length > 0 && (
            <div
              style={{
                marginTop: 14,
                padding: 11,
                borderRadius: 10,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                fontSize: 12,
              }}
            >
              <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, marginBottom: 8 }}>
                <Cpu size={14} color="var(--accent-blue)" />
                Matched Grievance Themes
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {result.query_embedding.top_activated_concepts.map((c) => (
                  <span key={c.axis} className="badge badge-cyan" style={{ fontSize: 11 }}>
                    <Sparkles size={10} /> {c.concept}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Matching Precedents */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Matching Historical Precedents</h3>
            {result && (
              <span className="badge badge-green mono">
                {result.precedents?.length ?? 0} found
              </span>
            )}
          </div>

          {!result ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              Enter a description on the left to retrieve matching historical grievances and resolution actions.
            </div>
          ) : (
            <div style={{ maxHeight: 740, overflowY: 'auto', paddingRight: 4 }}>
              <EvidencePanel precedents={result.precedents} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
