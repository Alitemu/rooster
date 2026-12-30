/** What Personeel beheren sends to bring back somebody the app knows: their address, and the yes (lib/poolLeden.ts). */
import { db } from '@/db/client';

export function lidInvoer(personId: string) {
  db.prepare("UPDATE dienstrooster_person SET email = COALESCE(email, lower(id) || '@adres.test') WHERE id = ?").run(personId);
  const { email } = db.prepare('SELECT email FROM dienstrooster_person WHERE id = ?').get(personId) as { email: string };
  return { voornaam: 'Proef', achternaam: 'Lid', email, bevestigd: true };
}
