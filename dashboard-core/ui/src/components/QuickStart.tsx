// Startknöpfe aus manifest.quick_start: ein Knopf je Profil. Läuft der Bot in einem anderen Profil, wechselt der Klick dorthin.
import { api, type AccountRow } from '../api';
import type { Manifest } from '@shared/types';
import { Button, isActive, run } from './ui';
import { Icon } from './icons';

export function QuickStart({ game, account, items, state }: {
  game: string; account: string; items: NonNullable<Manifest['quick_start']>; state: AccountRow['state'] | undefined;
}) {
  const active = isActive(state);
  return (
    <>
      {items.map((q) => {
        const laeuft = active && state?.profile === q.profile;
        const title = laeuft ? 'Läuft gerade' : active ? 'Wechselt den laufenden Bot in diesen Modus (Neustart)' : q.description;
        return (
          <Button key={q.profile} variant="primary" disabled={laeuft} title={title}
            onClick={() => void run(api.command(game, account, { action: active ? 'restart' : 'start', profile: q.profile }), (r) => r.message)}>
            <Icon name="play" />{q.label}
          </Button>
        );
      })}
    </>
  );
}
