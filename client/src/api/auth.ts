import type {
  LoginRequest,
  LoginResponse,
  MfaResponse,
  PasswordResetRequest,
  RegisterCheckResponse,
  RegisterRequest,
  RegisterResponse,
  TotpConfirmResponse,
  TotpEnrollResponse,
  WebauthnRegisterVerifyResponse,
} from "@shared/contract";
import type { MfaMethod, SessionState } from "@shared/contract";
import type { ApiClient } from "./client";

/**
 * PENDING-v1.3: when a session is upgraded to active the CSRF token rotates, so these two responses also carry the
 * new token. The api client replaces its stored token with any `csrfToken` in a success body, so nothing else is
 * needed; the local types only document the field. Replace with the shared/contract.ts types once v1.3 merges.
 */
export type TotpConfirmResponseV13 = TotpConfirmResponse & { csrfToken: string };
export type WebauthnRegisterVerifyResponseV13 = WebauthnRegisterVerifyResponse & { csrfToken: string };

/**
 * PENDING-v1.3: GET /api/auth/session, callable in all four session states, returns only the session's state, the
 * available second-step methods and the CSRF token (no user data). Agreed by the PM, not yet in docs/contract.md or
 * shared/contract.ts. When v1.3 merges, replace this local type with the one from shared/contract.ts.
 */
export interface SessionStatusResponse {
  state: SessionState;
  methods: MfaMethod[];
  csrfToken: string;
}

/**
 * Typed calls for contract 5.1 (auth, M1). Errors surface as ApiError; callers branch on `code`.
 * The WebAuthn option and credential payloads are the standard JSON forms (base64url strings); the contract
 * says "WebAuthn standard structure" without spelling out any wrapper, so they are passed through untouched.
 */
export function createAuthApi(api: ApiClient) {
  return {
    /** PENDING-v1.3. Recovers state, methods and the CSRF token after a reload on /login?step=mfa|enroll. */
    session: () => api.get<SessionStatusResponse>("/api/auth/session"),
    checkCode: (code: string, turnstileToken: string) =>
      api.post<RegisterCheckResponse>("/api/auth/register/check", { code, turnstileToken }),
    register: (req: RegisterRequest) => api.post<RegisterResponse>("/api/auth/register", req),
    login: (req: LoginRequest) => api.post<LoginResponse>("/api/auth/login", req),
    resetPassword: (req: PasswordResetRequest) => api.post<void>("/api/auth/password/reset", req),

    mfaTotp: (code: string) => api.post<MfaResponse>("/api/auth/mfa/totp", { code }),
    mfaRecovery: (code: string) => api.post<MfaResponse>("/api/auth/mfa/recovery", { code }),
    webauthnAuthenticateOptions: () => api.post<unknown>("/api/auth/webauthn/authenticate/options"),
    webauthnAuthenticateVerify: (credential: unknown) => api.post<MfaResponse>("/api/auth/webauthn/authenticate/verify", credential),

    /** Needs the current password in the body (contract 3.1). */
    totpRemove: (currentPassword: string) => api.delete<void>("/api/auth/totp", { currentPassword }),
    totpEnroll: () => api.post<TotpEnrollResponse>("/api/auth/totp/enroll"),
    totpConfirm: (code: string) => api.post<TotpConfirmResponseV13>("/api/auth/totp/confirm", { code }),
    webauthnRegisterOptions: () => api.post<unknown>("/api/auth/webauthn/register/options"),
    webauthnRegisterVerify: (credential: unknown) =>
      api.post<WebauthnRegisterVerifyResponseV13>("/api/auth/webauthn/register/verify", credential),
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
