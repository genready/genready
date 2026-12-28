import { useState } from 'react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Mail, MessageSquare, Clock, CheckCircle, AlertCircle, ChevronRight } from 'lucide-react';
import { Link } from 'wouter';
import { apiRequest, ApiError } from '@/lib/queryClient';

interface FormState {
  name: string;
  email: string;
  subject: string;
  message: string;
}

const SUBJECTS = [
  'Problem with my scan results',
  'Account or billing issue',
  'Feature request',
  'Bug report',
  'Question about my GenReady score',
  'API or MCP question',
  'Other',
];

export default function Support() {
  const [form, setForm] = useState<FormState>({ name: '', email: '', subject: '', message: '' });
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const update =
    (field: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [field]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('loading');
    setErrorMsg('');

    try {
      await apiRequest('/api/support', 'POST', form);
      setStatus('success');
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMsg(error.message || 'Something went wrong.');
      } else {
        setErrorMsg('Network error. Please try again or email us directly.');
      }
      setStatus('error');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />

      {/* Page header */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="flex items-center gap-2 text-sm text-slate-500 mb-4">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">Support</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-3">How can we help?</h1>
          <p className="text-slate-700 max-w-xl">
            Fill in the form below and we'll get back to you as soon as possible. You can also email
            us directly at{' '}
            <a href="mailto:kris@genready.ai" className="text-blue-700 font-medium hover:underline">
              kris@genready.ai
            </a>
            .
          </p>
        </div>
      </div>

      <main className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-10 flex-1 w-full">
        <div className="grid lg:grid-cols-3 gap-8">
          {/* ── Sidebar info ── */}
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0">
                  <Mail className="w-4 h-4 text-blue-700" />
                </div>
                <h3 className="font-semibold text-slate-900 text-sm">Email support</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                We read every message personally. Reach us directly at{' '}
                <a
                  href="mailto:kris@genready.ai"
                  className="text-blue-700 font-medium hover:underline"
                >
                  kris@genready.ai
                </a>
                .
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center flex-shrink-0">
                  <Clock className="w-4 h-4 text-emerald-700" />
                </div>
                <h3 className="font-semibold text-slate-900 text-sm">Response time</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                We aim to respond within <strong className="text-slate-800">24 hours</strong> on
                business days.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0">
                  <MessageSquare className="w-4 h-4 text-blue-700" />
                </div>
                <h3 className="font-semibold text-slate-900 text-sm">Help Center</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed mb-3">
                Check our help articles - your question might already be answered.
              </p>
              <Link href="/help">
                <span className="text-sm font-medium text-blue-700 hover:underline cursor-pointer">
                  Browse Help Center →
                </span>
              </Link>
            </div>
          </div>

          {/* ── Form ── */}
          <div className="lg:col-span-2">
            {status === 'success' ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 shadow-sm text-center">
                <div className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center mx-auto mb-4">
                  <CheckCircle className="w-7 h-7 text-emerald-700" />
                </div>
                <h2 className="text-xl font-bold text-slate-900 mb-2">Message sent!</h2>
                <p className="text-slate-600 mb-6 max-w-sm mx-auto">
                  Thanks for reaching out. We'll get back to you within 24 hours at{' '}
                  <strong className="text-slate-800">{form.email}</strong>.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setStatus('idle');
                    setForm({ name: '', email: '', subject: '', message: '' });
                  }}
                >
                  Send another message
                </Button>
              </div>
            ) : (
              <form
                onSubmit={submit}
                className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm space-y-5"
              >
                <div className="grid sm:grid-cols-2 gap-5">
                  {/* Name */}
                  <div>
                    <label
                      htmlFor="name"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Your name <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="name"
                      type="text"
                      required
                      value={form.name}
                      onChange={update('name')}
                      placeholder="Jane Smith"
                      className="w-full px-3 py-2 max-md:min-h-11 rounded-lg border border-slate-300 text-slate-900 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                    />
                  </div>

                  {/* Email */}
                  <div>
                    <label
                      htmlFor="email"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Email address <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="email"
                      type="email"
                      required
                      value={form.email}
                      onChange={update('email')}
                      placeholder="jane@example.com"
                      className="w-full px-3 py-2 max-md:min-h-11 rounded-lg border border-slate-300 text-slate-900 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                    />
                  </div>
                </div>

                {/* Subject */}
                <div>
                  <label
                    htmlFor="subject"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Subject <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="subject"
                    required
                    value={form.subject}
                    onChange={update('subject')}
                    className="w-full px-3 py-2 max-md:min-h-11 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                  >
                    <option value="" disabled>
                      Select a topic…
                    </option>
                    {SUBJECTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Message */}
                <div>
                  <label
                    htmlFor="message"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Message <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    id="message"
                    required
                    rows={7}
                    value={form.message}
                    onChange={update('message')}
                    placeholder="Describe your issue or question in as much detail as possible…"
                    className="w-full px-3 py-2 max-md:min-h-11 rounded-lg border border-slate-300 text-slate-900 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition resize-y"
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    {form.message.length} characters (min 20)
                  </p>
                </div>

                {/* Error */}
                {status === 'error' && (
                  <div className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">
                    <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={status === 'loading'}
                  className="w-full sm:w-auto px-8"
                >
                  {status === 'loading' ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin mr-2 inline-block" />
                      Sending…
                    </>
                  ) : (
                    'Send message'
                  )}
                </Button>
              </form>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
