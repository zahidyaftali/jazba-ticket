import React, { useState } from 'react';
import { motion } from 'motion/react';
import { 
  ArrowLeft, 
  Mail, 
  Lock, 
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle
} from 'lucide-react';
import { signInWithEmailAndPassword, GoogleAuthProvider, FacebookAuthProvider, signInWithPopup, getAdditionalUserInfo, sendPasswordResetEmail, auth, socialSignInErrorMessage, accountEmail } from '../firebase';
import { createUserProfile } from '../services/backendService';
import { isTwoStepCancel, useTwoStepGate } from './TwoStep';
import { GlowField, TicketDoodles } from './Decor';

interface LoginPageProps {
  onBack: () => void;
  onSuccess: (user: { email: string; name: string }) => void;
  onSwitchToSignup: () => void;
  initialMode?: 'login' | 'signup';
}

export default function LoginPage({ onBack, onSuccess, onSwitchToSignup }: LoginPageProps) {
  const gate = useTwoStepGate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Forgot password flow
  const [showResetForm, setShowResetForm] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const [resetError, setResetError] = useState('');

  // Simple validation
  const validateEmail = (val: string) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!email) {
      setErrorMessage('Please enter your email to proceed.');
      return;
    }

    if (!validateEmail(email)) {
      setErrorMessage('Invalid email address format.');
      return;
    }

    if (!password || password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);

    try {
      const userCredential = await gate.run(() => signInWithEmailAndPassword(auth, email, password));
      const valUser = userCredential.user;
      setLoading(false);
      onSuccess({
        email: valUser.email || email,
        name: valUser.displayName || valUser.email?.split('@')[0] || 'Concert Fan'
      });
    } catch (err: any) {
      setLoading(false);
      if (isTwoStepCancel(err)) return;
      let friendlyMessage = 'Sign-in failed. Please check your email and password and try again.';
      if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        friendlyMessage = "Incorrect email or password. If you don't have an account yet, sign up first.";
      } else if (err.message) {
        friendlyMessage = err.message;
      }
      setErrorMessage(friendlyMessage);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError('');
    setResetMessage('');

    if (!validateEmail(resetEmail)) {
      setResetError('Enter a valid email address to receive the reset link.');
      return;
    }

    setResetLoading(true);
    try {
      await sendPasswordResetEmail(auth, resetEmail);
      setResetMessage('Password reset link sent. Check your inbox.');
    } catch (err: any) {
      let friendlyMessage = 'Could not send reset link. Please try again.';
      if (err.code === 'auth/user-not-found') {
        friendlyMessage = "No account found with that email.";
      } else if (err.message) {
        friendlyMessage = err.message;
      }
      setResetError(friendlyMessage);
    } finally {
      setResetLoading(false);
    }
  };

  // Google and Facebook share one flow. A first-time social sign-in also
  // creates the member profile, exactly like signing up does.
  const handleSocialSignIn = async (providerName: 'Google' | 'Facebook') => {
    setErrorMessage('');
    setLoading(true);
    try {
      const provider = providerName === 'Google' ? new GoogleAuthProvider() : new FacebookAuthProvider();
      if (provider instanceof GoogleAuthProvider) provider.setCustomParameters({ prompt: 'select_account' });
      if (provider instanceof FacebookAuthProvider) provider.addScope('email');
      const result = await gate.run(() => signInWithPopup(auth, provider));
      const user = result.user;
      if (getAdditionalUserInfo(result)?.isNewUser) {
        try {
          await createUserProfile(user.uid, {
            name: user.displayName || accountEmail(user).split('@')[0] || 'Member',
            email: accountEmail(user),
            profileImage: user.photoURL || '',
            city: 'London',
          });
        } catch (dbErr) {
          console.error(`Failed to save ${providerName} profile:`, dbErr);
        }
      }
      setLoading(false);
      onSuccess({
        email: user.email || '',
        name: user.displayName || user.email?.split('@')[0] || 'Member',
      });
    } catch (err: any) {
      setLoading(false);
      if (isTwoStepCancel(err)) return;
      setErrorMessage(err?.code === 'auth/unsupported-second-factor' ? err.message : socialSignInErrorMessage(err, providerName));
    }
  };

  const handleGoogleSignIn = () => handleSocialSignIn('Google');
  const handleFacebookSignIn = () => handleSocialSignIn('Facebook');

  return (
    <div className="jz-page min-h-[85vh] bg-[#FAFBFD] text-neutral-900 font-sans relative flex items-center justify-center py-16 px-4 sm:px-6 overflow-hidden" id="login-page-root">
      {gate.prompt}
      
      {/* Background radial accent - matching home page colors but subtle and light */}
      <GlowField tone="light" />
      <TicketDoodles />

      {/* Main content column */}
      <div className="w-full max-w-md relative z-10 flex flex-col items-center">
        
        {/* Navigation Return Button */}
        <div className="w-full mb-6 flex justify-start">
          <button 
            onClick={onBack}
            className="flex items-center gap-2 text-neutral-550 hover:text-[#E34718] font-bold text-xs text-sentence tracking-wider transition-colors cursor-pointer group bg-white   hover:bg-neutral-50 px-4 py-2 rounded-full shadow-xs"
            id="login-breadcrumb-return"
          >
            <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-0.5 text-neutral-500 group-hover:text-[#E34718]" />
            <span>Back to Home</span>
          </button>
        </div>

        {/* Polished Card */}
        <div className="w-full jz-glass p-7 sm:p-10 space-y-6 relative overflow-hidden transition-all duration-300 jz-rise">
          
          {showResetForm ? (
            <>
              {/* Reset Password Header */}
              <div className="space-y-2 text-center">
                <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-neutral-900" id="reset-heading-custom">
                  Reset Password
                </h1>
                <p className="text-xs text-neutral-500 font-medium max-w-sm mx-auto leading-normal">
                  Enter your email address and we'll send you a link to reset your password.
                </p>
              </div>

              {resetError && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="p-3.5 bg-red-50   text-red-800 rounded-2xl flex items-start gap-2.5 text-xs text-left leading-normal"
                  id="reset-error-alert"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <p className="font-medium">{resetError}</p>
                </motion.div>
              )}

              {resetMessage && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="p-3.5 bg-emerald-50   text-emerald-800 rounded-2xl flex items-start gap-2.5 text-xs text-left leading-normal"
                  id="reset-success-alert"
                >
                  <p className="font-medium">{resetMessage}</p>
                </motion.div>
              )}

              <form onSubmit={handleResetSubmit} className="space-y-4 text-left">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold text-neutral-450 text-sentence tracking-widest block pl-1 font-sans">
                    Email Address
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                      <Mail className="w-4 h-4 text-neutral-400" />
                    </div>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full bg-neutral-50 hover:bg-neutral-100/60   focus:bg-white rounded-2xl pl-11 pr-4 py-3.5 text-xs font-semibold focus:outline-none  focus:ring-1 focus:ring-[#E34718]/40 placeholder-neutral-405 text-neutral-800 tracking-wide transition-all min-h-[44px]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={resetLoading}
                  className="w-full bg-[#E34718] hover:bg-[#C23A12] disabled:bg-[#E34718]/50 text-white font-extrabold text-xs text-sentence py-4 px-6 rounded-full tracking-widest transition-all shadow-md hover:shadow-lg hover:shadow-[#E34718]/10 active:scale-98 cursor-pointer flex items-center justify-center gap-2 mt-2 min-h-[44px]"
                  id="submit-reset-password"
                >
                  <span>{resetLoading ? 'Sending...' : 'Send Reset Link'}</span>
                </button>
              </form>

              <div className="pt-2 text-center text-xs font-bold text-neutral-400 font-sans">
                <button
                  onClick={() => setShowResetForm(false)}
                  className="text-[#E34718] hover:underline font-extrabold cursor-pointer transition-colors"
                  id="reset-back-to-login-trigger"
                >
                  Back to sign in
                </button>
              </div>
            </>
          ) : (
          <>
          {/* Header */}
          <div className="space-y-2 text-center">
            <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-neutral-900" id="login-heading-custom">
              Welcome Back
            </h1>
            <p className="text-xs text-neutral-500 font-medium max-w-sm mx-auto leading-normal">
              Sign in to manage your tickets, bookings, and account.
            </p>
          </div>

          {/* Validation Warnings */}
          {errorMessage && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="p-3.5 bg-red-50   text-red-800 rounded-2xl flex items-start gap-2.5 text-xs text-left leading-normal"
              id="login-error-alert"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-extrabold text-sentence tracking-widest text-[9px] text-red-600 block font-mono">Sign-in error</span>
                <p className="font-medium mt-0.5">{errorMessage}</p>
              </div>
            </motion.div>
          )}

          {/* Core inputs form */}
          <form onSubmit={handleLogin} className="space-y-4 text-left">
            
            {/* Email Address */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-neutral-450 text-sentence tracking-widest block pl-1 font-sans">
                Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                  <Mail className="w-4 h-4 text-neutral-400" />
                </div>
                <input 
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-neutral-50 hover:bg-neutral-100/60   focus:bg-white rounded-2xl pl-11 pr-4 py-3.5 text-xs font-semibold focus:outline-none  focus:ring-1 focus:ring-[#E34718]/40 placeholder-neutral-405 text-neutral-800 tracking-wide transition-all min-h-[44px]"
                />
              </div>
            </div>

            {/* Password input */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-neutral-450 text-sentence tracking-widest block pl-1 font-sans">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                  <Lock className="w-4 h-4 text-neutral-400" />
                </div>
                <input 
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full bg-neutral-50 hover:bg-neutral-100/60   focus:bg-white rounded-2xl pl-11 pr-11 py-3.5 text-xs font-semibold focus:outline-none  focus:ring-1 focus:ring-[#E34718]/40 placeholder-neutral-405 text-neutral-800 tracking-wide transition-all min-h-[44px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-neutral-400 hover:text-neutral-600 transition-colors cursor-pointer"
                  aria-label="Toggle password preview"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(email);
                    setResetMessage('');
                    setResetError('');
                    setShowResetForm(true);
                  }}
                  className="text-[11px] font-bold text-neutral-450 hover:text-[#E34718] hover:underline transition-colors cursor-pointer"
                  id="login-forgot-password-trigger"
                >
                  Forgot password?
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#E34718] hover:bg-[#C23A12] disabled:bg-[#E34718]/50 text-white font-extrabold text-xs text-sentence py-4 px-6 rounded-full tracking-widest transition-all shadow-md hover:shadow-lg hover:shadow-[#E34718]/10 active:scale-98 cursor-pointer flex items-center justify-center gap-2 mt-6 min-h-[44px]"
              id="submit-login-primary"
            >
              <span>{loading ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </button>
          </form>

          {/* Third Party Auth */}
          <div className="space-y-4 pt-2">
            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-neutral-200/80"></div>
              </div>
              <div className="relative bg-white px-3 text-[9px] text-sentence font-bold text-neutral-400 tracking-widest font-sans">
                Or Continue With
              </div>
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              className="w-full flex items-center justify-center gap-2 py-3 px-4    hover:bg-neutral-50 bg-white rounded-2xl transition-all cursor-pointer shadow-xs font-semibold text-xs text-neutral-750"
              title="Continue with Google"
            >
              <svg className="w-4.5 h-4.5 shrink-0" viewBox="0 0 24 24">
                <path fill="#EA4335" d="M12.24 10.285V14.4h6.887c-.648 2.41-2.519 4.114-5.136 4.114A5.73 5.73 0 0 1 8.24 12.8a5.73 5.73 0 0 1 5.751-5.714c1.47 0 2.805.534 3.84 1.412l3.14-3.14c-1.954-1.762-4.52-2.842-6.98-2.842a9.9 9.9 0 0 0-9.9 9.9 9.9 9.9 0 0 0 9.9 9.9c5.44 0 9.06-3.824 9.06-9.106 0-.584-.055-1.155-.156-1.706H12.24z"/>
              </svg>
              <span>Google Account</span>
            </button>

            <button
              type="button"
              onClick={handleFacebookSignIn}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 mt-2   hover:bg-neutral-50 bg-white rounded-2xl transition-all cursor-pointer shadow-xs font-semibold text-xs text-neutral-750"
              title="Continue with Facebook"
            >
              <svg className="w-4.5 h-4.5 shrink-0" viewBox="0 0 24 24">
                <path fill="#1877F2" d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047v-2.66c0-3.026 1.792-4.697 4.533-4.697 1.313 0 2.686.236 2.686.236v2.971H15.83c-1.491 0-1.956.931-1.956 1.886v2.264h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"/>
              </svg>
              <span>Facebook Account</span>
            </button>
          </div>
          </>
          )}

          {/* Switch View Trigger */}
          <div className="pt-2 text-center text-xs font-bold text-neutral-400 font-sans">
            <span>
              Don't have an account?{' '}
              <button
                onClick={onSwitchToSignup}
                className="text-[#E34718] hover:underline font-extrabold cursor-pointer transition-colors"
                id="login-switch-signup-trigger"
              >
                Sign up here
              </button>
            </span>
          </div>

        </div>

        {/* Footer Brand Statement */}
        <div className="mt-6 text-neutral-400 text-[10px] font-sans font-bold text-sentence tracking-widest text-center select-none">
          Jazba Tickets &middot; Secure Ticketing
        </div>

      </div>

    </div>
  );
}
