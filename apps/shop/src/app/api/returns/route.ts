import { createReturn } from '../../../lib/returns-store';

export async function POST(request: Request) {
  const { orderId, reason } = (await request.json()) as { orderId?: string; reason?: string };
  if (!orderId || !reason) return Response.json({ error: 'Order and reason are required.' }, { status: 400 });
  return Response.json(createReturn(orderId, reason), { status: 201 });
}
