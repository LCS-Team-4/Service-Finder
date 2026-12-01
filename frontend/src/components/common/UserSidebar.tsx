
import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LogOut,
  Mail,
  Shield,
  User,
  X,
  PlusCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useAuthContext } from '../../context/AuthContext';
import { getMySuggestions, type UserSuggestion } from '../../services/api';

interface UserSidebarProps {
  open: boolean;
  onClose: () => void;
  onSuggest: () => void;
}

export default function UserSidebar({ open, onClose, onSuggest }: UserSidebarProps) {
  const navigate = useNavigate();
  const { me, loading: authLoading, error, logout } = useAuthContext();

  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // State to handle the collapsible suggestions menu.
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);

  const fetchSuggestions = useCallback(async (signal: AbortSignal) => {
    setLoadingSuggestions(true);

    try {
      const results = await getMySuggestions();

      if (!signal.aborted) {
        setSuggestions(results);
      }
    } catch (error) {
      if (!signal.aborted) {
        console.error('Unable to fetch user suggestions:', error);
      }
    } finally {
      if (!signal.aborted) {
        setLoadingSuggestions(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    const controller = new AbortController();

    void fetchSuggestions(controller.signal);

    return () => controller.abort();
  }, [open, fetchSuggestions]);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', onKey);

    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  const initial = me?.email?.[0]?.toUpperCase() ?? '?';

  return (
    <>
      {open && <div className="user-sidebar-backdrop" onClick={onClose} />}

      <aside className={`user-sidebar ${open ? 'open' : ''}`}>
        <button
          className="user-sidebar-close"
          onClick={onClose}
          aria-label="Close menu"
        >
          <X size={18} />
        </button>

        <div className="user-profile">
          <div className="user-avatar" aria-hidden="true">{initial}</div>

          {authLoading ? (
            <p className="user-loading">Loading profile…</p>
          ) : error ? (
            <p className="user-error">{error}</p>
          ) : me ? (
            <>
              <h3 className="user-name">{me.email?.split('@')[0]}</h3>
              <p className="user-email"><Mail size={13} /> {me.email}</p>

              <span className={`user-role ${me.role === 'admin' ? 'admin' : 'user'}`}>
                {me.role === 'admin' ? <Shield size={12} /> : <User size={12} />}
                {' '}{me.role}
              </span>
            </>
          ) : (
            <p className="user-error">Profile unavailable.</p>
          )}
        </div>

        {/* Collapsible My Suggestions Section */}
        <div
          className="user-suggestions-accordion"
          style={{ marginTop: '20px', padding: '0 12px' }}
        >
          <button
            onClick={() => setIsSuggestionsOpen(!isSuggestionsOpen)}
            aria-expanded={isSuggestionsOpen}
            style={{
              width: '100%',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'none',
              border: 'none',
              padding: '10px 0',
              font: '600 13px "Cormorant SC", serif',
              letterSpacing: '1px',
              color: '#8b5a2b',
              textTransform: 'uppercase',
              cursor: 'pointer',
              borderBottom: '1px solid #c8a97e',
            }}
          >
            <span>My Suggestions ({suggestions.length})</span>
            {isSuggestionsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>

          {/* The list drops down only if open */}
          {isSuggestionsOpen && (
            <div style={{ maxHeight: '200px', overflowY: 'auto', marginTop: '10px' }}>
              {loadingSuggestions ? (
                <div style={{ textAlign: 'center', padding: '10px' }}>
                  <Loader2 className="spin" size={16} />
                </div>
              ) : suggestions.length === 0 ? (
                <p
                  className="user-empty-text"
                  style={{ fontSize: '12px', fontStyle: 'italic', color: '#6b4423' }}
                >
                  You haven't suggested any services yet.
                </p>
              ) : (
                <ul className="user-suggestion-list">
                  {suggestions.map((s) => (
                    <li
                      key={s.id}
                      className="user-suggestion-item"
                      style={{ padding: '8px 6px', fontSize: '12px' }}
                    >
                      <span className="suggestion-name">{s.name}</span>
                      <span className={`suggestion-status ${s.status}`}>{s.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="user-sidebar-actions" style={{ marginTop: 'auto' }}>
          <button
            className="user-admin-link"
            onClick={() => {
              onClose();
              onSuggest();
            }}
          >
            <PlusCircle size={16} /> Suggest a Service
          </button>

          <button className="user-logout" onClick={handleLogout}>
            <LogOut size={16} /> Log out
          </button>
        </div>
      </aside>
    </>
  );
}
