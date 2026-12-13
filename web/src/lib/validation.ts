// Client-side checks. They exist for fast feedback ONLY: the server repeats and enforces every rule,
// and a failed client check never replaces a server check.
export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (!email) return "Email is required";
  if (email.length > 254 || !EMAIL.test(email)) return "Enter a valid email address";
  return null;
}

export function validateName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Name is required";
  if (name.length > 80) return "Name must be at most 80 characters";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/.test(name)) return "Name contains invalid characters";
  return null;
}

// The server counts characters after Unicode NFKC normalisation; so does this.
export function validatePassword(password: string, email: string): string | null {
  const length = [...password.normalize("NFKC")].length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) return `Password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`;
  if (password.toLowerCase() === normalizeEmail(email)) return "Password must not be your email address";
  return null;
}

export function validateUploadFile(file: File): string | null {
  if (file.size === 0) return "The file is empty";
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 10 MB";
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type)) return "Only PDF, PNG and JPEG files are accepted";
  return null;
}
