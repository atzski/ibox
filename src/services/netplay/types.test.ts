import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBlocking, type FriendLobby, type Invite, type JoinRequest, type LobbyState, type LobbyView, type Manifest, type Ticket } from './types';

const fixture = <T,>(name: string): T =>
  JSON.parse(readFileSync(join(__dirname, '../../../docs/online-multiplayer/fixtures', name), 'utf8')) as T;

describe('fixtures Online Multiplayer', () => {
  it('se lisent avec les types communs', () => {
    expect(fixture<Manifest>('manifest-host.json').status).toBe('ready');
    const guest = fixture<Manifest>('manifest-guest-problem.json');
    expect(guest.problems.some((p) => isBlocking(p.code))).toBe(true);
    expect(fixture<Ticket>('ticket-body.json').kind).toBe('ibox-netplay-ticket');
    expect(fixture<Invite>('invite.json').fromName).toBe('Léa');
    expect(fixture<LobbyState>('lobby-state.json').members).toHaveLength(2);
    expect(fixture<LobbyView>('lobby-view.json').route?.kind).toBe('relay');
    expect(fixture<FriendLobby>('friend-lobby.json').request?.status).toBe('pending');
    expect(fixture<JoinRequest>('join-request.json').inviteId).toBeTruthy();
    const psp = fixture<Manifest>('manifest-ppsspp.json');
    expect([psp.engine, psp.ppsspp, psp.game.fingerprint?.data]).toEqual(['ppsspp', '1.20.4', 'ULUS10391 1.01']);
    const dc = fixture<Manifest>('manifest-flycast.json');
    expect([dc.engine, dc.emu, dc.ppsspp]).toEqual(['flycast', '2.5', undefined]);
  });

  it('distingue avertissements et blocages', () => {
    expect(isBlocking('RA_VERSION_DIFFERS')).toBe(false);
    expect(isBlocking('GAME_DIFFERENT')).toBe(true);
  });
});
