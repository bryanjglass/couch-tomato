import type { CreateRoomResponse, RoomInfo } from '../../../shared/protocol';
import { SERVER_URL } from './config';

export async function createRoom(): Promise<CreateRoomResponse> {
  const res = await fetch(`${SERVER_URL}/api/rooms`, { method: 'POST' });
  if (!res.ok) throw new Error(`Could not start a party (HTTP ${res.status}).`);
  return (await res.json()) as CreateRoomResponse;
}

export async function roomInfo(code: string): Promise<RoomInfo> {
  const res = await fetch(`${SERVER_URL}/api/rooms/${encodeURIComponent(code)}`);
  if (res.status === 400) return { exists: false, players: 0, joinable: false, game: null };
  if (!res.ok) throw new Error(`Server error (HTTP ${res.status}).`);
  return (await res.json()) as RoomInfo;
}
