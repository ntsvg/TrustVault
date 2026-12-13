export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  role: "USER" | "ADMIN";
};

export type AuthContext = {
  sessionId: string;
  // Kept in memory for this request only (CSRF derivation). Never logged or returned.
  sessionToken: string;
  user: PublicUser;
};
