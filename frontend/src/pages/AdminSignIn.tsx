
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/Auth/AuthLayout';
import { loginRequest } from '../services/api';
import { useAuthContext } from '../context/AuthContext';

function AdminSignIn() {
  const navigate = useNavigate();
  const { refresh, logout } = useAuthContext();

  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function validateForm() {
    if (!email.trim()) return 'Enter your email address.';
    if (!password) return 'Enter your password.';
    if (password.length < 6) return 'Your password must be at least 6 characters.';
    return '';
  }

  function handleFieldChange(setValue: (value: string) => void, value: string) {
    setValue(value);
    if (errorMessage) setErrorMessage('');
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validationError = validateForm();

    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const response = await loginRequest(email.trim(), password);
      const session = response.session;

      if (!session?.access_token || !session.refresh_token) {
        setErrorMessage(
          response.needsEmailConfirmation
            ? 'Please confirm your email address before logging in.'
            : 'Login succeeded but no complete session was returned. Contact an administrator.'
        );
        return;
      }

      // Store authentication tokens before refreshing the shared auth context.
      localStorage.setItem('servicefinder_access_token', session.access_token);
      localStorage.setItem('servicefinder_refresh_token', session.refresh_token);

      // Refresh the shared context and verify the user's role before navigating.
      const authenticatedUser = await refresh();

      if (!authenticatedUser) {
        // Clean up — the user's profile could not be loaded.
        logout();
        setErrorMessage('Unable to verify your account. Please try again.');
        return;
      }

      if (authenticatedUser.role !== 'admin') {
        // Clean up — this was a regular user, not an admin.
        logout();
        setErrorMessage('This account does not have admin access.');
        return;
      }

      navigate('/admin/dashboard');
    } catch (error) {
      // Clean up authentication state if the login process fails.
      logout();

      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to log in. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout label="Admin sign in to Cape Guide">
      <div className="login-card" aria-labelledby="login-title">
        <div className="login-heading">
          <p className="panel-kicker">ADMIN ACCESS</p>
          <h2 id="login-title">Admin Login</h2>
          <p>Sign in to access the admin<br />dashboard and manage the system.</p>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          {errorMessage && (
            <p className="form-error" role="alert">
              {errorMessage}
            </p>
          )}

          <label className="field-label" htmlFor="email">Email address</label>
          <div className="input-wrap">
            <span className="input-icon" aria-hidden="true">✉</span>
            <input
              id="email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => handleFieldChange(setEmail, event.target.value)}
              placeholder="Admin email address"
              autoComplete="email"
              aria-invalid={Boolean(errorMessage)}
              required
            />
          </div>

          <label className="field-label" htmlFor="password">Password</label>
          <div className="input-wrap">
            <span className="input-icon" aria-hidden="true">♙</span>
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => handleFieldChange(setPassword, event.target.value)}
              placeholder="Enter password"
              autoComplete="current-password"
              aria-invalid={Boolean(errorMessage)}
              required
            />
            <button
              className="visibility-button"
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? '◉' : '◌'}
            </button>
          </div>

          <div className="form-options">
            <label className="remember-option">
              <input type="checkbox" defaultChecked />
              <span>Remember me</span>
            </label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>

          <button className="submit-button" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Logging in...' : <>Log In <span aria-hidden="true">→</span></>}
          </button>
        </form>

        <p className="signup-prompt">
          Not an admin? <Link to="/login">Go to user login</Link>
        </p>
      </div>
    </AuthLayout>
  );
}

export default AdminSignIn;
