// Mirrors MIN_PASSWORD_LENGTH in @crm/core, which client components can't import
// (it pulls in node:crypto). auth-forms.test.ts keeps the two equal.
export const MIN_PASSWORD_LENGTH_UI = 10;
