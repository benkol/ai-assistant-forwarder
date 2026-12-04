// "Sign in with Google / Microsoft" for desktop apps: system browser,
// loopback redirect on 127.0.0.1, PKCE. Tokens are kept in the encrypted store.

import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { EmailProvider } from '../../shared/types.js';
import type { SecretStore } from '../store.js';

export interface OAuthClientConfig {
  google?: { clientId: string; clientSecret?: string };
  microsoft?: { clientId: string };
}

export interface Tokens {
  provider: EmailProvider;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
  email: string;
}

export interface Endpoints { auth: string; token: string }

export const ENDPOINTS: Record<EmailProvider, Endpoints> = {
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' },
  microsoft: {
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  },
};

export const GOOGLE_SEND = 'https://www.googleapis.com/auth/gmail.send';
/** "Restricted" scope: read replies from the assistant and tidy the Sent folder. Asked for only when needed. */
export const GOOGLE_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';

export function scopesFor(provider: EmailProvider, extended: boolean): string[] {
  if (provider === 'google') return ['openid', 'email', GOOGLE_SEND, ...(extended ? [GOOGLE_MODIFY] : [])];
  // Microsoft has no "restricted scope" review, so ask for everything once.
  return ['openid', 'email', 'offline_access', 'User.Read', 'Mail.Send', 'Mail.ReadWrite'];
}

export function hasExtended(t: Tokens): boolean {
  return t.provider === 'microsoft' ? /Mail\.ReadWrite/i.test(t.scope) : t.scope.includes(GOOGLE_MODIFY);
}

const SECRET = 'oauth';

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
    return payload.email ?? payload.preferred_username ?? null;
  } catch {
    return null;
  }
}

const DONE_PAGE = (ok: boolean) => `<!doctype html><meta charset="utf-8"><title>AI Assistant Forwarder</title>
<body style="font-family:Segoe UI,sans-serif;max-width:32em;margin:4em auto;text-align:center">
<h1>${ok ? '✅ You are signed in' : 'Sign-in did not finish'}</h1>
<p>${ok ? 'You can close this tab and go back to AI Assistant Forwarder.' : 'Close this tab, go back to AI Assistant Forwarder and try again.'}</p></body>`;

export class OAuthManager {
  private cache: Tokens | null | undefined;

  constructor(
    private config: OAuthClientConfig,
    private secrets: SecretStore,
    private openExternal: (url: string) => void | Promise<void>,
    private fetchImpl: typeof fetch = fetch,
    private endpoints: Record<EmailProvider, Endpoints> = ENDPOINTS,
  ) {}

  configured(p: EmailProvider) {
    return !!this.config[p]?.clientId;
  }

  tokens(): Tokens | null {
    if (this.cache === undefined) {
      const raw = this.secrets.get(SECRET);
      this.cache = raw ? (JSON.parse(raw) as Tokens) : null;
    }
    return this.cache;
  }

  private save(t: Tokens | null): Promise<void> {
    this.cache = t;
    return t ? this.secrets.set(SECRET, JSON.stringify(t)) : this.secrets.delete(SECRET);
  }

  signOut() {
    void this.save(null);
  }

  /** Opens the browser and waits for the user to finish signing in. */
  async signIn(provider: EmailProvider, extended: boolean, timeoutMs = 5 * 60_000): Promise<Tokens> {
    const client = this.config[provider];
    if (!client?.clientId) throw new Error(`Sign in with ${provider === 'google' ? 'Google' : 'Microsoft'} is not set up in this build`);

    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    const prev = this.tokens();
    const scopes = scopesFor(provider, extended);

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      let redirectUri = '';
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
        const ok = url.searchParams.get('state') === state && !!url.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(DONE_PAGE(ok));
        cleanup();
        if (ok) resolve({ code: url.searchParams.get('code')!, redirectUri });
        else reject(new Error(url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? 'Sign-in was cancelled'));
      });
      const timer = setTimeout(() => { cleanup(); reject(new Error('Sign-in timed out')); }, timeoutMs);
      const cleanup = () => { clearTimeout(timer); server.close(); };
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as AddressInfo).port;
        redirectUri = `http://127.0.0.1:${port}/callback`;
        const p = new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: scopes.join(' '),
          state,
          code_challenge: challenge,
          code_challenge_method: 'S256',
        });
        if (provider === 'google') {
          p.set('access_type', 'offline');
          p.set('prompt', 'consent');
          p.set('include_granted_scopes', 'true');
        } else {
          p.set('prompt', 'select_account');
        }
        if (prev?.provider === provider && prev.email) p.set('login_hint', prev.email);
        void this.openExternal(`${this.endpoints[provider].auth}?${p}`);
      });
    });

    const body = new URLSearchParams({
      client_id: client.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    if (provider === 'google' && this.config.google?.clientSecret) body.set('client_secret', this.config.google.clientSecret);
    if (provider === 'microsoft') body.set('scope', scopes.join(' '));
    const tok = await this.tokenRequest(provider, body);
    const email = emailFromIdToken(tok.id_token) ?? prev?.email;
    if (!email) throw new Error('Could not read your email address from the sign-in');
    const t: Tokens = {
      provider,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token ?? (prev?.provider === provider ? prev.refreshToken : ''),
      expiresAt: Date.now() + (Number(tok.expires_in ?? 3600) - 60) * 1000,
      scope: tok.scope ?? scopes.join(' '),
      email,
    };
    if (!t.refreshToken) throw new Error('The sign-in did not allow offline access. Please try again.');
    // Google lets people untick individual permissions on its consent screen.
    if (provider === 'google' && tok.scope) {
      if (!t.scope.includes(GOOGLE_SEND)) throw new Error('Google didn\'t give permission to send email. Please sign in again and keep "Send email on your behalf" ticked.');
      if (extended && !t.scope.includes(GOOGLE_MODIFY)) throw new Error('Google didn\'t give permission to read your assistant\'s replies. Please sign in again and keep "Read, compose, and send emails" ticked.');
    }
    await this.save(t);
    return t;
  }

  private async tokenRequest(provider: EmailProvider, body: URLSearchParams) {
    const res = await this.fetchImpl(this.endpoints[provider].token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, string>;
    if (!res.ok) {
      const err = new Error(json.error_description ?? json.error ?? `Sign-in server said ${res.status}`) as Error & { code?: string };
      err.code = json.error;
      throw err;
    }
    return json;
  }

  /** A valid access token, refreshed if needed. Throws NeedsSignIn when the user must sign in again. */
  async accessToken(): Promise<string> {
    const t = this.tokens();
    if (!t) throw new NeedsSignIn('Not signed in to email');
    if (Date.now() < t.expiresAt) return t.accessToken;
    const client = this.config[t.provider];
    if (!client) throw new NeedsSignIn('Email sign-in is not set up in this build');
    const body = new URLSearchParams({ client_id: client.clientId, grant_type: 'refresh_token', refresh_token: t.refreshToken });
    if (t.provider === 'google' && this.config.google?.clientSecret) body.set('client_secret', this.config.google.clientSecret);
    if (t.provider === 'microsoft') body.set('scope', scopesFor('microsoft', true).join(' '));
    try {
      const tok = await this.tokenRequest(t.provider, body);
      const next: Tokens = {
        ...t,
        accessToken: tok.access_token,
        refreshToken: tok.refresh_token ?? t.refreshToken,
        expiresAt: Date.now() + (Number(tok.expires_in ?? 3600) - 60) * 1000,
        scope: tok.scope ?? t.scope,
      };
      // The new token is already in memory; failing to write it to disk only
      // means one more refresh after a restart.
      await this.save(next).catch(() => {});
      return next.accessToken;
    } catch (e) {
      if ((e as { code?: string }).code === 'invalid_grant') throw new NeedsSignIn('Your email sign-in expired. Please sign in again.');
      throw e;
    }
  }
}

export class NeedsSignIn extends Error {}
