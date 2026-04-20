import { WebSocketServer, WebSocket } from 'ws';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('websocket');

let wss: WebSocketServer | null = null;

export function initWebSocket(server: any) {
  wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    logger.info('New dashboard client connected');
    
    ws.send(JSON.stringify({ type: 'CONNECTED', message: 'Discovery stream active' }));

    ws.on('error', (err) => logger.error('WebSocket error', { error: err.message }));
    
    ws.on('close', () => logger.info('Dashboard client disconnected'));
  });

  return wss;
}

export function broadcast(type: string, data: any) {
  if (!wss) return;

  const payload = JSON.stringify({ type, data, timestamp: new Date() });
  
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}
