/** Six letters and numbers, without the ones that look alike. Anything else isn't a code, and never reaches the page. */
export const neighborCode = (raw: string): string | null => { const code = raw.trim().toUpperCase(); return /^[A-HJKMNP-Z2-9]{6}$/.test(code) ? code : null; };
