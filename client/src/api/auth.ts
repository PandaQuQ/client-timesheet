import type {
  MeResponse,
  DeleteTotpRequest,
  LoginRequest,
  LoginResponse,
  MfaResponse,
  PasswordResetRequest,
  RegisterCheckResponse,
  RegisterRequest,
  RegisterResponse,
  SessionResponse,
  TotpConfirmResponse,
  TotpEnrollResponse,
  WebauthnAuthenticateOptionsResponse,
  WebauthnAuthenticateVerifyRequest,
  WebauthnJson,
  WebauthnOptionsRequest,
  WebauthnRegisterOptionsResponse,
  WebauthnRegisterVerifyRequest,
  WebauthnRegisterVerifyResponse,
} from "@shared/contract";
import type { ApiClient } from "./client";

/**
 * Typed calls for contract 5.1 (auth, M1), v1.3. Errors surface as ApiError; callers branch on `code`.
 * Every success body that carries `csrfToken` (login, register, mfa, session, TOTP confirm, passkey verify) replaces the
 * api client's stored token, which matters because the token rotates whenever a session becomes active.
 */
export function createAuthApi(api: ApiClient) {
  return {
    /** Recovers state, methods and the CSRF token after a reload on /login?step=mfa|enroll (v1.3; 401 when there is no session). */
    session: () => api.get<SessionResponse>("/api/auth/session"),
    /** After registering (session active): the ledger timezone for the first-clock card (M3). */
    me: () => api.get<MeResponse>("/api/me"),
    checkCode: (code: string, turnstileToken: string) =>
      api.post<RegisterCheckResponse>("/api/auth/register/check", { code, turnstileToken }),
    register: (req: RegisterRequest) => api.post<RegisterResponse>("/api/auth/register", req),
    login: (req: LoginRequest) => api.post<LoginResponse>("/api/auth/login", req),
    resetPassword: (req: PasswordResetRequest) => api.post<void>("/api/auth/password/reset", req),

    mfaTotp: (code: string) => api.post<MfaResponse>("/api/auth/mfa/totp", { code }),
    mfaRecovery: (code: string) => api.post<MfaResponse>("/api/auth/mfa/recovery", { code }),
    webauthnAuthenticateOptions: () =>
      api.post<WebauthnAuthenticateOptionsResponse>("/api/auth/webauthn/authenticate/options", {} satisfies WebauthnOptionsRequest),
    webauthnAuthenticateVerify: (response: WebauthnJson) =>
      api.post<MfaResponse>("/api/auth/webauthn/authenticate/verify", { response } satisfies WebauthnAuthenticateVerifyRequest),

    /** Needs the current password in the JSON body (contract 3.1). */
    totpRemove: (currentPassword: string) => api.delete<void>("/api/auth/totp", { currentPassword } satisfies DeleteTotpRequest),
    totpEnroll: async (): Promise<TotpEnrollResponse> => {
      const r = await api.post<TotpEnrollResponse & { otpauthUrl?: string }>("/api/auth/totp/enroll");
      return { secret: r.secret, otpauthUri: r.otpauthUri || r.otpauthUrl || "" };
    },
    totpConfirm: (code: string) => api.post<TotpConfirmResponse>("/api/auth/totp/confirm", { code }),
    webauthnRegisterOptions: () =>
      api.post<WebauthnRegisterOptionsResponse>("/api/auth/webauthn/register/options", {} satisfies WebauthnOptionsRequest),
    webauthnRegisterVerify: (response: WebauthnJson, name?: string | null) =>
      api.post<WebauthnRegisterVerifyResponse>("/api/auth/webauthn/register/verify", { response, name } satisfies WebauthnRegisterVerifyRequest),
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
