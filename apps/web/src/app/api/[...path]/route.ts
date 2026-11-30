import type { NextRequest } from 'next/server';
import { forward } from '@/lib/proxy';

/** Every other /api call goes to the api with the signed-in person's token. (keeper-app has one route file for each.) */
const handler = (req: NextRequest) => forward(req);
export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
export const dynamic = 'force-dynamic';
