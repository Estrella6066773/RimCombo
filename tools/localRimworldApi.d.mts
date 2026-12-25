import type { IncomingMessage, ServerResponse } from 'node:http'

export function createLocalRimWorldMiddleware(): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void
