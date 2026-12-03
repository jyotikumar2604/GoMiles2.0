import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mail, Lock } from 'lucide-react';
import { Field } from '../components/TripFields.jsx';
import { Alert } from '../components/UI.jsx';
import { ownerLogin, errText } from '../services/ownerApi.js';

// The real owner login. There is no sign-up: the owner account is created on the server with `npm run create-owner`.
export default function OwnerLogin() {
  const nav = useNavigate();
  const [v, setV] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const p = (n) => ({ id: n, value: v[n], onChange: (e) => setV((s) => ({ ...s, [n]: e.target.value })), 'aria-invalid': errors[n] ? true : undefined, 'aria-describedby': errors[n] ? n + '-err' : undefined });
  const submit = async (e) => {
    e.preventDefault(); setProblem('');
    const er = {};
    if (!/^\S+@\S+\.\S+$/.test(v.email)) er.email = 'Enter your email address.';
    if (!v.password) er.password = 'Enter your password.';
    setErrors(er); const first = Object.keys(er)[0]; if (first) { document.getElementById(first)?.focus(); return; }
    setBusy(true); const r = await ownerLogin(v.email.trim(), v.password); setBusy(false);
    if (r.ok) nav('/owner'); else setProblem(errText(r));
  };
  return (
    <div className="wrap page auth">
      <div className="auth-copy"><h1>Owner login</h1><p className="lead">Sign in to review requests, send quotes and manage trips.</p></div>
      <div className="stack">
        {problem && <Alert tone="error" title="Could not sign in">{problem}</Alert>}
        <form onSubmit={submit} noValidate className="card-form">
          <div className="fields one">
            <Field id="email" label="Email" icon={Mail} error={errors.email}><input type="email" autoComplete="username" {...p('email')} /></Field>
            <Field id="password" label="Password" icon={Lock} error={errors.password}><input type="password" autoComplete="current-password" {...p('password')} /></Field>
          </div>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Signing in\u2026' : 'Log in'}</button>
        </form>
        <p className="muted">Customers do not need an account: use your booking reference and tracking code on the booking status page.</p>
      </div>
    </div>
  );
}
