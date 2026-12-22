/** The slow part of a password check, done in the browser on hosts that ask for it (see secret.ts). PBKDF2-SHA256, 600,000 rounds, salted with the email. */
export async function stretch(email: string, password: string): Promise<string> {
  const enc = new TextEncoder(); const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: enc.encode(`wicket-league/1/${email.trim().toLowerCase()}`) }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
