import { findReturn } from '../../../../lib/returns-store';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = findReturn((await params).id);
  if (!found) return Response.json({ error: 'No return with that number.' }, { status: 404 });
  return Response.json(found);
}
