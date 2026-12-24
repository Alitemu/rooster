/** What the screen says about the mail after the deadline moved (2.32.0). Apart from the mail itself: this has no database. */
import { telwoord } from '@/lib/telwoord';

export type DeadlineMailUitslag = { verstuurd: boolean; aantal?: number; melding?: string };

export function deadlineGemaild(mail: DeadlineMailUitslag): string {
  if (!mail.verstuurd) return mail.melding ?? 'De deadline is aangepast. De e-mail daarover is niet verstuurd.';
  return `De deadline is aangepast. ${telwoord(mail.aantal ?? 0, 'deelnemer', 'deelnemers')} ${mail.aantal === 1 ? 'krijgt' : 'krijgen'} een mail met de nieuwe deadline.`;
}
