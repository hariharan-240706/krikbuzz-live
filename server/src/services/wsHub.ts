import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsServerMessage } from '../../../shared/types.ts';
import { getBallsSince, getMatch } from '../db/matchesRepo.ts';
import { mergeReplayAndLive } from './replay.ts';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  buffer: WsServerMessage[];
  alive: boolean;
}

class WsHub {
  private wss: WebSocketServer | null = null;
  private rooms = new Map<string, Set<ClientState>>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  attach(server: HttpServer): WebSocketServer {
    if (this.wss) return this.wss;
    const wss = new WebSocketServer({ server, path: '/ws' });
    this.wss = wss;

    wss.on('connection', async (ws, req) => {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const matchId = (url.searchParams.get('matchId') ?? 'demo').trim() || 'demo';
      const sinceParam = url.searchParams.get('since');
      const parsedSince = sinceParam !== null ? Number(sinceParam) : 0;
      const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

      const client: ClientState = {
        ws,
        matchId,
        replaying: true,
        lastSentSeq: since,
        buffer: [],
        alive: true,
      };

      let room = this.rooms.get(matchId);
      if (!room) {
        room = new Set();
        this.rooms.set(matchId, room);
      }
      room.add(client);

      ws.on('pong', () => {
        client.alive = true;
      });
      ws.on('close', () => {
        this.removeClient(client);
      });
      ws.on('error', () => {
        this.removeClient(client);
      });

      try {
        const match = await getMatch(matchId);
        if (!match) {
          ws.close(1008, 'Unknown matchId');
          return;
        }
        const missed = await getBallsSince(matchId, since);
        if (ws.readyState !== WebSocket.OPEN) return;

        const { messages, lastSentSeq } = mergeReplayAndLive(missed, client.buffer, since);
        client.lastSentSeq = lastSentSeq;
        client.buffer = [];
        for (const msg of messages) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(msg));
          }
        }
        client.replaying = false;
      } catch (err) {
        console.error('WS replay failed:', err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, 'Replay failed');
        }
      }
    });

    this.pingTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.alive) {
            client.ws.terminate();
            this.removeClient(client);
            continue;
          }
          client.alive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 30_000);
    this.pingTimer.unref();

    return wss;
  }

  broadcast(matchId: string, msg: WsServerMessage): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;
    const payload = JSON.stringify(msg);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }
      if (client.replaying) {
        client.buffer.push(msg);
        continue;
      }
      if (msg.type === 'ball') {
        if (msg.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = msg.seq;
      }
      client.ws.send(payload);
    }
  }

  getClientCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  close(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.wss) {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          client.ws.terminate();
        }
      }
      this.rooms.clear();
      this.wss.close();
      this.wss = null;
    }
  }

  private removeClient(client: ClientState): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }
}

export const wsHub = new WsHub();
