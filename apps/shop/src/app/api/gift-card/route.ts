const balances: Record<string, number> = { 'TROUT-2026': 50, 'SURF-0001': 12.5 };

export function GET(request: Request) {
  const code = new URL(request.url).searchParams.get('code')?.trim().toUpperCase() ?? '';
  if (!(code in balances)) return Response.json({ error: 'We don’t recognize that code.' }, { status: 404 });
  return Response.json({ code, balance: balances[code] });
}
