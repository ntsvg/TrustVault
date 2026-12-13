// Who is signed in, according to the SERVER (GET /api/auth/me). Nothing about identity or role is
// stored in the browser: not in localStorage, not in sessionStorage, not in a readable cookie.
// The session itself lives in an HttpOnly cookie that this code cannot read.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { auth } from "../api/endpoints";
import { ApiError, setCsrfToken, setUnauthorizedHandler } from "../api/client";
import type { User } from "../api/types";

type Status = "loading" | "authenticated" | "anonymous";

type AuthValue = {
  status: Status;
  user: User | null;
  // True when the server ended a session we thought was live (expired, logged out elsewhere, disabled).
  sessionEnded: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; displayName: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);

  const clear = useCallback(() => {
    setCsrfToken(null);
    setUser(null);
    setStatus("anonymous");
  }, []);

  // Any 401 on a request that needed a session sends the user back to sign in.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionEnded(true);
      clear();
    });
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  // On every page load, ask the server who we are.
  useEffect(() => {
    let cancelled = false;
    auth
      .me()
      .then((me) => {
        if (cancelled) return;
        setUser(me);
        setStatus("authenticated");
      })
      .catch((error) => {
        if (cancelled) return;
        if (!(error instanceof ApiError) || error.status !== 401) console.error("Could not check the session", error);
        clear();
      });
    return () => {
      cancelled = true;
    };
  }, [clear]);

  const value = useMemo<AuthValue>(
    () => ({
      status,
      user,
      sessionEnded,
      async login(email, password) {
        const me = await auth.login({ email, password });
        setSessionEnded(false);
        setUser(me);
        setStatus("authenticated");
      },
      async register(input) {
        await auth.register(input);
      },
      async logout() {
        try {
          await auth.logout();
        } finally {
          setSessionEnded(false);
          clear();
        }
      },
      async logoutAll() {
        try {
          await auth.logoutAll();
        } finally {
          setSessionEnded(false);
          clear();
        }
      },
    }),
    [status, user, sessionEnded, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
