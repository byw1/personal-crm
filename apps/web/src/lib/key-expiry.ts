/** "Expires in 12 days", and whether that's soon enough to say so in amber. */
export function expiry(iso: string | null): { text: string; tone: 'none' | 'soon' | 'over' } {
  if (!iso) return { text: 'never expires', tone: 'none' };
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return { text: 'expired', tone: 'over' };
  return {
    text: `expires in ${days} day${days === 1 ? '' : 's'}`,
    tone: days <= 7 ? 'soon' : 'none',
  };
}
